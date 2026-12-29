import { admin, firestore } from "../firebase.js";
import { requireKnowledgeReviewer } from "./knowledgeAuthorization.js";
import { discoverResearchSources } from "./sourceDiscovery.js";
import { createApprovedDiscovery } from "./approvedDiscoveryPolicy.js";
import { createHash } from "node:crypto";
import { gapReviewSources, deduplicateSources } from "./sourceDiscoveryPolicy.js";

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

      const limit=Math.min(5,Math.max(1,Number(task.maxSources)||5));
      if(sources.length>=limit)return {
        status:"discovered",sources:sources.slice(0,limit),failedProviders:[]
      };
      // The caller already passed the approved external-query gate.
      // Local leads cannot starve additional source discovery.
      try{
        const extra=await discoverResearchSources(task);
        return {status:"discovered",
          sources:deduplicateSources([...sources,...extra.sources],limit),
          failedProviders:extra.failedProviders||[]};
      }catch{
        return {status:"discovered",sources,failedProviders:["supplemental_discovery"]};
      }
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
