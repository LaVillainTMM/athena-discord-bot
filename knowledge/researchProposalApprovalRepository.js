import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { createProposalApproval } from "./researchProposalApprovalPolicy.js";

export const approveResearchProposal = createProposalApproval({
  firestore,

  serverTimestamp: () =>
    admin.firestore.FieldValue.serverTimestamp(),

  authorize: requireKnowledgeReviewer,

  enabled: () =>
    process.env.ATHENA_KNOWLEDGE_APPROVAL === "true" &&
    process.env.ATHENA_KNOWLEDGE_ACQUISITION === "true"
});
