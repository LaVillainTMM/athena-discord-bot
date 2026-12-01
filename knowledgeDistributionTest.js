
import assert from "node:assert/strict";

import {
  sameEvidenceIds,
  validateDistributionRecord,
  validatePromotionAudit,
  buildDistributionState,
  buildEvidenceDistributionState,
  buildRevocationApproval,
  buildRevokedDistributionState
} from "./knowledge/knowledgeDistributionPolicy.js";

import {
  buildSharingApproval,
  isSharedKnowledgeAuthorized,
  isEvidenceSharingAuthorized
} from "./knowledge/knowledgeSharingPolicy.js";

import {
  isCacheEligible
} from "./knowledge/knowledgeSyncPolicy.js";

import {
  isSearchableKnowledge
} from "./knowledge/knowledgeSearchPolicy.js";

const record = {

  knowledgeId: "a".repeat(64),

  content: "Synthetic research proposition.",

  classification: "strongly_supported",

  verified: true,

  verificationStatus: "verified",

  knowledgeScope: "general",

  approvalAuditId: "a".repeat(20),

  approvedBy: "synthetic_reviewer",

  revision: 1,

  evidenceRevision: 3,

  evidenceIds: [

    "b".repeat(64),

    "c".repeat(64)
  ],

  sharedRetrievalAllowed: false,

  cacheEligible: false
};

const review = {

  expectedKnowledgeRevision: 1,

  expectedEvidenceRevision: 3,

  generalKnowledgeConfirmed: true,

  privacyApproved: true,

  distributionRightsApproved: true,

  evidenceDistributionApproved: true,

  reviewNotes:
    "Synthetic knowledge distribution review."
};

const approval =
  buildSharingApproval(review);

const audit = {

  action: "promote_knowledge",

  schemaVersion: 1,

  knowledgeId: record.knowledgeId,

  reviewerUID: record.approvedBy,

  classification: record.classification,

  revision: record.revision,

  evidenceRevision:
    record.evidenceRevision,

  evidenceIds: record.evidenceIds,

  evidenceReviews: []
};

const sharingAuditId =
  "b".repeat(20);

const sharedRecord = {

  ...record,

  ...buildDistributionState(
    record,
    sharingAuditId
  )
};

const evidence = {

  knowledgeId: record.knowledgeId,

  evidenceId: record.evidenceIds[0],

  knowledgeScope: "general",

  reviewStatus: "approved",

  authenticityConfirmed: true,

  sourceInspected: true,

  privacyReviewStatus: "approved",

  rightsReviewStatus: "approved",

  reviewRevision: 2
};

const sharedEvidence = {

  ...evidence,

  ...buildEvidenceDistributionState(
    evidence,
    record,
    sharingAuditId
  )
};

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Matching evidence IDs accepted", () => {

  assert.equal(
    sameEvidenceIds(["a", "b"], ["b", "a"]),
    true
  );
});

test("Different evidence IDs rejected", () => {

  assert.equal(
    sameEvidenceIds(["a", "b"], ["a", "c"]),
    false
  );
});

test("Duplicate evidence IDs rejected", () => {

  assert.equal(
    sameEvidenceIds(["a", "a"], ["a", "a"]),
    false
  );
});

test("Permanent knowledge accepted", () => {

  assert.equal(
    validateDistributionRecord(record, approval),
    true
  );
});

test("Private knowledge rejected", () => {

  assert.equal(

    validateDistributionRecord({

      ...record,

      knowledgeScope: "private"

    }, approval),

    false
  );
});

test("Unverified knowledge rejected", () => {

  assert.equal(

    validateDistributionRecord({

      ...record,

      verified: false

    }, approval),

    false
  );
});

test("Changed knowledge revision rejected", () => {

  assert.equal(

    validateDistributionRecord({

      ...record,

      revision: 2

    }, approval),

    false
  );
});

test("Changed evidence revision rejected", () => {

  assert.equal(

    validateDistributionRecord({

      ...record,

      evidenceRevision: 4

    }, approval),

    false
  );
});

test("Matching promotion audit accepted", () => {

  assert.equal(
    validatePromotionAudit(record, audit),
    true
  );
});

test("Modified promotion audit rejected", () => {

  assert.equal(

    validatePromotionAudit(record, {

      ...audit,

      reviewerUID: "different_reviewer"

    }),

    false
  );
});

test("Invalid sharing audit ID rejected", () => {

  assert.throws(() =>
    buildDistributionState(record, "invalid")
  );
});

test("Distribution enables authorized retrieval", () => {

  assert.equal(
    isSharedKnowledgeAuthorized(sharedRecord),
    true
  );
});

test("Distribution enables cache eligibility", () => {

  assert.equal(
    isCacheEligible(sharedRecord),
    true
  );

  assert.equal(
    sharedRecord.syncStatus,
    "pending"
  );
});

test("Distribution enables knowledge search", () => {

  assert.equal(
    isSearchableKnowledge(sharedRecord),
    true
  );
});

test("Distributed evidence accepted", () => {

  assert.equal(

    isEvidenceSharingAuthorized(
      sharedEvidence,
      sharedRecord
    ),

    true
  );
});

test("Valid revocation approval accepted", () => {

  assert.equal(

    buildRevocationApproval(review)
      .expectedEvidenceRevision,

    3
  );
});

test("Invalid revocation revision rejected", () => {

  assert.throws(() =>
    buildRevocationApproval({

      ...review,

      expectedKnowledgeRevision: 0
    })
  );
});

test("Revocation blocks shared retrieval", () => {

  const revoked = {

    ...sharedRecord,

    ...buildRevokedDistributionState()
  };

  assert.equal(
    isSharedKnowledgeAuthorized(revoked),
    false
  );

  assert.equal(
    isSearchableKnowledge(revoked),
    false
  );
});

test("Revocation blocks cached knowledge", () => {

  const revoked = {

    ...sharedRecord,

    ...buildRevokedDistributionState()
  };

  assert.equal(
    isCacheEligible(revoked),
    false
  );
});

test("Revocation blocks previously shared evidence", () => {

  const revoked = {

    ...sharedRecord,

    ...buildRevokedDistributionState()
  };

  assert.equal(

    isEvidenceSharingAuthorized(
      sharedEvidence,
      revoked
    ),

    false
  );

  assert.equal(
    revoked.verified,
    true
  );
});

console.log(
  "\nAll knowledge distribution tests passed."
);
