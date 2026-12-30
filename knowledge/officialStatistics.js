// Machine-verified *source records*, not unrestricted claims or legacy sharing.
// Only documented CC-BY statistical indicators; never transmit legacy text.
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const STATISTICS="athena_verified_public_statistics";
const TTL=30*86400000;
export const COUNTRIES=Object.freeze({USA:"United States",CAN:"Canada",GBR:"United Kingdom",JPN:"Japan",IND:"India",BRA:"Brazil",AUS:"Australia",DEU:"Germany",FRA:"France",MEX:"Mexico",ZAF:"South Africa",KEN:"Kenya"});
export const INDICATORS=Object.freeze({
  "SP.POP.TOTL":{name:"population",unit:"people",max:2000000000,integer:true},
  "AG.LND.TOTL.K2":{name:"land area",unit:"square kilometers",max:20000000},
  "SP.DYN.LE00.IN":{name:"life expectancy at birth",unit:"years",max:130}
});
export function statisticRequest(text){
  if(typeof text!=="string"||text.length>160)return null;
  const s=text.trim().replace(/^(?:athena[, ]+)?(?:verify |what was (?:the )?|what is (?:the )?|tell me the )?/i,"").replace(/[?.!]$/,"");
  const m=/^(population|land area|life expectancy(?: at birth)?) (?:of|in) ([a-z ]{3,32}) (?:in|for) (\d{4})$/i.exec(s);
  if(!m)return null;
  const label=m[1].toLowerCase().replace(/^life expectancy$/,"life expectancy at birth");
  const indicator=Object.keys(INDICATORS).find(k=>INDICATORS[k].name===label);
  const country=Object.keys(COUNTRIES).find(k=>k.toLowerCase()===m[2].toLowerCase()||COUNTRIES[k].toLowerCase()===m[2].toLowerCase());
  const year=Number(m[3]);
  return country&&indicator&&year>=1960&&year<new Date().getUTCFullYear()?{kind:"statistic",country,indicator,year}:null;
}
export function statisticURL(req){
  if(req?.kind!=="statistic"||!Object.hasOwn(COUNTRIES,req.country)||!Object.hasOwn(INDICATORS,req.indicator)||
    !Number.isInteger(req.year)||req.year<1960||req.year>=new Date().getUTCFullYear())throw Error("Invalid statistic");
  return "https://api.worldbank.org/v2/country/"+req.country+"/indicator/"+req.indicator+"?date="+req.year+"&format=json&source=2";
}
export function permittedStatisticURL(url){
  try{
    const u=new URL(url),m=/^\/v2\/country\/([A-Z]{3})\/indicator\/([A-Z0-9.]+)$/.exec(u.pathname);
    return !!m&&statisticURL({kind:"statistic",country:m[1],indicator:m[2],year:Number(u.searchParams.get("date"))})===u.href;
  }catch{return false;}
}
export const statisticId=req=>hash(statisticURL(req));
export function extractStatistic(req,raw,checkedAt=Date.now()){
  const source=statisticURL(req),meta=raw?.[0],rows=raw?.[1],spec=INDICATORS[req.indicator];
  if(!Array.isArray(raw)||raw.length!==2||!meta||String(meta.total)!=="1"||String(meta.pages)!=="1"||
     !Array.isArray(rows)||rows.length!==1||!Number.isSafeInteger(checkedAt)||checkedAt<=0)return null;
  const r=rows[0],v=r?.value;
  if(r?.countryiso3code!==req.country||r?.indicator?.id!==req.indicator||r?.date!==String(req.year)||
     typeof v!=="number"||!Number.isFinite(v)||v<=0||v>spec.max||(spec.integer&&!Number.isSafeInteger(v)))return null;
  return {schemaVersion:1,country:req.country,indicator:req.indicator,year:req.year,value:v,unit:spec.unit,
    source,license:"CC BY 4.0",publisher:"World Bank, World Development Indicators",
    checkedAt,expiresAt:checkedAt+TTL,responseHash:hash(raw),recordId:statisticId(req)};
}
function valid(row,req,now){
  try{
    const spec=INDICATORS[req.indicator];
    return row?.schemaVersion===1&&row.recordId===statisticId(req)&&row.country===req.country&&
      row.indicator===req.indicator&&row.year===req.year&&row.unit===spec.unit&&row.source===statisticURL(req)&&
      row.license==="CC BY 4.0"&&row.publisher==="World Bank, World Development Indicators"&&
      /^[a-f0-9]{64}$/.test(row.responseHash||"")&&Number.isSafeInteger(row.checkedAt)&&row.checkedAt>0&&
      row.checkedAt<=now&&row.expiresAt===row.checkedAt+TTL&&typeof row.value==="number"&&Number.isFinite(row.value)&&
      row.value>0&&row.value<=spec.max&&(!spec.integer||Number.isSafeInteger(row.value));
  }catch{return false;}
}
export function mergeStatistic(old,row,req,now=Date.now()){
  if(!valid(row,req,now))throw Error("Invalid source record");
  if(old&&(!valid(old.current,req,now)||!["source_confirmed","source_revision_observed"].includes(old.status)))throw Error("Invalid existing receipt");
  if(old&&old.current.checkedAt>row.checkedAt)return old;
  if(old&&old.current.checkedAt===row.checkedAt){
    if(isDeepStrictEqual(old.current,row))return old;
    throw Error("Conflicting receipt at same instant");
  }
  const changed=!!old&&old.current.value!==row.value;
  const previous=changed?old.current:old?.previous||null;
  // Retain a source revision, not a false claim of independent corroboration.
  return {status:changed?"source_revision_observed":old?.status||"source_confirmed",current:row,previous,
    knowledgeScope:"public_structured_source",verifiedSourceField:true,sharedRetrievalAllowed:false};
}
export function readStatistic(saved,req,now=Date.now()){
  if(!saved||saved.verifiedSourceField!==true||saved.knowledgeScope!=="public_structured_source"||
    saved.sharedRetrievalAllowed!==false||!["source_confirmed","source_revision_observed"].includes(saved.status)||
    !valid(saved.current,req,now)||saved.current.expiresAt<=now||
    (saved.previous!==null&&(!valid(saved.previous,req,now)||saved.previous.checkedAt>=saved.current.checkedAt)))return null;
  return saved;
}
export async function acquireStatistic(db,req,fetchJSON,now=Date.now){
  const raw=await fetchJSON(statisticURL(req));
  const at=now(),row=extractStatistic(req,raw,at);
  if(!row)return null;
  const ref=db.collection(STATISTICS).doc(statisticId(req));
  return db.runTransaction(async tx=>{
    const before=(await tx.get(ref)).data();
    const next=mergeStatistic(before,row,req,at);
    if(next!==before)tx.set(ref,next);
    return readStatistic(next,req,at);
  },{maxAttempts:1});
}
export function formatStatistic(entry){
  const r=entry.current,prev=entry.previous;
  const sentence="World Bank reports "+COUNTRIES[r.country]+"'s "+INDICATORS[r.indicator].name+" for "+r.year+" as "+String(r.value)+" "+r.unit+".";
  return sentence+(prev&&prev.value!==r.value?" Earlier retrieved value: "+prev.value+" "+r.unit+"; the source has revised the figure.":"")+
    "\nSource: "+r.source+"\nWorld Development Indicators, CC BY 4.0. This is a verified source field, not independent proof or a current estimate.";
}
export async function statisticReply(db,req,{fetchJSON,runJob,now=Date.now}){
  try{
    const cached=readStatistic((await db.collection(STATISTICS).doc(statisticId(req)).get()).data(),req,now());
    if(cached)return formatStatistic(cached);
    const job=await runJob("public_statistic_lookup_v1",60000,()=>acquireStatistic(db,req,fetchJSON,now),30000,60000);
    return job.status==="completed"&&job.result?formatStatistic(job.result):"No current matching World Bank record confirmed ("+job.status+").";
  }catch{return "Official statistics are unavailable. No value was verified.";}
}
export function nextStatBatch(offset=0){
  const all=Object.keys(COUNTRIES).flatMap(country=>Object.keys(INDICATORS).map(indicator=>({kind:"statistic",country,indicator,year:2023})));
  const start=Number.isInteger(offset)&&offset>=0&&offset<all.length?offset:0;
  return {rows:all.slice(start,start+3),next:start+3>=all.length?0:start+3};
}
