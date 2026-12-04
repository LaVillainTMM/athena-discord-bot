import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { createKnowledgeId } from "./knowledgeRepository.js";
import { createEvidenceId } from "./evidenceManager.js";
import { createApprovedClaimRegistration } from "./approvedClaimRegistrationPolicy.js";

export const {
  getCandidateReview,
  approveCandidatePrivacy,
  registerResearchCandidate
} = createApprovedClaimRegistration({
  firestore,
  authorize: requireKnowledgeReviewer,
  createKnowledgeId,
  createEvidenceId,

  timestamp: () =>
    admin.firestore.FieldValue.serverTimestamp(),

  deleteField: () =>
    admin.firestore.FieldValue.delete(),

  enabled: () => [
    "ATHENA_KNOWLEDGE_APPROVAL",
    "ATHENA_KNOWLEDGE_ACQUISITION",
    "ATHENA_EVIDENCE_INSPECTION",
    "ATHENA_CLAIM_EXTRACTION",
    "ATHENA_CLAIM_REGISTRATION"
  ].every(k => process.env[k] === "true")
});
