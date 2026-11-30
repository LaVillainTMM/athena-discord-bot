import assert from "node:assert/strict";

import {
  evaluateEvidence
} from "./knowledge/knowledgeValidator.js";

const approvedEvidence = {
  reviewStatus: "approved",
  authenticityConfirmed: true,
  sourceInspected: true,
  reviewedBy: "synthetic_test_reviewer",
  relation: "supports"
};

const evidence = [
  {
    ...approvedEvidence,
    evidenceId: "test_source_1",
    sourceType: "primary_research",
    independenceGroup: "research_group_a"
  },
  {
    ...approvedEvidence,
    evidenceId: "test_source_2",
    sourceType: "peer_reviewed_research",
    independenceGroup: "research_group_b"
  }
];

const empty = evaluateEvidence([]);

assert.equal(empty.verified, false);
assert.equal(empty.eligibleForApproval, false);

console.log("[PASS] Empty evidence rejected");

const supported = evaluateEvidence(evidence);

assert.equal(supported.eligibleForApproval, true);
assert.equal(supported.verified, false);

console.log("[PASS] Supported claim awaits approval");

const disputed = evaluateEvidence([
  ...evidence,
  {
    ...approvedEvidence,
    evidenceId: "test_source_3",
    sourceType: "primary_research",
    independenceGroup: "research_group_c",
    relation: "contradicts"
  }
]);

assert.equal(disputed.classification, "disputed");
assert.equal(disputed.eligibleForApproval, false);

console.log("[PASS] Contradictory evidence detected");

const dependent = evaluateEvidence([
  evidence[0],
  {
    ...evidence[1],
    independenceGroup: "research_group_a"
  }
]);

assert.equal(dependent.eligibleForApproval, false);

console.log("[PASS] Dependent sources rejected");

const unreviewed = evaluateEvidence([
  {
    ...evidence[0],
    reviewStatus: "pending"
  },
  evidence[1]
]);

assert.equal(unreviewed.eligibleForApproval, false);

console.log("[PASS] Unreviewed evidence rejected");

console.log("All knowledge validation tests passed.");
