
import assert from "node:assert/strict";

import {
  hashSourceContent,
  buildSourceSnapshot,
  validateSourceSnapshot,
  buildClaimCandidate
} from "./knowledge/evidenceInspectionPolicy.js";

const input = {
  sourceId: "a".repeat(64),

  content:
    "Copper conducts electricity. " +
    "Copper is used in electrical wiring.",

  contentType: "authorized_excerpt",

  contentURL:
    "https://example.org/synthetic",

  rightsBasis:
    "Synthetic test content",

  submittedBy:
    "synthetic-operator"
};

const snapshot =
  buildSourceSnapshot(input);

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

test("Content hash deterministic", () => {
  assert.equal(
    hashSourceContent(input.content),
    hashSourceContent(input.content)
  );
});

test("Changed content changes hash", () => {
  assert.notEqual(
    hashSourceContent("Copper"),
    hashSourceContent("Iron")
  );
});

test("Valid snapshot accepted", () => {
  assert.equal(
    validateSourceSnapshot(snapshot),
    true
  );
});

test("Modified snapshot rejected", () => {
  assert.equal(
    validateSourceSnapshot({
      ...snapshot,
      content: "Modified source content"
    }),
    false
  );
});

test("Source begins unverified", () => {
  assert.equal(snapshot.verified, false);

  assert.equal(
    snapshot.authenticityConfirmed,
    false
  );
});

test("Missing rights basis rejected", () => {
  assert.throws(() =>
    buildSourceSnapshot({
      ...input,
      rightsBasis: ""
    })
  );
});

test("Unsafe content URL rejected", () => {
  assert.throws(() =>
    buildSourceSnapshot({
      ...input,
      contentURL: "http://example.org"
    })
  );
});

test("Oversized content rejected", () => {
  assert.throws(() =>
    buildSourceSnapshot({
      ...input,
      content: "x".repeat(60001)
    })
  );
});

test("Exact source excerpt accepted", () => {
  const candidate =
    buildClaimCandidate(
      snapshot,
      claim
    );

  assert.equal(
    candidate.excerptStart,
    0
  );

  assert.equal(
    candidate.excerptEnd,
    claim.excerpt.length
  );
});

test("Fabricated excerpt rejected", () => {
  assert.throws(() =>
    buildClaimCandidate(snapshot, {
      ...claim,
      excerpt:
        "Copper produces unlimited energy."
    })
  );
});

test("Claim remains unverified", () => {
  const candidate =
    buildClaimCandidate(snapshot, claim);

  assert.equal(
    candidate.verified,
    false
  );

  assert.equal(
    candidate.classification,
    "unverified"
  );
});

test("Proposed relation is not approved", () => {
  const candidate =
    buildClaimCandidate(snapshot, claim);

  assert.equal(
    candidate.proposedRelation,
    "supports"
  );

  assert.equal(
    candidate.relation,
    "inconclusive"
  );
});

test("Duplicate candidate ID deterministic", () => {
  assert.equal(
    buildClaimCandidate(snapshot, claim)
      .candidateId,

    buildClaimCandidate(snapshot, claim)
      .candidateId
  );
});

test("Shared retrieval disabled", () => {
  const candidate =
    buildClaimCandidate(snapshot, claim);

  assert.equal(
    candidate.sharedRetrievalAllowed,
    false
  );
});

test("Invalid evidence relation rejected", () => {
  assert.throws(() =>
    buildClaimCandidate(snapshot, {
      ...claim,
      proposedRelation: "proven_forever"
    })
  );
});

console.log(
  "\nAll evidence inspection tests passed."
);
