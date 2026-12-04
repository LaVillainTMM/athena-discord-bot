import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { createApprovedSourceInspection } from "./approvedSourceInspectionPolicy.js";

export const {
  registerSourceSnapshot,
  approveSourceProcessing
} = createApprovedSourceInspection({

  firestore,

  authorize: requireKnowledgeReviewer,

  timestamp: () =>
    admin.firestore.FieldValue.serverTimestamp(),

  enabled: () => [
    "ATHENA_KNOWLEDGE_APPROVAL",
    "ATHENA_KNOWLEDGE_ACQUISITION",
    "ATHENA_EVIDENCE_INSPECTION"
  ].every(k => process.env[k] === "true")
});
