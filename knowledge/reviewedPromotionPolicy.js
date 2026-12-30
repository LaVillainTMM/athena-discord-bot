// A distinct machine actor may promote a previously human-reviewed claim.
// This never creates reviews, authorizes processing, or grants sharing.
export const MACHINE_ACTOR="athena_machine_reviewed_promotion_v1";
export const machinePromotionEnabled=(env=process.env)=>[
  "ATHENA_AUTO_REVIEWED_PROMOTION","ATHENA_KNOWLEDGE_APPROVAL",
  "ATHENA_KNOWLEDGE_PROMOTION","ATHENA_KNOWLEDGE_ASSESSMENT"
].every(k=>env[k]==="true");
export function machinePromotionReview(claim){
  if(claim?.verificationStatus!=="awaiting_approval"||claim.verified!==false||
    claim.knowledgeScope!=="general"||claim.sharedRetrievalAllowed!==false||
    claim.classification!=="strongly_supported"||claim.evidenceAssessment?.eligibleForApproval!==true||
    !Number.isSafeInteger(claim.evidenceRevision)||claim.evidenceRevision<1||
    claim.evidenceRevision!==claim.assessedEvidenceRevision)return null;
  return {classification:"strongly_supported",expectedEvidenceRevision:claim.evidenceRevision,
    evidenceReviewed:true,limitationsReviewed:true,generalKnowledgeConfirmed:true,
    reviewNotes:"Machine promotion of previously authenticated evidence reviews; exact current revision and provenance rechecked. Distribution remains unapproved."};
}
export function eligibleReviewedEvidence(evidence,assessment){
  // Do not automatically promote around rejected, pending or disputed evidence.
  return Array.isArray(evidence)&&evidence.length>=2&&assessment?.eligibleForApproval===true&&
    assessment.independentSourceCount>=2&&assessment.primarySourceCount>=1&&assessment.contradictingCount===0&&
    assessment.pendingCount===0&&evidence.every(e=>e.reviewStatus==="approved"&&
      e.reviewerUID!==MACHINE_ACTOR&&typeof e.reviewerUID==="string"&&e.reviewerUID.length>0&&
      e.privacyReviewStatus==="approved"&&e.rightsReviewStatus==="approved"&&
      ["supports","contextual"].includes(e.relation));
}
