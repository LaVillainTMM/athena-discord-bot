import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {publicEvidenceURL} from './sourceDiscoveryPolicy.js';
import {validCachedRecall} from './officialRecallPolicy.js';

const PLANETS='Mercury|Venus|Earth|Mars|Jupiter|Saturn|Uranus|Neptune';
const METRICS='mean radius|equatorial radius|orbital period';

const TTL=30*86400000;
const LIMIT=12;
const COLLECTION='athena_public_measurements';

const hash=s=>createHash('sha256').update(s).digest('hex');

const agencies={
  'www.nasa.gov':'NASA',
  'science.nasa.gov':'NASA',
  'www.noaa.gov':'NOAA',
  'www.usgs.gov':'USGS'
};

const number='(?:[1-9]\\d{0,8}|[1-9]\\d{0,2}(?:,\\d{3}){1,2})(?:\\.\\d{1,6})?';

const first=new RegExp(
  `^(?:The )?(${METRICS}) of (${PLANETS}) is (${number}) (kilometers|days)\\.$`,
  'i'
);

const second=new RegExp(
  `^(${PLANETS}) has (?:a|an) (${METRICS}) of (${number}) (kilometers|days)\\.$`,
  'i'
);

function agency(url){

  if(typeof url!=='string'||publicEvidenceURL(url)!==url)
    return null;

  return agencies[new URL(url).hostname]||null;
}

function key(planet,metric){

  return planet.toLowerCase()+'_'+metric.replace(/ /g,'_').toLowerCase();
}

function canonical(planet,metric,value,unit){

  if(
    !new RegExp('^(?:'+PLANETS+')$','i').test(planet)||
    !new RegExp('^(?:'+METRICS+')$','i').test(metric)||
    !new RegExp('^'+number+'$').test(value)
  )return null;

  const p=planet.toLowerCase();
  const m=metric.toLowerCase();
  const u=unit.toLowerCase();

  if(u!==(m==='orbital period'?'days':'kilometers'))
    return null;

  const v=Number(value.replace(/,/g,''));

  if(!Number.isFinite(v)||v<=0)return null;

  return {
    planet:p,
    metric:m,
    value:String(v),
    unit:u
  };
}

export function extractMeasurements(raw,url,plain=false,now=Date.now()){

  const org=agency(url);

  if(!org||
    typeof raw!=='string'||
    raw.length>1000000||
    !Number.isSafeInteger(now)||
    now<0
  )return [];

  // Whole short standalone paragraphs only.
  // No model prose, snippets or partial matches.
  // Never store raw page text.

  const safe=raw.replace(
    /<(script|style|nav|footer|header|aside|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi,
    ' '
  );

  const paragraphs=plain
    ?safe.split(/\r?\n/)
    :[...safe.matchAll(/<p\b[^>]*>([^<>]{1,240})<\/p>/gi)].map(m=>m[1]);

  const out=new Map();
  const responseHash=hash(raw);

  for(const text of paragraphs){

    const s=text
      .replace(/&nbsp;/gi,' ')
      .replace(/\s+/g,' ')
      .trim();

    if(s.length>240)continue;

    const a=first.exec(s);
    const b=second.exec(s);

    const f=a
      ?canonical(a[2],a[1],a[3],a[4])
      :b
        ?canonical(b[1],b[2],b[3],b[4])
        :null;

    if(!f)continue;

    const row={
      ...f,
      url,
      agency:org,
      checkedAt:now,
      responseHash,
      statementHash:hash(s)
    };

    out.set(
      JSON.stringify([key(f.planet,f.metric),f.value]),
      row
    );

    // Ambiguous oversized page: fail closed.

    if(out.size>LIMIT)return [];
  }

  return [...out.values()];
}


function validObservation(row,k,now){

  if(!row||
    typeof row!=='object'||
    !agency(row.url)||
    agency(row.url)!==row.agency||
    !Number.isSafeInteger(row.checkedAt)||
    row.checkedAt<0||
    row.checkedAt>now||
    !/^[a-f0-9]{64}$/.test(row.responseHash||'')||
    !/^[a-f0-9]{64}$/.test(row.statementHash||'')
  )return false;

  const f=canonical(
    row.planet,row.metric,row.value,row.unit
  );

  return !!f&&
    key(f.planet,f.metric)===k&&
    isDeepStrictEqual(row,{
      ...f,
      url:row.url,
      agency:row.agency,
      checkedAt:row.checkedAt,
      responseHash:row.responseHash,
      statementHash:row.statementHash
    });
}

export function assessMeasurements(k,rows,now=Date.now()){

  if(!Array.isArray(rows)||
    rows.length>LIMIT||
    rows.some(r=>!validObservation(r,k,now))
  )return {status:'invalid',sources:[]};

  const fresh=rows.filter(
    r=>now-r.checkedAt<TTL
  );

  if(new Set(fresh.map(r=>r.value)).size>1)
    return {
      status:'disagreement',
      sources:fresh
    };

  if(new Set(fresh.map(r=>r.agency)).size<2)
    return {
      status:'insufficient_agencies',
      sources:fresh
    };

  return {
    status:'source_agreement',
    facts:{
      planet:fresh[0].planet,
      metric:fresh[0].metric,
      value:fresh[0].value,
      unit:fresh[0].unit
    },
    sources:fresh
  };
}

// =====================================================
// AUTOMATIC PERSISTENT EVIDENCE COMPARISON
// =====================================================

export async function recordMeasurements(db,rows,now=Date.now()){

  const groups=new Map();

  for(const r of rows){

    const k=key(r.planet,r.metric);

    if(!validObservation(r,k,now))
      throw Error('Invalid public measurement');

    if(!groups.has(k))groups.set(k,[]);

    groups.get(k).push(r);
  }

  const results=[];

  for(const [k,items] of groups){

    const ref=db.collection(COLLECTION).doc(k);

    const status=await db.runTransaction(async tx=>{

      const snap=await tx.get(ref);

      const old=snap.exists
        ?snap.data()
        :{observations:[]};

      if(!old||
        !Array.isArray(old.observations)||
        old.observations.length>LIMIT||
        old.observations.some(r=>!validObservation(r,k,now))
      )return 'invalid';

      if(old.overflowUntil>now)return 'capacity';

      const byURL=new Map();

      for(const r of [...old.observations,...items]){

        if(now-r.checkedAt>=TTL)continue;

        const prev=byURL.get(r.url)||[];

        if(prev.length&&prev[0].checkedAt>r.checkedAt)
          continue;

        const same=prev.length&&prev[0].checkedAt===r.checkedAt
          ?prev:[];

        byURL.set(
          r.url,
          [...same.filter(x=>x.value!==r.value),r]
        );
      }

      const next=[...byURL.values()].flat();

      if(next.length>LIMIT){

        tx.set(ref,{
          observations:old.observations,
          overflowUntil:now+TTL
        });

        return 'capacity';
      }

      const result=assessMeasurements(k,next,now);

      tx.set(ref,{
        observations:next,
        overflowUntil:0
      });

      return result.status;
    });

    results.push(status);
  }

  return results;
}

// =====================================================
// DIRECT CONVERSATIONAL FACT RETRIEVAL
// =====================================================

export function publicFactQuestion(text){

  if(typeof text!=='string'||text.length>250)
    return null;

  const s=text
    .toLowerCase()
    .trim()
    .replace(
      /^(?:(?:hey|okay|ok)\s+)?(?:athena|atina|athina|athene)[,\s]+/,
      ''
    )
    .replace(/[?.!]$/,'')
    .trim();

  const a=new RegExp(
    `^(?:what is|tell me) (?:the )?(${METRICS}) of (${PLANETS})$`,
    'i'
  ).exec(s);

  if(a)return {
    type:'measurement',
    key:key(a[2],a[1])
  };

  const b=/^(?:what is|tell me about|explain) (?:nhtsa )?recall (\d{2}v\d{6})$/i.exec(s);

  return b
    ?{type:'recall',key:b[1].toUpperCase()}
    :null;
}

export async function publicFactAnswer(db,text,{
  voice=false,
  now=Date.now(),
  timeoutMs=2500
}={}){

  const q=publicFactQuestion(text);

  if(!q)return null;

  let timer;

  try{

    const ref=db.collection(
      q.type==='measurement'
        ?COLLECTION
        :'athena_verified_official_recalls'
    ).doc(q.key);

    const snap=await Promise.race([

      ref.get(),

      new Promise((_,reject)=>{

        timer=setTimeout(
          ()=>reject(Error('deadline')),
          timeoutMs
        );
      })
    ]);

    const saved=snap.data();

    if(q.type==='recall'){

      const r=validCachedRecall(q.key,saved,now);

      if(!r)
        return 'I do not have a current validated official record for that recall.';

      const f=r.facts;

      const reply=`NHTSA campaign ${f.campaign}, received ${f.reportReceivedDate}, lists ${f.manufacturer.replace(/[@`]/g,'')} and ${f.potentialUnits.toLocaleString('en-US')} potentially affected units. That does not establish applicability to a specific vehicle or accident causation.`;

      return voice
        ?reply
        :reply+'\nSource: '+r.source;
    }

    if(saved?.overflowUntil>now)
      return 'My measurement evidence is over its review capacity; I cannot confirm agreement.';

    const r=assessMeasurements(
      q.key,
      saved?.observations||[],
      now
    );

    if(r.status==='disagreement')
      return 'My current official source records disagree. I cannot confirm a single value.';

    if(r.status!=='source_agreement')
      return 'I do not yet have matching current records from two official agencies for that measurement.';

    const f=r.facts;

    const orgs=[
      ...new Set(r.sources.map(s=>s.agency))
    ];

    const reply=`${orgs.join(' and ')} report the same value for the ${f.metric} of ${f.planet}: ${f.value} ${f.unit}. This is source agreement, not proof of independent measurements.`;

    return voice
      ?reply
      :reply+'\nSources: '+[...new Set(r.sources.map(s=>s.url))].join('\n');

  }catch{

    return 'My verified public fact records are unavailable right now.';

  }finally{

    clearTimeout(timer);
  }
}

