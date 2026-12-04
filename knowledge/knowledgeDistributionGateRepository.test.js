import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";

const ID = "a".repeat(64);

const EVIDENCE_IDS = [
  "b".repeat(64),
  "c".repeat(64)
];

const PROMOTION_ID = "d".repeat(20);
const SHARING_ID = "e".repeat(20);

const COLLECTIONS = {
  knowledge: "athena_knowledge",
  evidence: "athena_evidence"
};

const AUDIT_COLLECTION =
  "athena_knowledge_review_audit";


// Simulated Firestore.
// No Firebase credentials or network required.

const firebaseSource = `
export const firestore = {

  documents: new Map(),

  reads: [],

  transactions: 0,

  failure: null,

  collection(name) {

    return {

      doc(id) {

        return {
          id,
          path: name + "/" + id
        };
      }
    };
  },

  async runTransaction(work, options) {

    this.transactions++;

    if (options?.maxAttempts !== 1) {
      throw new Error("Unexpected retry configuration");
    }

    return work({

      get: async ref => {

        this.reads.push(ref.path);

        if (this.failure === ref.path) {
          throw new Error("Simulated database failure");
        }

        const exists =
          this.documents.has(ref.path);

        return {

          id: ref.id,

          exists,

          data: () =>
            structuredClone(
              this.documents.get(ref.path)
            )
        };
      }
    });
  }
};
`;

const firebaseURL =
  "data:text/javascript," +
  encodeURIComponent(firebaseSource);

const repositoryURL =
  "data:text/javascript," +
  encodeURIComponent(
    "export const COLLECTIONS = " +
    JSON.stringify(COLLECTIONS)
  );


// Replace only the repository's database
// dependencies during this test process.

const hooks = registerHooks({

  resolve(specifier, context, nextResolve) {

    if (
      context.parentURL?.endsWith(
        "/knowledgeDistributionGateRepository.js"
      )
    ) {

      if (specifier === "../firebase.js") {

        return {
          url: firebaseURL,
          shortCircuit: true
        };
      }

      if (specifier === "./knowledgeRepository.js") {

        return {
          url: repositoryURL,
          shortCircuit: true
        };
      }
    }

    return nextResolve(specifier, context);
  }
});

let repository;
let firestore;

try {

  repository = await import(
    "./knowledgeDistributionGateRepository.js"
  );

  ({ firestore } = await import(firebaseURL));

} finally {

  hooks.deregister();
}

const {
  verifyDistributionInTransaction,
  verifyKnowledgeDistribution,
  getAuthorizedKnowledgeRecord
} = repository;


const knowledgePath =
  COLLECTIONS.knowledge + "/" + ID;

const promotionPath =
  AUDIT_COLLECTION + "/" + PROMOTION_ID;

const sharingPath =
  AUDIT_COLLECTION + "/" + SHARING_ID;

const evidencePath = id =>
  COLLECTIONS.evidence + "/" + id;


// Construct authorized synthetic knowledge.

function resetDatabase() {

  firestore.documents.clear();

  firestore.reads.length = 0;

  firestore.transactions = 0;

  firestore.failure = null;

  const record = {

    knowledgeId: ID,

    title: "Synthetic knowledge",

    content: "Synthetic test content",

    verified: true,

    verificationStatus: "verified",

    knowledgeScope: "general",

    classification: "strongly_supported",

    approvedBy: "synthetic-reviewer",

    sharedRetrievalAllowed: true,

    sharingReviewStatus: "approved",

    approvalAuditId: PROMOTION_ID,

    sharingAuditId: SHARING_ID,

    revision: 3,

    evidenceRevision: 5,

    sharedKnowledgeRevision: 3,

    sharedEvidenceRevision: 5,

    cacheEligible: true,

    evidenceIds: [...EVIDENCE_IDS]
  };

  firestore.documents.set(
    knowledgePath,
    record
  );

  firestore.documents.set(
    promotionPath,
    {
      action: "promote_knowledge",

      schemaVersion: 1,

      knowledgeId: ID,

      reviewerUID: record.approvedBy,

      classification: record.classification,

      revision: 3,

      evidenceRevision: 5,

      evidenceIds: [...EVIDENCE_IDS],

      evidenceReviews: []
    }
  );

  firestore.documents.set(
    sharingPath,
    {
      action: "authorize_knowledge_sharing",

      knowledgeId: ID,

      promotionAuditId: PROMOTION_ID,

      revision: 3,

      evidenceRevision: 5,

      approval: {

        privacyApproved: true,

        distributionRightsApproved: true,

        generalKnowledgeConfirmed: true,

        evidenceDistributionApproved: true
      }
    }
  );

  for (const evidenceId of EVIDENCE_IDS) {

    firestore.documents.set(
      evidencePath(evidenceId),
      {
        evidenceId,

        knowledgeId: ID,

        knowledgeScope: "general",

        reviewStatus: "approved",

        authenticityConfirmed: true,

        sourceInspected: true,

        privacyReviewStatus: "approved",

        rightsReviewStatus: "approved",

        distributionReviewStatus: "approved",

        distributionAllowed: true,

        distributionAuditId: SHARING_ID,

        reviewRevision: 2,

        distributedReviewRevision: 2,

        distributedKnowledgeRevision: 3,

        distributedEvidenceRevision: 5
      }
    );
  }
}


// 1. Authorized knowledge.

test("authorized repository record", async () => {

  resetDatabase();

  const result =
    await verifyKnowledgeDistribution(ID);

  assert.equal(result.authorized, true);

  assert.equal(result.knowledgeId, ID);

  assert.equal(result.revision, 3);

  assert.equal(result.evidenceRevision, 5);

  assert.equal(result.evidenceCount, 2);

  assert.equal(result.automaticRetry, false);

  assert.equal(firestore.transactions, 1);

  assert.equal(firestore.reads.length, 5);

  assert.equal(Object.isFrozen(result), true);
});


// 2. Invalid identity must not query Firestore.

test("invalid ID causes no database reads", async () => {

  resetDatabase();

  const result =
    await verifyKnowledgeDistribution("invalid");

  assert.equal(result.authorized, false);

  assert.equal(
    result.reason,
    "invalid_knowledge_identity"
  );

  assert.equal(firestore.transactions, 0);

  assert.equal(firestore.reads.length, 0);
});


// 3-13. Unauthorized or inconsistent records.

const rejectionCases = [

  [
    "missing knowledge",
    () => firestore.documents.delete(knowledgePath),
    "knowledge_missing"
  ],

  [
    "knowledge identity mismatch",
    () => {
      firestore.documents.get(knowledgePath)
        .knowledgeId = "f".repeat(64);
    },
    "knowledge_identity_mismatch"
  ],

  [
    "private knowledge",
    () => {
      firestore.documents.get(knowledgePath)
        .knowledgeScope = "private";
    },
    "sharing_not_authorized"
  ],

  [
    "revoked sharing",
    () => {
      firestore.documents.get(knowledgePath)
        .sharedRetrievalAllowed = false;
    },
    "sharing_not_authorized"
  ],

  [
    "missing promotion audit",
    () => firestore.documents.delete(promotionPath),
    "promotion_audit_missing"
  ],

  [
    "missing sharing audit",
    () => firestore.documents.delete(sharingPath),
    "sharing_audit_missing"
  ],

  [
    "missing evidence document",
    () => firestore.documents.delete(
      evidencePath(EVIDENCE_IDS[0])
    ),
    "evidence_document_missing"
  ],

  [
    "evidence document identity mismatch",
    () => {
      firestore.documents.get(
        evidencePath(EVIDENCE_IDS[0])
      ).evidenceId = EVIDENCE_IDS[1];
    },
    "evidence_document_identity_mismatch"
  ],

  [
    "stale promotion revision",
    () => {
      firestore.documents.get(promotionPath)
        .revision = 2;
    },
    "promotion_audit_invalid"
  ],

  [
    "stale sharing evidence revision",
    () => {
      firestore.documents.get(sharingPath)
        .evidenceRevision = 4;
    },
    "sharing_audit_invalid"
  ],

  [
    "revoked evidence distribution",
    () => {
      firestore.documents.get(
        evidencePath(EVIDENCE_IDS[0])
      ).distributionAllowed = false;
    },
    "evidence_distribution_not_authorized"
  ]
];

for (const [name, modify, reason] of rejectionCases) {

  test(name, async () => {

    resetDatabase();

    modify();

    const result =
      await verifyKnowledgeDistribution(ID);

    assert.equal(result.authorized, false);

    assert.equal(result.reason, reason);

    assert.equal(result.record, null);

    assert.equal(result.automaticRetry, false);

    assert.equal(firestore.transactions, 1);
  });
}


// 14. Duplicate evidence identities.

test("duplicate evidence IDs rejected", async () => {

  resetDatabase();

  firestore.documents.get(knowledgePath)
    .evidenceIds = [
      EVIDENCE_IDS[0],
      EVIDENCE_IDS[0]
    ];

  const result =
    await verifyKnowledgeDistribution(ID);

  assert.equal(result.authorized, false);

  assert.equal(
    result.reason,
    "evidence_identity_invalid"
  );

  assert.equal(firestore.reads.length, 1);
});


// 15. Evidence read budget.

test("evidence limit enforced", async () => {

  resetDatabase();

  firestore.documents.get(knowledgePath)
    .evidenceIds = Array.from(
      { length: 21 },
      (_, i) => i.toString(16).padStart(64, "0")
    );

  const result =
    await verifyKnowledgeDistribution(ID);

  assert.equal(result.authorized, false);

  assert.equal(
    result.reason,
    "evidence_identity_invalid"
  );

  assert.equal(firestore.reads.length, 1);
});


// 16. Database failure is not authorization denial.

test("database failure propagates without retry", async () => {

  resetDatabase();

  firestore.failure = sharingPath;

  await assert.rejects(

    verifyKnowledgeDistribution(ID),

    /Simulated database failure/
  );

  assert.equal(firestore.transactions, 1);
});


// 17. Existing transaction compatibility.

test("existing transaction supported", async () => {

  resetDatabase();

  const result =
    await firestore.runTransaction(

      tx => verifyDistributionInTransaction(tx, ID),

      { maxAttempts: 1 }
    );

  assert.equal(result.authorized, true);

  assert.equal(firestore.transactions, 1);
});


// 18. Authorized record retrieval.

test("authorized record returned", async () => {

  resetDatabase();

  const record =
    await getAuthorizedKnowledgeRecord(ID);

  assert.equal(record.knowledgeId, ID);

  assert.equal(record.revision, 3);
});


// 19. Unauthorized record retrieval.

test("unauthorized record returns null", async () => {

  resetDatabase();

  firestore.documents.get(knowledgePath)
    .sharedRetrievalAllowed = false;

  const record =
    await getAuthorizedKnowledgeRecord(ID);

  assert.equal(record, null);
});


// 20. Retrieval cannot conceal database failure.

test("retrieval propagates database failure", async () => {

  resetDatabase();

  firestore.failure = knowledgePath;

  await assert.rejects(

    getAuthorizedKnowledgeRecord(ID),

    /Simulated database failure/
  );

  assert.equal(firestore.transactions, 1);
});


// 21. Invalid transaction rejected.

test("invalid transaction rejected", async () => {

  resetDatabase();

  await assert.rejects(

    verifyDistributionInTransaction(null, ID),

    /Firestore transaction required/
  );

  assert.equal(firestore.reads.length, 0);
});
