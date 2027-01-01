import {staleAssessment} from "./legacyReconciliationPolicy.js";
import {MAX_ASSESSMENT_EVIDENCE} from "./approvedCorroborationPolicy.js";

// No queue is fabricated. Reconstruct existing evidence using exactly the
// same authenticated provenance reader as the ordinary assessment processor.
export function createAssessmentRecovery({db,readEvidence,deriveId,stamp,deleteField,enabled}){
  return async function recover(id){
    if(!enabled()||!(/^[a-f0-9]{64}$/.test(id)))return "disabled_or_invalid";
    return db.runTransaction(async tx=>{
      const queueRef=db.collection("athena_learning_queue").doc(id);
      const claimRef=db.collection("athena_claims").doc(id);
      const q=(await tx.get(queueRef)).data(),claim=(await tx.get(claimRef)).data();
      const canonical=await tx.get(db.collection("athena_knowledge").doc(id));
      if(!staleAssessment(id,q,claim,canonical.exists,deriveId))return "not_stale_eligible";
      const page=await tx.get(db.collection("athena_evidence").where("knowledgeId","==",id).limit(MAX_ASSESSMENT_EVIDENCE+1));
      if(!page.size||page.size>MAX_ASSESSMENT_EVIDENCE)return "evidence_limit_or_missing";
      for(const doc of page.docs){
        const e=await readEvidence(tx,doc.id);
        if(e?.evidenceId!==doc.id||e.knowledgeId!==id)return "evidence_identity_mismatch";
      }
      if(!enabled())return "disabled_or_invalid";
      const now=stamp();
      tx.update(queueRef,{status:"pending",assessment:deleteField(),assessedEvidenceRevision:deleteField(),updatedAt:now});
      tx.update(claimRef,{classification:"unverified",verificationStatus:"pending",
        evidenceAssessment:deleteField(),assessedEvidenceRevision:deleteField(),updatedAt:now});
      return "requeued_for_assessment";
    },{maxAttempts:1});
  };
}
