import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { discoverResearchSources } from "./sourceDiscovery.js";
import { createApprovedDiscovery } from "./approvedDiscoveryPolicy.js";

export const discoverAuthorizedTask = createApprovedDiscovery({
  firestore,

  authorize: requireKnowledgeReviewer,

  discover: discoverResearchSources,

  timestamp: () =>
    admin.firestore.FieldValue.serverTimestamp(),

  enabled: () =>
    process.env.ATHENA_KNOWLEDGE_APPROVAL === "true" &&
    process.env.ATHENA_KNOWLEDGE_ACQUISITION === "true" &&
    process.env.ATHENA_SOURCE_DISCOVERY === "true"
});
