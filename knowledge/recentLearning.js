import {validPublication} from './publicPublicationPolicy.js';
import {newOnDay} from './verificationTimeline.js';
import {validCachedRecall} from './officialRecallPolicy.js';

export function learningQuestion(text){

  const s=String(text||'')
    .toLowerCase()
    .replace(/[’']/g,'')
    .replace(/[,.?!]/g,' ')
    .replace(/\s+/g,' ')
    .trim()
    .replace(
      /^(?:(?:hey|okay|ok) )?(?:athena|atina|athina|athene) /,
      ''
    );

  return /^(?:whats|what is) something new you(?:ve| have)? learned today$/.test(s)||
    /^(?:what (?:have you learned|did you learn) today|tell me something (?:new )?you (?:learned|have learned) today|learning update)$/.test(s);
}

function day(time,zone){

  return new Intl.DateTimeFormat('en-CA',{
    timeZone:zone,
    year:'numeric',
    month:'2-digit',
    day:'2-digit'
  }).format(time);
}

function publication(saved,now){
  return validPublication(saved?.facts?.doi,saved,now);
}

function short(v,n){

  const s=v.replace(
    /[@`]/g,
    c=>c==='@'?'＠':'’'
  );

  return s.length>n
    ?s.slice(0,n-1)+'…'
    :s;
}

export async function recentLearning(db,{
  now=Date.now(),
  zone=process.env.ATHENA_LEARNING_TIME_ZONE||
    'America/Kentucky/Louisville',
  voice=false,
  timeoutMs=5000
}={}){

  let timer;

  try{

    const today=day(now,zone);

    const todayRecord=t=>day(t,zone);
    const query=async(collection,validate,field='checkedAt')=>{

      const snap=await db.collection(collection)
        .where(field,'>=',now-26*3600000)
        .orderBy(field,'desc')
        .limit(12)
        .get();

      return snap.docs
        .map(d=>d.data())
        .filter(r=>
          Number.isSafeInteger(r?.checkedAt)&&
          r.checkedAt<=now&&
          todayRecord(r.checkedAt)===today &&
          (field==='checkedAt'||newOnDay(r,today,todayRecord))
        )
        .map(r=>validate(r,now))
        .filter(Boolean);
    };

    const settled=[];
    const track=p=>p.then(
      value=>settled.push({status:'fulfilled',value}),
      ()=>settled.push({status:'rejected'})
    );
    const results=await Promise.race([

      Promise.all([

        track(query(
          'athena_verified_publication_metadata',
          publication
        )),

        track(query(
          'athena_verified_official_recalls',
          r=>validCachedRecall(r.facts?.campaign,r,now)
        )),
        track(query('athena_verified_publication_metadata',publication,'firstVerifiedAt')),
        track(query('athena_verified_official_recalls',
          r=>validCachedRecall(r.facts?.campaign,r,now),'firstVerifiedAt'))
      ]).then(()=>settled.slice()),

      new Promise((resolve,reject)=>{
        timer=setTimeout(
          ()=>{
            if(!settled.length) reject(Error('deadline'));
            else resolve([...settled,{status:'rejected'}]);
          },
          timeoutMs
        );
      })
    ]);

    const records=results
      .flatMap(r=>
        r.status==='fulfilled'?r.value:[]
      )
      .sort((a,b)=>Number(newOnDay(b,today,todayRecord))-Number(newOnDay(a,today,todayRecord))||b.checkedAt-a.checkedAt);

    const f=records[0];

    if(!f){

      console.log(
        '[LearningRecall]',
        results.some(r=>r.status==='rejected')
          ?'partial_unavailable'
          :'no_verified_record'
      );

      return results.some(r=>r.status==='rejected')

        ? 'I could not fully access my learning records. I cannot confirm a verified item from today.'

        : 'I have no validated public record from today in the recent records I checked. Research may still be in progress; I will not invent a discovery.';
    }

    console.log(
      '[LearningRecall] source_verified',
      f.scope
    );

    let reply=f.scope==='public_bibliographic_metadata'

      ? `Today I verified or rechecked a publication titled “${short(f.facts.title,140)}”, registered for ${f.facts.issuedYear} by ${short(f.facts.publisher,65)}. This confirms the registry information, not the study findings.`

      : `Today I verified or rechecked NHTSA recall ${f.facts.campaign}, which lists ${f.facts.potentialUnits.toLocaleString('en-US')} potentially affected units. That does not prove accident causation.`;

    if(newOnDay(f,today,todayRecord))
      reply+=' My first recorded verification of this identifier was today.';
    else if(Number.isSafeInteger(f.firstVerifiedAt))
      reply+=' I first recorded verification on '+todayRecord(f.firstVerifiedAt)+'; today was a recheck.';
    else reply+=' I cannot tell whether this was my first discovery.';
    if(results.some(r=>r.status==='rejected'))
      reply+=' Some other learning records were unavailable.';

    return voice

      ?reply

      :reply+'\nSource: '+f.source+
        '\nChecked: '+new Date(f.checkedAt).toISOString();

  }catch{

    console.warn('[LearningRecall] unavailable');

    return 'I cannot access my recent verified learning records right now. I will not invent a discovery.';

  }finally{

    clearTimeout(timer);
  }
}
