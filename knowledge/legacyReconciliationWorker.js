// Independent, bounded local passes: no provider calls and no general
// claim approval or sharing grant. Invalid records remain held.
import {createHash} from "node:crypto";
import {admin,firestore} from "../firebase.js";
import {runDueJob} from "../lib/researchControl.js";
import {REGISTRY,APPROVALS,approveRegistryRecord,metadataApprovalEnabled} from "./autonomousMetadataApproval.js";
import {metadataLead} from "./publicMetadataClassification.js";
import {validMigration,legacyReferenceLink} from "./legacyReconciliationPolicy.js";
import {MIGRATION_COLLECTION} from "./legacyMigrationRepository.js";

const cursorOk=id=>typeof id==="string"&&id.length>0&&Buffer.byteLength(id,"utf8")<=1500&&!id.includes("/");
const docId=()=>admin.firestore.FieldPath.documentId();
const bump=(counts,k)=>{counts[k]=(counts[k]||0)+1;};
const linkEnabled=()=>metadataApprovalEnabled()&&process.env.ATHENA_LEGACY_REVIEW==="true";

export async function runFreshRegistryIndex(){
  if(!metadataApprovalEnabled())return {status:"disabled"};
  return runDueJob("stage41_fresh_registry_index",300000,async checkpoint=>{
    const now=Date.now(),counts={};
    let q=firestore.collection(REGISTRY).where("checkedAt",">=",now-86400000)
      .orderBy("checkedAt").orderBy(docId()).limit(25);
    if(Number.isSafeInteger(checkpoint?.checkedAt)&&cursorOk(checkpoint?.after))
      q=q.startAfter(checkpoint.checkedAt,checkpoint.after);
    const page=await q.get();
    for(const doc of page.docs){
      if(!metadataApprovalEnabled())return {counts,checkpoint};
      try{bump(counts,await approveRegistryRecord(firestore,doc.id));}
      catch{bump(counts,"held_or_changed");}
    }
    const last=page.docs.at(-1);
    console.log("[Stage41FreshRegistry]",JSON.stringify({inspected:page.size,counts}));
    return {counts,checkpoint:page.size===25&&Number.isSafeInteger(last?.data().checkedAt)&&cursorOk(last.id)
      ?{checkedAt:last.data().checkedAt,after:last.id}:null};
  },300000,300000);
}

async function linkOne(ref,status){
  return firestore.runTransaction(async tx=>{
    if(!linkEnabled())return "disabled";
    const m=(await tx.get(ref)).data();
    if(!validMigration(ref.id,m)||m.status!==status)return "invalid_or_changed";
    const source=await tx.get(firestore.collection("athena_knowledge").doc(m.legacyId));
    const doi=source.exists?metadataLead(source.data()):null;
    let result={status:"not_exact_public_metadata"};
    if(doi){
      const registryId=createHash("sha256").update(doi).digest("hex");
      const registry=(await tx.get(firestore.collection(REGISTRY).doc(registryId))).data();
      const approval=(await tx.get(firestore.collection(APPROVALS).doc(registryId))).data();
      result=legacyReferenceLink(ref.id,m,source,registryId,registry,approval);
    }
    if(!linkEnabled())return "disabled";
    if(result.patch){
      if(Object.entries(result.patch).every(([k,v])=>m[k]===v))return "already_linked";
      tx.update(ref,result.patch);
    }else if(m.referenceStatus==="public_metadata_linked"){
      tx.update(ref,{referenceStatus:"reference_held",publicReferenceId:null,referenceRegistryHash:null,
        referenceCheckedAt:null,referenceScope:null});
    }
    return result.status;
  },{maxAttempts:1});
}

export async function runLegacyReferenceLinking(){
  if(!linkEnabled())return {status:"disabled"};
  const results={};
  for(const status of ["triaged","evidence_preparation_required"]){
    try{
      results[status]=await runDueJob("stage41_legacy_link_"+status,300000,async checkpoint=>{
        let q=firestore.collection(MIGRATION_COLLECTION).where("status","==",status).orderBy(docId()).limit(10);
        if(cursorOk(checkpoint?.after))q=q.startAfter(checkpoint.after);
        const page=await q.get(),counts={};
        for(const doc of page.docs){
          if(!linkEnabled())return {counts,checkpoint};
          try{bump(counts,await linkOne(doc.ref,status));}
          catch{bump(counts,"held_or_changed");}
        }
        console.log("[Stage41LegacyLink]",JSON.stringify({status,inspected:page.size,counts}));
        return {counts,checkpoint:page.size===10?{after:page.docs.at(-1).id}:null};
      },300000,300000);
    }catch{results[status]={status:"unavailable"};}
  }
  return results;
}
