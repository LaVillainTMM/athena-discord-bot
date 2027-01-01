// A machine approval is a claim about registry fields, never about article findings.
// No source record, human audit, distribution gate or general claim is changed.
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {publicationDOI,validPublication} from "./publicPublicationPolicy.js";
import {metadataLead} from "./publicMetadataClassification.js";
import {tokenizeKnowledgeText} from "./knowledgeSearchPolicy.js";

export const REGISTRY="athena_verified_publication_metadata";
export const APPROVALS="athena_machine_verified_metadata";
export const MATCHES="athena_machine_metadata_matches";
export const POLICY="crossref_registry_fields_v1";
const hash=v=>createHash("sha256").update(v).digest("hex");
const idOk=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const sourceIdOk=v=>typeof v==="string"&&v.length>0&&v.length<=1500&&!v.includes("/");
const words=v=>[...new Set(tokenizeKnowledgeText(v).filter(t=>t.length>=3))].slice(0,40);
export const metadataApprovalEnabled=()=>process.env.ATHENA_AUTO_PUBLIC_METADATA_APPROVAL==="true"&&
  process.env.ATHENA_KNOWLEDGE_COMPLETION==="true";

export function approvalFor(registryId,record,now=Date.now()){
  const doi=publicationDOI(record?.facts?.doi);
  if(!doi||registryId!==hash(doi)||!validPublication(doi,record,now))return null;
  const {title,publisher,issuedYear}=record.facts;
  return {
    approvalId:registryId,approvalType:"autonomous_registry_metadata",
    policy:POLICY,status:"machine_approved",scope:"public_bibliographic_metadata",
    registryId,doi,title,publisher,issuedYear,source:record.source,
    registryHash:record.contentHash,checkedAt:record.checkedAt,
    expiresAt:record.checkedAt+86400000,
    searchTerms:words(title+" "+publisher),
    articleClaimsVerified:false,originalRecordAuthorized:false,
    sharedClaimPromotion:false
  };
}

export function exactMetadataMatch(raw,approval){
  return Boolean(approval&&metadataLead(raw)===approval.doi&&
    raw.title===approval.title&&raw.content===
    "Publication metadata (not verified claims): "+approval.title+
    "\nPublisher: "+approval.publisher+"\nYear: "+approval.issuedYear);
}

export async function approveRegistryRecord(db,id,{now=Date.now(),enabled=metadataApprovalEnabled}={}){
  if(!enabled()||!idOk(id))return "disabled_or_invalid";
  return db.runTransaction(async tx=>{
    if(!enabled())return "disabled_or_invalid";
    const registryRef=db.collection(REGISTRY).doc(id);
    const registry=(await tx.get(registryRef)).data();
    const next=approvalFor(id,registry,now);
    if(!next)return "stale_or_invalid_registry";
    const ref=db.collection(APPROVALS).doc(id);
    const prior=(await tx.get(ref)).data();
    if(isDeepStrictEqual(prior,next))return "already_approved";
    if(!enabled())return "disabled_or_invalid";
    tx.set(ref,next);
    return "machine_approved";
  },{maxAttempts:1});
}

// Each receipt links a specific pending source revision. It does not approve the
// rest of the raw document, replace it, or claim that it was reviewed by a person.
export async function matchPendingMetadata(db,sourceId,registryId,{now=Date.now(),enabled=metadataApprovalEnabled}={}){
  if(!enabled()||!sourceIdOk(sourceId)||!idOk(registryId))return "disabled_or_invalid";
  return db.runTransaction(async tx=>{
    const source=await tx.get(db.collection("athena_knowledge").doc(sourceId));
    const current=(await tx.get(db.collection(REGISTRY).doc(registryId))).data();
    const approval=(await tx.get(db.collection(APPROVALS).doc(registryId))).data();
    const validated=approvalFor(registryId,current,now);
    if(!source.exists||!source.updateTime||!validated||
       !isDeepStrictEqual(approval,validated)||!exactMetadataMatch(source.data(),validated))return "held";
    const id=hash(JSON.stringify([sourceId,registryId]));
    const ref=db.collection(MATCHES).doc(id);
    const prior=(await tx.get(ref)).data();
    const next={matchId:id,sourceId,sourceUpdatedAt:source.updateTime,
      registryId,registryHash:validated.registryHash,checkedAt:validated.checkedAt,
      policy:POLICY,status:"machine_approved_metadata_only",
      originalRecordAuthorized:false,articleClaimsVerified:false};
    if(prior?.sourceUpdatedAt?.isEqual(source.updateTime)&&
       prior.registryHash===next.registryHash&&prior.checkedAt===next.checkedAt&&
       prior.status===next.status&&prior.policy===POLICY&&
       prior.matchId===id&&prior.sourceId===sourceId&&prior.registryId===registryId&&
       prior.originalRecordAuthorized===false&&prior.articleClaimsVerified===false)return "already_matched";
    if(!enabled())return "disabled_or_invalid";
    tx.set(ref,next);
    return "matched_pending_metadata";
  },{maxAttempts:1});
}

// Registry results are revalidated at every read. An expired or altered receipt
// never becomes context. A keyword hit is a related publication, not an answer.
export async function lookupApprovedMetadata(db,topic,{now=Date.now(),enabled=metadataApprovalEnabled,limit=3}={}){
  if(!enabled()||typeof topic!=="string"||topic.length>300)return [];
  const doi=publicationDOI(topic.replace(/^https:\/\/doi\.org\//i,""));
  const terms=words(topic).slice(0,8);
  if(!doi&&terms.length<2)return [];
  const col=db.collection(APPROVALS);
  const query=doi?null:col.where("searchTerms","array-contains-any",terms).limit(15);
  let candidates=doi?[await col.doc(hash(doi)).get()]:(await query.get()).docs;
  const rows=[],target=Math.min(3,Math.max(1,limit));
  for(let page=0;page<2;page++){
    for(const doc of candidates){
      if(!doc.exists||!idOk(doc.id))continue;
      const stored=doc.data();
      if(!stored||stored.expiresAt<now)continue;
      const actual=(await db.collection(REGISTRY).doc(doc.id).get()).data();
      const rebuilt=approvalFor(doc.id,actual,now);
      if(!enabled()||!rebuilt||!isDeepStrictEqual(rebuilt,stored))continue;
      const matched=terms.filter(t=>rebuilt.searchTerms.includes(t)).length;
      if(!doi&&(matched<2||matched/terms.length<0.6))continue;
      rows.push({kind:"verified_registry_metadata",url:rebuilt.source,at:rebuilt.checkedAt,
        quote:JSON.stringify({doi:rebuilt.doi,title:rebuilt.title,publisher:rebuilt.publisher,year:rebuilt.issuedYear}),
        topic,scope:"registry_fields_only",articleClaimsVerified:false});
      if(rows.length>=target)break;
    }
    if(!query||candidates.length<15||rows.length||page===1||!enabled())break;
    // Expired receipts in the first bounded window must not hide the next page.
    try{candidates=(await query.startAfter(candidates.at(-1)).get()).docs;}
    catch{break;}
  }
  return enabled()?rows:[];
}
