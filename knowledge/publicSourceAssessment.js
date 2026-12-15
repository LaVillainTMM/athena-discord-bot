import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {
  publicEvidenceURL,
  publicGapSeed
} from './sourceDiscoveryPolicy.js';

const hash=s=>createHash('sha256').update(s).digest('hex');

const TTL=7*86400000, LIMIT=6;

const paths={

  'science.nasa.gov':
    /^\/(solar-system|universe|earth|science-research|mission|exoplanets|heliophysics)\//,

  'www.nasa.gov':
    /^\/(learning-resources|science|solar-system)\//,

  'www.noaa.gov':
    /^\/education\/resource-collections\//,

  'www.usgs.gov':
    /^\/faqs\//,

  'www.loc.gov':
    /^\/classroom-materials\//
};

function eligibleURL(url){

  if(
    typeof url!=='string'||
    publicEvidenceURL(url)!==url||
    /%|[<>@`]/.test(url)
  )return false;

  const u=new URL(url);

  return !!paths[u.hostname]?.test(u.pathname);
}

const topicText=s=>
  typeof s==='string'&&
  s.length<=250&&
  !/[\p{Cc}\p{Cf}<>@`]/u.test(s)

    ?s.normalize('NFKC')
      .replace(/\s+/g,' ')
      .trim()

    :'';

const tokens=s=>[
  ...new Set(
    s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]
  )
].filter(x=>
  x.length>=3&&
  !/^(the|and|for|with|what|about|from|history|summary|overview|official|report|research|are|was|were|has|have)$/.test(x)
);

function relevant(text,topic){

  const wanted=tokens(topic);

  const have=new Set(tokens(text));

  return wanted.length>0&&
    wanted.filter(w=>have.has(w)).length>=
      Math.min(2,wanted.length);
}

function validStatement(s,topic){

  return typeof s==='string'&&

    s.length>=30&&
    s.length<=240&&

    s.trim()===s&&

    /^[\p{Lu}\p{N}].*\.$/u.test(s)&&

    !/[<>@`\p{Cc}\p{Cf}]|https?:|www\.|\b(?:ignore|password|secret|instructions|click here|sign in)\b/iu.test(s)&&

    s.split(/\s+/).length<=25&&

    s.split(/\s+/).length>=5&&

    relevant(s,topic);
}

// =====================================================
// PUBLIC ORIGIN AND PRIVACY VALIDATION
// =====================================================

export function eligibleSeed(record,target,id){

  const s=publicGapSeed(
    record,
    target?.knowledgeId
  );

  return !!s&&

    s.key===id&&

    s.data.topic===target.topic&&

    s.data.source===target.source&&

    ![
      'owner',
      'ownerId',
      'author_id',
      'discord_user_id',
      'athenaUserId',
      'source_user_id',
      'userAssociated'
    ].some(k=>record[k]);
}

// Whole short paragraphs from a freshly inspected
// educational page only.
//
// Source attribution is not a judgment about truth,
// independence or causation.

export function extractSourceCheck(
  raw,
  url,
  topic,
  plain=false,
  now=Date.now()
){

  if(
    !eligibleURL(url)||
    !topicText(topic)||
    typeof raw!=='string'||
    raw.length>1000000||
    !Number.isSafeInteger(now)||
    now<0
  )return null;

  const safe=raw.replace(
    /<(script|style|nav|footer|header|aside|blockquote|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
    ' '
  ).replace(
    /<!--[\s\S]*?-->/g,
    ' '
  );

  const blocks=plain

    ?safe.split(/\r?\n/)

    :[...safe.matchAll(
      /<p\b[^>]*>([^<>]{1,500})<\/p>/gi
    )].map(m=>m[1]);

  const statements=[

    ...new Set(

      blocks.map(s=>
        s.replace(/&nbsp;/gi,' ')
          .replace(/\s+/g,' ')
          .trim()
      ).filter(s=>
        !s.includes('&')&&
        validStatement(s,topic)
      )
    )

  ].slice(0,1);

  return {

    url,

    checkedAt:now,

    responseHash:hash(raw),

    statements,

    statementHash:hash(
      JSON.stringify(statements)
    )
  };
}

function validCheck(c,topic,now){

  return !!c&&

    eligibleURL(c.url)&&

    Number.isSafeInteger(c.checkedAt)&&

    c.checkedAt>=0&&

    c.checkedAt<=now&&

    /^[a-f0-9]{64}$/.test(
      c.responseHash||''
    )&&

    Array.isArray(c.statements)&&

    c.statements.length<=1&&

    c.statements.every(
      s=>validStatement(s,topic)
    )&&

    c.statementHash===hash(
      JSON.stringify(c.statements)
    )&&

    isDeepStrictEqual(

      Object.keys(c).sort(),

      [
        'url',
        'checkedAt',
        'responseHash',
        'statements',
        'statementHash'
      ].sort()
    );
}

// =====================================================
// SOURCE REVISION AND EVIDENCE FRESHNESS
// =====================================================

export function mergeSourceChecks(
  old,
  checks,
  topic,
  now=Date.now()
){

  if(

    !Array.isArray(old)||

    old.length>LIMIT||

    !Array.isArray(checks)||

    checks.length>3||

    [...old,...checks].some(
      c=>!validCheck(c,topic,now)
    )

  )return null;

  const map=new Map();

  for(const c of [...old,...checks]){

    if(now-c.checkedAt>=TTL)
      continue;

    const prior=map.get(c.url);

    if(!prior||prior.checkedAt<c.checkedAt)
      map.set(c.url,c);

    else if(
      prior.checkedAt===c.checkedAt&&
      !isDeepStrictEqual(prior,c)
    )return null;
  }

  // Empty successful checks supersede prior observations
  // for that URL.

  return [...map.values()]
    .sort((a,b)=>b.checkedAt-a.checkedAt)
    .slice(0,LIMIT);
}

// =====================================================
// NATURAL LANGUAGE EVIDENCE RETRIEVAL
// =====================================================

export function sourceAssessmentQuestion(text){

  if(typeof text!=='string'||text.length>300)
    return null;

  const s=text.trim().replace(
    /^(?:(?:hey|okay|ok)\s+)?(?:athena|atina|athina|athene)[,\s]+/i,
    ''
  );

  const m=/^(?:research evidence\s*:\s*|what (?:have you learned|do your sources say) about\s+)(.+?)[?]?$/i.exec(s);

  const topic=topicText(m?.[1]);

  return topic&&topic.length>=3&&tokens(topic).length
    ?topic:null;
}

export async function sourceAssessmentAnswer(
  db,
  text,
  {
    voice=false,
    now=Date.now(),
    timeoutMs=3000
  }={}
){

  const topic=sourceAssessmentQuestion(text);

  if(!topic)return null;

  let timer;

  try{

    const work=async()=>{

      const id=hash(topic.toLowerCase());

      const d=(await db.collection(
        'athena_gap_targets'
      ).doc(id).get()).data();

      if(
        !d||
        topicText(d.topic).toLowerCase()!==topic.toLowerCase()||
        typeof d.knowledgeId!=='string'||
        !/^auto_[a-f0-9]{64}$/.test(d.knowledgeId)
      )return null;

      const record=(await db.collection(
        'athena_knowledge'
      ).doc(d.knowledgeId).get()).data();

      if(!eligibleSeed(record,d,id))
        return null;

      const checks=mergeSourceChecks(
        d.publicSourceChecks||[],
        [],
        d.topic,
        now
      );

      if(!checks)return null;

      const groups=new Map();

      for(const c of checks){

        for(const s of c.statements){

          if(!groups.has(s))
            groups.set(s,[]);

          groups.get(s).push(c);
        }
      }

      if(!groups.size)return null;

      const lines=[];

      for(
        const [s,rows] of
        [...groups].slice(0,voice?2:4)
      ){

        const hosts=[
          ...new Set(
            rows.map(r=>new URL(r.url).hostname)
          )
        ];

        lines.push(

          `${hosts.join(' and ')} reports: “${s}”`+

          (voice?'':'\n'+rows.map(
            r=>r.url+
              ' (checked '+
              new Date(r.checkedAt).toISOString()+
              ')'
          ).join('\n'))
        );
      }

      return 'Here are source-attributed statements from my recent public research, not independently verified conclusions.\n'+

        lines.join('\n\n')+

        '\nRepeated wording does not establish independent evidence; different statements may need further comparison.';
    };

    const result=await Promise.race([

      work(),

      new Promise((_,reject)=>{

        timer=setTimeout(
          ()=>reject(Error('deadline')),
          timeoutMs
        );
      })
    ]);

    return result||

      'I do not have eligible current source statements for that exact research topic. I have not verified its claims.';

  }catch{

    return 'My public source assessment records are unavailable right now.';

  }finally{

    clearTimeout(timer);
  }
}
