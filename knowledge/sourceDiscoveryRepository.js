import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { discoverResearchSources } from "./sourceDiscovery.js";
import { createApprovedDiscovery } from "./approvedDiscoveryPolicy.js";
import { createHash } from "node:crypto";
import { gapReviewSources } from "./sourceDiscoveryPolicy.js";

async function discoverWithGapEvidence(task) {
  const key = createHash("sha256")
    .update(task.topic.toLowerCase())
    .digest("hex");

  const target = (
    await firestore.collection("athena_gap_targets").doc(key).get()
  ).data();

  if (target?.proposalId === task.proposalId &&
      typeof target.knowledgeId === "string" &&
      /^[A-Za-z0-9_-]{1,100}$/.test(target.knowledgeId)) {

    const record = (
      await firestore.collection("athena_knowledge")
        .doc(target.knowledgeId).get()
    ).data();

    const sources = gapReviewSources(task, target, record);

    if (sources.length) {
      console.log(
        "[EvidenceIntake] Reusing pending source leads",
        sources.length
      );

      return {
        status: "discovered",
        sources,
        failedProviders: []
      };
    }
  }

  return discoverResearchSources(task);
}

export const discoverAuthorizedTask = createApprovedDiscovery({
  firestore,

  authorize: requireKnowledgeReviewer,

  discover: discoverWithGapEvidence,

  timestamp: () =>
    admin.firestore.FieldValue.serverTimestamp(),

  enabled: () =>
    process.env.ATHENA_KNOWLEDGE_APPROVAL === "true" &&
    process.env.ATHENA_KNOWLEDGE_ACQUISITION === "true" &&
    process.env.ATHENA_SOURCE_DISCOVERY === "true"
});
