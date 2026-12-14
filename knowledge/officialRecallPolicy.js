import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {timelineCore,saveVerification} from './verificationTimeline.js';

const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const TTL=86400000;

export function recallId(v){
  return typeof v==='string' && /^\d{2}V\d{6}$/i.test(v.trim())
    ? v.trim().toUpperCase():null;
}

export function recallInTopic(topic){
  if(typeof topic!=='string'||topic.length>250) return null;

  const ids=[...new Set(
    (topic.match(/\b\d{2}V\d{6}\b/gi)||[]).map(recallId)
  )];

  return /\b(?:recall|campaign|nhtsa)\b/i.test(topic)&&ids.length===1
    ? ids[0]:null;
}

export function recallURL(id){
  if(!recallId(id)) throw Error('Invalid campaign');

  return 'https://api.nhtsa.gov/recalls/campaignNumber?campaignNumber='+recallId(id);
}

function clean(v){
  return typeof v==='string'&&v.trim()===v&&
    v.length>0&&v.length<=200&&!/[<>\p{Cc}\p{Cf}]/u.test(v);
}

function date(v){
  if(typeof v!=='string'||!/^\d{2}\/\d{2}\/\d{4}$/.test(v))
    return null;

  const [m,d,y]=v.split('/').map(Number);

  if(y<1900||y>2100)return null;

  const t=new Date(Date.UTC(y,m-1,d));

  return t.getUTCFullYear()===y&&
    t.getUTCMonth()===m-1&&
    t.getUTCDate()===d
      ?t.toISOString().slice(0,10):null;
}

export function recallFact(id,data,now=Date.now()){

  id=recallId(id);

  const rows=data?.results;

  if(!id||!Array.isArray(rows)||
     rows.length<1||rows.length>2000||
     data.Count!==rows.length||
     !Number.isSafeInteger(now)||now<0)
    return null;

  const values=[];

  for(const r of rows){

    if(recallId(r?.NHTSACampaignNumber)!==id||
       !clean(r.Manufacturer)||
       !date(r.ReportReceivedDate)||
       !Number.isSafeInteger(r.PotentialNumberofUnitsAffected)||
       r.PotentialNumberofUnitsAffected<0)
      return null;

    values.push({
      campaign:id,
      manufacturer:r.Manufacturer,
      reportReceivedDate:date(r.ReportReceivedDate),
      potentialUnits:r.PotentialNumberofUnitsAffected
    });
  }

  const facts=values[0];

  // Reject contradictory campaign-level records.
  // Do not sum repeated totals across vehicle rows.

  if(values.some(v=>!isDeepStrictEqual(v,facts)))
    return null;

  return {
    facts,
    source:recallURL(id),
    checkedAt:now,
    status:'source_verified',
    scope:'public_official_recall_record',
    method:'nhtsa_campaign_fields_v1',
    contentHash:hash(facts),
    incidentCausationVerified:false,
    vehicleApplicabilityVerified:false,
    sharedClaimPromotion:false
  };
}

export function validCachedRecall(id,saved,now=Date.now()){

  const core=timelineCore(saved);
  if(!core||
     !Number.isSafeInteger(saved.checkedAt)||
     saved.checkedAt>now||
     now-saved.checkedAt>=TTL)
    return null;

  const f=saved.facts;

  if(typeof f?.reportReceivedDate!=='string')
    return null;

  const [y,m,d]=f.reportReceivedDate.split('-');

  const r=recallFact(id,{
    Count:1,
    results:[{
      NHTSACampaignNumber:f.campaign,
      Manufacturer:f.manufacturer,
      ReportReceivedDate:`${m}/${d}/${y}`,
      PotentialNumberofUnitsAffected:f.potentialUnits
    }]
  },saved.checkedAt);

  return r&&isDeepStrictEqual(r,core)?saved:null;
}

export async function lookupRecall(id,{db,fetchJSON,runJob}){

  id=recallId(id);

  if(!id)throw Error('Invalid campaign');

  const ref=db.collection(
    'athena_verified_official_recalls'
  ).doc(id);

  const prior=validCachedRecall(
    id,(await ref.get()).data()
  );

  if(prior)
    return {status:'source_verified',fact:prior};

  const job=await runJob(async()=>{

    const fact=recallFact(
      id,await fetchJSON(recallURL(id))
    );

    if(!fact)
      return {status:'unverified',fact:null};

    const saved=await saveVerification(db,ref,fact,(prior,now)=>validCachedRecall(id,prior,now));
    return {status:'source_verified',fact:saved};
  });

  return job.status==='completed'
    ?job.result
    :{status:job.status,fact:null};
}

export function formatRecall(result){

  const f=result.fact;

  if(!f)
    return 'Official recall verification: '+result.status+
      '. No verified campaign facts returned.';

  return 'NHTSA official campaign record (source-attributed facts):\n'+
    JSON.stringify(f.facts,null,2)+
    '\nSource: '+f.source+
    '\nChecked: '+new Date(f.checkedAt).toISOString()+
    '\nPotential units are the campaign total, not a sum of model rows. '+
    'A recall record does not establish applicability to an individual vehicle or causation in an incident.';
}
