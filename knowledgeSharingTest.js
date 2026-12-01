import assert from "node:assert/strict";

import {
  isSharedKnowledgeAuthorized,
  buildSharingApproval,
  isEvidenceSharingAuthorized
} from "./knowledge/knowledgeSharingPolicy.js";

import {
  isCacheEligible,
  buildCacheRecord,
  validateCacheRecord
} from "./knowledge/knowledgeSyncPolicy.js";

import {
  isSearchableKnowledge
} from "./knowledge/knowledgeSearchPolicy.js";

const knowledgeId = "a".repeat(64);

const evidenceId = "b".repeat(64);

const record = {

  knowledgeId,

  title: "Synthetic knowledge",

  content: "Synthetic test proposition.",

  subject: "Physics",

  category: "Testing",

  classification: "strongly_supported",

  verified: true,

  verificationStatus: "verified",

  knowledgeScope: "general",

  sharedRetrievalAllowed: true,

  sharingReviewStatus: "approved",

  approvalAuditId: "a".repeat(20),

  sharingAuditId: "b".repeat(20),

  cacheEligible: true,

  evidenceIds: [evidenceId],

  revision: 1,

  evidenceRevision: 3,

  sharedKnowledgeRevision: 1,

  sharedEvidenceRevision: 3
};

const evidence = {

  knowledgeId,

  evidenceId,

  knowledgeScope: "general",

  reviewStatus: "approved",

  authenticityConfirmed: true,

  sourceInspected: true,

  privacyReviewStatus: "approved",

  rightsReviewStatus: "approved",

  distributionReviewStatus: "approved",

  distributionAllowed: true,

  distributionAuditId:
    record.sharingAuditId,

  reviewRevision: 2,

  distributedReviewRevision: 2,

  distributedKnowledgeRevision: 1,

  distributedEvidenceRevision: 3
};

const review = {

  expectedKnowledgeRevision: 1,

  expectedEvidenceRevision: 3,

  generalKnowledgeConfirmed: true,

  privacyApproved: true,

  distributionRightsApproved: true,

  evidenceDistributionApproved: true,

  reviewNotes:
    "Synthetic distribution approval review."
};

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Authorized knowledge accepted", () => {

  assert.equal(
    isSharedKnowledgeAuthorized(record),
    true
  );
});

test("Private knowledge rejected", () => {

  assert.equal(
    isSharedKnowledgeAuthorized({

      ...record,

      knowledgeScope: "private"

    }),
    false
  );
});

test("Unshared knowledge rejected", () => {

  assert.equal(
    isSharedKnowledgeAuthorized({

      ...record,

      sharedRetrievalAllowed: false

    }),
    false
  );
});

test("Missing promotion audit rejected", () => {

  assert.equal(
    isSharedKnowledgeAuthorized({

      ...record,

      approvalAuditId: null

    }),
    false
  );
});

test("Missing sharing audit rejected", () => {

  assert.equal(
    isSharedKnowledgeAuthorized({

      ...record,

      sharingAuditId: null

    }),
    false
  );
});

test("Stale knowledge revision rejected", () => {

  assert.equal(
    isSharedKnowledgeAuthorized({

      ...record,

      revision: 2

    }),
    false
  );
});

test("Stale evidence revision rejected", () => {

  assert.equal(
    isSharedKnowledgeAuthorized({

      ...record,

      evidenceRevision: 4

    }),
    false
  );
});

test("Complete sharing review accepted", () => {

  assert.equal(

    buildSharingApproval(review)
      .privacyApproved,

    true
  );
});

test("Missing distribution rights rejected", () => {

  assert.throws(() =>
    buildSharingApproval({

      ...review,

      distributionRightsApproved: false
    })
  );
});

test("Missing evidence distribution approval rejected", () => {

  assert.throws(() =>
    buildSharingApproval({

      ...review,

      evidenceDistributionApproved: false
    })
  );
});

test("Authorized evidence accepted", () => {

  assert.equal(

    isEvidenceSharingAuthorized(
      evidence,
      record
    ),

    true
  );
});

test("Unshared evidence rejected", () => {

  assert.equal(

    isEvidenceSharingAuthorized({

      ...evidence,

      distributionAllowed: false

    }, record),

    false
  );
});

test("Stale evidence review rejected", () => {

  assert.equal(

    isEvidenceSharingAuthorized({

      ...evidence,

      reviewRevision: 3

    }, record),

    false
  );
});

test("Different distribution audit rejected", () => {

  assert.equal(

    isEvidenceSharingAuthorized({

      ...evidence,

      distributionAuditId: "c".repeat(20)

    }, record),

    false
  );
});

test("Unassociated evidence rejected", () => {

  assert.equal(

    isEvidenceSharingAuthorized({

      ...evidence,

      evidenceId: "c".repeat(64)

    }, record),

    false
  );
});

test("Unshared knowledge excluded from search", () => {

  assert.equal(

    isSearchableKnowledge({

      ...record,

      sharedRetrievalAllowed: false

    }),

    false
  );
});

test("Unshared knowledge excluded from cache", () => {

  assert.equal(

    isCacheEligible({

      ...record,

      sharedRetrievalAllowed: false

    }),

    false
  );
});

test("Authorized cache record accepted", () => {

  const now = Date.now();

  const cached =
    buildCacheRecord(
      knowledgeId,
      record,
      now
    );

  assert.equal(
    validateCacheRecord(cached, now),
    true
  );
});

test("Legacy cache schema rejected", () => {

  const now = Date.now();

  const cached =
    buildCacheRecord(
      knowledgeId,
      record,
      now
    );

  assert.equal(

    validateCacheRecord({

      ...cached,

      schemaVersion: 1

    }, now),

    false
  );
});

test("Modified cache authorization rejected", () => {

  const now = Date.now();

  const cached =
    buildCacheRecord(
      knowledgeId,
      record,
      now
    );

  assert.equal(

    validateCacheRecord({

      ...cached,

      sharingAuditId: "c".repeat(20)

    }, now),

    false
  );
});

console.log(
  "\nAll knowledge sharing tests passed."
);
