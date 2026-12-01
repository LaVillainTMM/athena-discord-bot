
import assert from "node:assert/strict";

import {
  buildPromotionApproval,
  validatePromotionClaim,
  validateEvidenceReviewAudit,
  buildPromotionState
} from "./knowledge/knowledgePromotionPolicy.js";

import {
  buildEvidenceReview
} from "./knowledge/evidenceReviewPolicy.js";

const review = {

  classification: "strongly_supported",

  reviewNotes:
    "Synthetic evidence promotion review.",

  expectedEvidenceRevision: 3,

  evidenceReviewed: true,

  limitationsReviewed: true,

  generalKnowledgeConfirmed: true
};

const approval =
  buildPromotionApproval(review);

const claim = {

  claim:
    "Copper is an electrical conductor.",

  verified: false,

  verificationStatus: "awaiting_approval",

  classification: "strongly_supported",

  knowledgeScope: "general",

  sharedRetrievalAllowed: false,

  evidenceRevision: 3,

  assessedEvidenceRevision: 3,

  evidenceAssessment: {

    eligibleForApproval: true
  }
};

const assessment =
  buildEvidenceReview({

    decision: "approved",

    relation: "supports",

    sourceType: "primary_research",

    authenticityConfirmed: true,

    sourceInspected: true,

    privacyApproved: true,

    rightsApproved: true,

    researchOrigin:
      "Synthetic experimental study",

    independenceConfirmed: true,

    independenceNotes:
      "Separate underlying research dataset.",

    methodologyNotes:
      "Synthetic controlled experiment.",

    limitations:
      "Restricted to synthetic test conditions.",

    reviewNotes:
      "Synthetic evidence review for testing."
  });

const evidence = {

  ...assessment,

  evidenceId: "synthetic_evidence",

  knowledgeId: "synthetic_knowledge",

  sourceId: "synthetic_source",

  snapshotId: "synthetic_snapshot",

  contentHash: "synthetic_hash",

  reviewedBy: "synthetic_reviewer",

  reviewerUID: "synthetic_reviewer",

  reviewRevision: 1
};

const audit = {

  action: "review_evidence",

  schemaVersion: 1,

  evidenceId: evidence.evidenceId,

  knowledgeId: evidence.knowledgeId,

  sourceId: evidence.sourceId,

  snapshotId: evidence.snapshotId,

  contentHash: evidence.contentHash,

  reviewerUID: evidence.reviewerUID,

  reviewRevision: 1,

  assessment
};

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Valid promotion approval accepted", () => {

  assert.equal(
    approval.classification,
    "strongly_supported"
  );
});

test("Unsupported classification rejected", () => {

  assert.throws(() =>
    buildPromotionApproval({

      ...review,

      classification: "established_fact"
    })
  );
});

test("Missing evidence review rejected", () => {

  assert.throws(() =>
    buildPromotionApproval({

      ...review,

      evidenceReviewed: false
    })
  );
});

test("Missing limitations review rejected", () => {

  assert.throws(() =>
    buildPromotionApproval({

      ...review,

      limitationsReviewed: false
    })
  );
});

test("Missing general knowledge approval rejected", () => {

  assert.throws(() =>
    buildPromotionApproval({

      ...review,

      generalKnowledgeConfirmed: false
    })
  );
});

test("Invalid evidence revision rejected", () => {

  assert.throws(() =>
    buildPromotionApproval({

      ...review,

      expectedEvidenceRevision: 0
    })
  );
});

test("Eligible claim accepted", () => {

  assert.equal(

    validatePromotionClaim(
      claim,
      approval
    ),

    true
  );
});

test("Changed evidence revision rejected", () => {

  assert.equal(

    validatePromotionClaim({

      ...claim,

      evidenceRevision: 4

    }, approval),

    false
  );
});

test("Stale assessment rejected", () => {

  assert.equal(

    validatePromotionClaim({

      ...claim,

      assessedEvidenceRevision: 2

    }, approval),

    false
  );
});

test("Private claim rejected", () => {

  assert.equal(

    validatePromotionClaim({

      ...claim,

      knowledgeScope: "private"

    }, approval),

    false
  );
});

test("Existing verified claim rejected", () => {

  assert.equal(

    validatePromotionClaim({

      ...claim,

      verified: true

    }, approval),

    false
  );
});

test("Disputed claim rejected", () => {

  assert.equal(

    validatePromotionClaim({

      ...claim,

      verificationStatus:
        "requires_investigation"

    }, approval),

    false
  );
});

test("Matching review audit accepted", () => {

  assert.equal(

    validateEvidenceReviewAudit(
      evidence,
      audit
    ),

    true
  );
});

test("Missing audit rejected", () => {

  assert.equal(

    validateEvidenceReviewAudit(
      evidence,
      null
    ),

    false
  );
});

test("Modified reviewer rejected", () => {

  assert.equal(

    validateEvidenceReviewAudit(
      evidence,

      {

        ...audit,

        reviewerUID: "different_reviewer"
      }
    ),

    false
  );
});

test("Modified evidence relationship rejected", () => {

  assert.equal(

    validateEvidenceReviewAudit({

      ...evidence,

      relation: "contradicts"

    }, audit),

    false
  );
});

test("Modified review revision rejected", () => {

  assert.equal(

    validateEvidenceReviewAudit({

      ...evidence,

      reviewRevision: 2

    }, audit),

    false
  );
});

test("Modified methodology rejected", () => {

  assert.equal(

    validateEvidenceReviewAudit({

      ...evidence,

      methodologyNotes: "Changed methodology"

    }, audit),

    false
  );
});

test("Promoted knowledge starts at revision one", () => {

  const state =
    buildPromotionState();

  assert.equal(state.revision, 1);

  assert.equal(state.verified, true);
});

test("Shared retrieval requires separate approval", () => {

  const state =
    buildPromotionState();

  assert.equal(
    state.sharedRetrievalAllowed,
    false
  );

  assert.equal(
    state.cacheEligible,
    false
  );

  assert.equal(
    state.syncStatus,
    "not_eligible"
  );
});

console.log(
  "\nAll knowledge promotion tests passed."
);
