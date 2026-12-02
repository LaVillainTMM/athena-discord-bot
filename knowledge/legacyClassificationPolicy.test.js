
import assert from "node:assert/strict";

import {
  buildLegacyClassification as classify
} from "./legacyClassificationPolicy.js";

const approval = {

  decision: "general",

  privacyApproved: true,

  generalKnowledgeConfirmed: true,

  reviewNotes:
    "Original record reviewed for general knowledge."
};

const result = classify({}, approval);

assert.equal(
  result.status,
  "evidence_preparation_required"
);

assert.equal(result.verified, false);

assert.equal(
  result.sharedRetrievalAllowed,
  false
);

assert.equal(
  result.cacheEligible,
  false
);

assert.throws(() =>
  classify({
    knowledgeScope: "private"
  }, approval)
);

assert.throws(() =>
  classify({
    user_id: "example"
  }, approval)
);

assert.throws(() =>
  classify({}, {
    ...approval,
    privacyApproved: false
  })
);

assert.throws(() =>
  classify({}, {
    ...approval,
    generalKnowledgeConfirmed: false
  })
);

assert.throws(() =>
  classify({}, {
    ...approval,
    decision: "unknown"
  })
);

assert.equal(
  classify({}, {
    ...approval,
    decision: "restricted"
  }).status,
  "restricted"
);

assert.equal(
  classify({}, {
    ...approval,
    decision: "defer"
  }).status,
  "triaged"
);

assert.throws(() =>
  classify({}, {
    ...approval,
    reviewNotes: ""
  })
);

console.log(
  "PASS: 12 legacy classification checks"
);
