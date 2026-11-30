import assert from "node:assert/strict";

import {
  buildSourceSnapshot
} from "./knowledge/evidenceInspectionPolicy.js";

import {
  buildExtractionPrompt,
  parseExtractionResponse,
  validateExtractedClaims
} from "./knowledge/claimExtractionPolicy.js";

const snapshot = buildSourceSnapshot({
  sourceId: "a".repeat(64),

  content:
    "Copper conducts electricity. " +
    "The experiment measured conductivity " +
    "at room temperature.",

  contentType: "authorized_excerpt",

  contentURL:
    "https://example.org/synthetic",

  rightsBasis:
    "Synthetic test content",

  submittedBy:
    "synthetic-operator"
});

const claim = {
  claim:
    "Copper is an electrical conductor.",

  excerpt:
    "Copper conducts electricity.",

  proposedRelation: "supports"
};

function test(name, callback) {
  callback();
  console.log(`PASS: ${name}`);
}

test("Valid extraction JSON accepted", () => {

  const claims =
    parseExtractionResponse(
      JSON.stringify({
        claims: [claim]
      })
    );

  assert.equal(claims.length, 1);
});

test("Invalid JSON rejected", () => {

  assert.throws(() =>
    parseExtractionResponse(
      "Not valid JSON"
    )
  );
});

test("Missing claim array rejected", () => {

  assert.throws(() =>
    parseExtractionResponse("{}")
  );
});

test("Empty claim array accepted", () => {

  assert.deepEqual(
    parseExtractionResponse(
      '{"claims":[]}'
    ),
    []
  );
});

test("Excessive claim count rejected", () => {

  assert.throws(() =>
    parseExtractionResponse(
      JSON.stringify({
        claims: Array(11).fill(claim)
      })
    )
  );
});

test("Oversized model response rejected", () => {

  assert.throws(() =>
    parseExtractionResponse(
      "x".repeat(40001)
    )
  );
});

test("Source content preserved in prompt", () => {

  const prompt =
    JSON.parse(
      buildExtractionPrompt(snapshot)
    );

  assert.equal(
    prompt.sourceContent,
    snapshot.content
  );
});

test("Modified source rejected", () => {

  assert.throws(() =>
    buildExtractionPrompt({
      ...snapshot,
      content: "Modified source"
    })
  );
});

test("Oversized source requires segmentation", () => {

  const largeSnapshot =
    buildSourceSnapshot({
      ...snapshot,
      content: "x".repeat(20001)
    });

  assert.throws(() =>
    buildExtractionPrompt(largeSnapshot)
  );
});

test("Valid grounded candidate accepted", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [claim]
    );

  assert.equal(result.acceptedCount, 1);
  assert.equal(result.rejectedCount, 0);
});

test("Fabricated quotation rejected", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [{
        ...claim,
        excerpt:
          "Copper produces unlimited energy."
      }]
    );

  assert.equal(result.acceptedCount, 0);
  assert.equal(result.rejectedCount, 1);
});

test("Duplicate claims removed", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [claim, claim]
    );

  assert.equal(result.acceptedCount, 1);
  assert.equal(result.duplicateCount, 1);
});

test("Model cannot approve its own claim", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [{
        ...claim,
        verified: true,
        classification: "established_fact",
        authenticityConfirmed: true
      }]
    );

  const candidate =
    result.candidates[0];

  assert.equal(candidate.verified, false);

  assert.equal(
    candidate.classification,
    "unverified"
  );

  assert.equal(
    candidate.authenticityConfirmed,
    false
  );
});

test("Invalid relation rejected", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [{
        ...claim,
        proposedRelation: "absolute_truth"
      }]
    );

  assert.equal(result.rejectedCount, 1);
});

test("Mixed claim batch filtered", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [
        claim,
        null,
        {
          ...claim,
          excerpt: "Fabricated passage"
        }
      ]
    );

  assert.equal(result.acceptedCount, 1);
  assert.equal(result.rejectedCount, 2);
});

test("Research conditions preserved", () => {

  const result =
    validateExtractedClaims(
      snapshot,
      [{
        claim:
          "Conductivity was measured " +
          "at room temperature.",

        excerpt:
          "The experiment measured conductivity " +
          "at room temperature.",

        proposedRelation: "supports"
      }]
    );

  assert.equal(result.acceptedCount, 1);

  assert.match(
    result.candidates[0].claim,
    /room temperature/
  );
});

console.log(
  "\nAll claim extraction tests passed."
);
