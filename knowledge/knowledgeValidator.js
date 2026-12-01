import {
  getClaimEvidence
} from "./evidenceManager.js";

import {
  evaluateEvidence
} from "./knowledgeValidationPolicy.js";

export {
  evaluateEvidence
} from "./knowledgeValidationPolicy.js";
export async function validateKnowledge(
  knowledgeId
) {

  const evidence =
    await getClaimEvidence(
      knowledgeId,
      100
    );

  if (evidence.length >= 100) {

    return {

      knowledgeId,

      verified: false,

      eligibleForApproval: false,

      classification: "unverified",

      verificationStatus:
        "requires_manual_review",

      reason:
        "Evidence retrieval limit reached"
    };
  }

  const assessment =
    evaluateEvidence(evidence);

  console.log(
    `[KnowledgeValidator] ${knowledgeId}: ` +
    assessment.verificationStatus
  );

  return {
    knowledgeId,
    ...assessment
  };
}
