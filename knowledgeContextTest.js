
import assert from "node:assert/strict";

import {
  isUsableEvidence,
  buildEvidenceCitation,
  buildKnowledgeContextEntry,
  formatKnowledgeContext
} from "./knowledge/knowledgeContextPolicy.js";

const knowledgeId = "a".repeat(64);

const evidence = {
  evidenceId: "b".repeat(64),
  knowledgeId,
  title: "Synthetic research source",
  publisher: "Test publisher",
  url: "https://example.org/research",
  excerpt: "Synthetic supporting evidence.",
  sourceType: "primary_research",
  reviewStatus: "approved",
  authenticityConfirmed: true,
  sourceInspected: true,
  relation: "supports",
  reviewedBy: "synthetic-reviewer"
};

const record = {
  knowledgeId,
  title: "Synthetic knowledge",
  content: "Synthetic test content.",
  subject: "Physics",
  classification: "strongly_supported",
  revision: 1,
  relevanceScore: 10
};

function test(name, callback) {
  callback();
  console.log(`PASS: ${name}`);
}

test("Approved evidence accepted", () => {
  assert.equal(
    isUsableEvidence(
      evidence,
      knowledgeId
    ),
    true
  );
});

test("Pending evidence rejected", () => {
  assert.equal(
    isUsableEvidence({
      ...evidence,
      reviewStatus: "pending"
    }, knowledgeId),
    false
  );
});

test("Contradictory evidence rejected", () => {
  assert.equal(
    isUsableEvidence({
      ...evidence,
      relation: "contradicts"
    }, knowledgeId),
    false
  );
});

test("Uninspected source rejected", () => {
  assert.equal(
    isUsableEvidence({
      ...evidence,
      sourceInspected: false
    }, knowledgeId),
    false
  );
});

test("Wrong knowledge association rejected", () => {
  assert.equal(
    isUsableEvidence(
      evidence,
      "c".repeat(64)
    ),
    false
  );
});

test("Unsafe URL protocol rejected", () => {
  assert.equal(
    isUsableEvidence({
      ...evidence,
      url: "javascript:alert(1)"
    }, knowledgeId),
    false
  );
});

test("Credential-bearing URL rejected", () => {
  assert.equal(
    isUsableEvidence({
      ...evidence,
      url: "https://user:pass@example.org"
    }, knowledgeId),
    false
  );
});

test("Citation preserves source URL", () => {
  const citation =
    buildEvidenceCitation(evidence);

  assert.equal(
    citation.url,
    evidence.url
  );
});

test("Knowledge context includes citations", () => {
  const entry =
    buildKnowledgeContextEntry(
      record,
      [evidence]
    );

  assert.equal(
    entry.citations.length,
    1
  );
});

test("Knowledge without evidence rejected", () => {
  assert.equal(
    buildKnowledgeContextEntry(
      record,
      []
    ),
    null
  );
});

test("Context size limit respected", () => {
  const context =
    formatKnowledgeContext([
      {
        ...record,
        content: "x".repeat(20000)
      }
    ], 6000);

  assert.ok(context.length <= 6000);
  assert.deepEqual(
    JSON.parse(context),
    []
  );
});

test("Context preserves revision", () => {
  const entry =
    buildKnowledgeContextEntry(
      record,
      [evidence]
    );

  assert.equal(entry.revision, 1);
});

console.log(
  "\nAll knowledge context tests passed."
);
