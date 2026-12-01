import assert from "node:assert/strict";

import {
  evaluateEvidence
} from "./knowledge/knowledgeValidationPolicy.js";

import {
  createIndependenceGroup
} from "./knowledge/evidenceReviewPolicy.js";

const approvedEvidence = {

  reviewStatus: "approved",

  authenticityConfirmed: true,

  sourceInspected: true,

  privacyReviewStatus: "approved",

  rightsReviewStatus: "approved",

  reviewSchemaVersion: 1,

  reviewedBy: "synthetic_reviewer",

  reviewerUID: "synthetic_reviewer",

  reviewAuditId: "synthetic_audit",

  reviewRevision: 1,

  independenceConfirmed: true,

  relation: "supports"
};

const evidence = [

  {

    ...approvedEvidence,

    evidenceId: "test_source_1",

    sourceType: "primary_research",

    independenceGroup:
      createIndependenceGroup(
        "Synthetic research group A"
      )
  },

  {

    ...approvedEvidence,

    evidenceId: "test_source_2",

    sourceType: "peer_reviewed_research",

    independenceGroup:
      createIndependenceGroup(
        "Synthetic research group B"
      )
  }
];

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Empty evidence rejected", () => {

  const result =
    evaluateEvidence([]);

  assert.equal(result.verified, false);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Independent evidence awaits approval", () => {

  const result =
    evaluateEvidence(evidence);

  assert.equal(
    result.eligibleForApproval,
    true
  );

  assert.equal(result.verified, false);
});

test("Contradictory evidence detected", () => {

  const result =
    evaluateEvidence([

      ...evidence,

      {

        ...approvedEvidence,

        evidenceId: "test_source_3",

        sourceType: "primary_research",

        relation: "contradicts"
      }
    ]);

  assert.equal(
    result.classification,
    "disputed"
  );

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Dependent evidence rejected", () => {

  const result =
    evaluateEvidence([

      evidence[0],

      {

        ...evidence[1],

        independenceGroup:
          evidence[0].independenceGroup
      }
    ]);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Unreviewed evidence blocks approval", () => {

  const result =
    evaluateEvidence([

      ...evidence,

      {

        ...evidence[0],

        evidenceId: "pending_source",

        reviewStatus: "pending"
      }
    ]);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Unresolved investigation blocks approval", () => {

  const result =
    evaluateEvidence([

      ...evidence,

      {

        ...evidence[0],

        evidenceId: "investigation_source",

        reviewStatus:
          "requires_investigation"
      }
    ]);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Missing review audit blocks approval", () => {

  const result =
    evaluateEvidence([

      evidence[0],

      {

        ...evidence[1],

        reviewAuditId: null
      }
    ]);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Unreviewed independence blocks approval", () => {

  const result =
    evaluateEvidence([

      evidence[0],

      {

        ...evidence[1],

        independenceConfirmed: false
      }
    ]);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Missing privacy approval blocks promotion", () => {

  const result =
    evaluateEvidence([

      evidence[0],

      {

        ...evidence[1],

        privacyReviewStatus: "pending"
      }
    ]);

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

test("Primary evidence required", () => {

  const result =
    evaluateEvidence(

      evidence.map(item => ({

        ...item,

        sourceType: "secondary_source"
      }))
    );

  assert.equal(
    result.eligibleForApproval,
    false
  );
});

console.log(
  "\nAll knowledge validation tests passed."
);
