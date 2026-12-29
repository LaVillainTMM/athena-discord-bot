import {publicGapSeed} from "./sourceDiscoveryPolicy.js";
import {metadataLead} from "./publicMetadataClassification.js";
import {inspectLegacyPrivacy} from "./legacyReviewPolicy.js";
import {buildResearchProposal} from "./researchIntakePolicy.js";
import {buildSourceCandidate} from "./sourceDiscoveryPolicy.js";
import {validateSourceSnapshot} from "./evidenceInspectionPolicy.js";
import {requireReviewNotes} from "./knowledgeAuthorizationPolicy.js";

export const validId=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const lanes={
  proposals:["athena_research_proposals","status","pending_operator_review"],
  tasks:["athena_acquisition_queue","requestedBy"],
  snapshots:["athena_source_snapshots","submittedBy"],
  candidates:["athena_claim_candidates","submittedBy"],
  claims:["athena_claims","knowledgeScope","general"],
  ready_claims:["athena_claims","verificationStatus","awaiting_approval"],
  legacy:["athena_legacy_migration","status","triaged"]
};
export function batchItems(items) {
  if(!Array.isArray(items)||items.length<1||items.length>5)throw Error("Select 1–5 proposals");
  const seen=new Set();
  return items.map(({proposalId,expectedTopic,generalResearchApproved,externalQueryApproved,reviewNotes})=>{
    if(!validId(proposalId)||seen.has(proposalId)||typeof expectedTopic!=="string"||
       expectedTopic.length<3||expectedTopic.length>250||
       generalResearchApproved!==true||externalQueryApproved!==true)throw Error("Invalid explicit approval");
    seen.add(proposalId);
    return {proposalId,expectedTopic,generalResearchApproved,externalQueryApproved,reviewNotes:requireReviewNotes(reviewNotes)};
  });
}
export async function approveBatch(items,token,approve,discover=null) {
  const approved=batchItems(items), results=[];
  if(discover&&approved.length>2)throw Error("Immediate discovery limited to two topics");
  for(const {proposalId,...review} of approved) {
    let result;
    try {result=await approve(proposalId,review,token);}
    catch {results.push({proposalId,status:"not_confirmed_inspect_before_retry"});continue;}
    const row={proposalId,result};
    if(discover&&validId(result?.taskId)){
      try{row.discovery=await discover(result.taskId,token);}
      catch{row.discoveryStatus="not_confirmed_inspect_task_before_retry";}
    }
    results.push(row);
  }
  return {results};
}
export function workbenchRow(lane,id,d,uid) {
  if(!validId(id)||!d)return null;
  if(lane==="proposals"){
    try{
      const p=buildResearchProposal(d);
      if(p.proposalId!==id||Object.keys(p).some(k=>p[k]!==d[k]))return null;
      return {id,topic:p.topic,status:p.status,origin:p.origin};
    }catch{return null;}
  }
  if(lane==="tasks"&&d.taskId===id&&d.requestedBy===uid&&d.knowledgeScope==="general")
    return {id,topic:d.topic,status:d.status,sourceIds:(d.discoveredSourceIds||[]).slice(0,10).filter(validId)};
  if(lane==="snapshots"&&d.snapshotId===id&&d.submittedBy===uid&&validateSourceSnapshot(d))
    return {id,contentURL:d.contentURL,contentHash:d.contentHash,rightsBasis:d.rightsBasis,
      contentType:d.contentType,processingApproved:d.aiProcessingAllowed===true,
      status:d.extractionStatus||d.inspectionStatus,candidateIds:(d.candidateIds||[]).slice(0,10).filter(validId)};
  if(lane==="candidates"&&d.candidateId===id&&d.submittedBy===uid)
    return {id,snapshotId:d.snapshotId,status:d.registrationStatus||d.privacyReviewStatus,
      knowledgeId:d.knowledgeId||null,evidenceId:d.evidenceId||null};
  if((lane==="claims"||lane==="ready_claims")&&d.knowledgeId===id&&d.knowledgeScope==="general")
    return {id,status:d.verificationStatus,classification:d.classification,shared:d.sharedRetrievalAllowed===true,...(lane==="ready_claims"?{evidenceRevision:d.evidenceRevision??null,assessedEvidenceRevision:d.assessedEvidenceRevision??null,eligible:d.evidenceAssessment?.eligibleForApproval===true&&d.evidenceRevision===d.assessedEvidenceRevision}:{} )};
  if(lane==="legacy"&&d.migrationId===id&&d.status==="triaged")
    return {id,status:d.status,reviewRoute:d.reviewRoute,preparationStatus:d.preparationStatus};
  return null;
}
export function createWorkbench(db,documentId){
  return async function queue(lane,after,uid){
    if(!Object.hasOwn(lanes,lane)||(after!==undefined&&!validId(after)))throw Error("Invalid queue");
    const [collection,field,value]=lanes[lane];
    let query=db.collection(collection).where(field,"==",value??uid).orderBy(documentId()).limit(15);
    if(after)query=query.startAfter(after);
    const page=await query.get(), records=[];
    for(const doc of page.docs){
      const r=workbenchRow(lane,doc.id,doc.data(),uid);
      if(!r)continue;
      if(lane==="legacy"){
        const m=doc.data();
        if(m.sourceCollection==="athena_knowledge"&&typeof m.legacyId==="string"&&
           m.legacyId.length<=1500&&m.legacyId.length>0&&!m.legacyId.includes("/")){
          const raw=await db.collection("athena_knowledge").doc(m.legacyId).get();
          if(raw.exists&&m.sourceUpdatedAt&&raw.updateTime?.isEqual(m.sourceUpdatedAt)){
            const d=raw.data(),privacy=inspectLegacyPrivacy(d);
            r.privacyReason=privacy;
            // Only expose explicitly recognized autonomous public provenance.
            // Unclassified arbitrary legacy content is never displayed here.
            if(!["explicitly_restricted","user_associated"].includes(privacy)&&
               (metadataLead(d)||publicGapSeed(d,m.legacyId))){
              r.publicPreview={title:d.title,source:d.source};
              r.sourceStatus="unchanged_public_lead";
            }else r.sourceStatus="held_private_or_unknown_provenance";
          }else r.sourceStatus="source_changed_or_missing";
        }
      }
      if(lane==="tasks"){
        r.sources=[];
        for(const id of r.sourceIds.slice(0,5)){
          const source=(await db.collection("athena_research_sources").doc(id).get()).data();
          try{
            if(source?.sourceId===id&&buildSourceCandidate(source).sourceId===id)
              r.sources.push({id,title:source.title,url:source.url});
          }catch{}
        }
      }
      records.push(r);
    }
    return {records,nextCursor:page.size===15?page.docs.at(-1).id:null};
  };
}
