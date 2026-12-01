import assert from "node:assert/strict";

import {
  createIndependenceGroup,
  buildEvidenceReview
} from "./knowledge/evidenceReviewPolicy.js";

const review = {

  decision: "approved",

  relation: "supports",

  sourceType: "primary_research",

  authenticityConfirmed: true,

  sourceInspected: true,

  privacyApproved: true,

  rightsApproved: true,

  researchOrigin:
    "Synthetic experiment A",

  independenceConfirmed: true,

  independenceNotes:
    "Separate underlying experimental dataset.",

  methodologyNotes:
    "Synthetic controlled experiment.",

  limitations:
    "Results limited to synthetic test conditions.",

  reviewNotes:
    "Synthetic evidence review for testing."
};

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Independent group deterministic", () => {

  assert.equal(
    createIndependenceGroup(
      "Synthetic experiment A"
    ),

    createIndependenceGroup(
      "Synthetic experiment A"
    )
  );
});

test("Research origin normalized", () => {

  assert.equal(
    createIndependenceGroup(
      "Synthetic experiment A"
    ),

    createIndependenceGroup(
      " SYNTHETIC   EXPERIMENT A "
    )
  );
});

test("Different origins produce different groups", () => {

  assert.notEqual(
    createIndependenceGroup(
      "Synthetic experiment A"
    ),

    createIndependenceGroup(
      "Synthetic experiment B"
    )
  );
});

test("Missing research origin rejected", () => {

  assert.throws(() =>
    createIndependenceGroup("")
  );
});

test("Complete evidence review accepted", () => {

  const result =
    buildEvidenceReview(review);

  assert.equal(
    result.reviewStatus,
    "approved"
  );
});

test("Missing authenticity rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      authenticityConfirmed: false
    })
  );
});

test("Missing inspection rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      sourceInspected: false
    })
  );
});

test("Missing privacy approval rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      privacyApproved: false
    })
  );
});

test("Missing usage rights rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      rightsApproved: false
    })
  );
});

test("Unreviewed independence rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      independenceConfirmed: false
    })
  );
});

test("Unknown source type rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      sourceType: "unknown"
    })
  );
});

test("Invalid relation rejected", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      relation: "absolute_truth"
    })
  );
});

test("Contradictory evidence retained", () => {

  const result =
    buildEvidenceReview({
      ...review,
      relation: "contradicts"
    });

  assert.equal(
    result.relation,
    "contradicts"
  );
});

test("Rejected evidence cannot support claim", () => {

  const result =
    buildEvidenceReview({
      ...review,
      decision: "rejected"
    });

  assert.equal(
    result.relation,
    "inconclusive"
  );

  assert.equal(
    result.authenticityConfirmed,
    false
  );
});

test("Investigation remains unresolved", () => {

  const result =
    buildEvidenceReview({
      ...review,
      decision: "requires_investigation"
    });

  assert.equal(
    result.reviewStatus,
    "requires_investigation"
  );
});

test("Research limitations required", () => {

  assert.throws(() =>
    buildEvidenceReview({
      ...review,
      limitations: ""
    })
  );
});

test("Shared retrieval remains disabled", () => {

  const result =
    buildEvidenceReview(review);

  assert.equal(
    result.sharedRetrievalAllowed,
    false
  );
});

test("Evidence review cannot promote knowledge", () => {

  const result =
    buildEvidenceReview({
      ...review,
      verified: true,
      classification: "established_fact"
    });

  assert.equal(
    result.verified,
    undefined
  );

  assert.equal(
    result.classification,
    undefined
  );
});

console.log(
  "\nAll evidence review tests passed."
);
