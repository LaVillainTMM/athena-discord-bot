
import assert from "node:assert/strict";

import {
  tokenizeKnowledgeText,
  isSearchableKnowledge,
  buildKnowledgeSearchTerms,
  scoreKnowledgeRelevance,
  rankKnowledgeRecords
} from "./knowledge/knowledgeSearchPolicy.js";

const copper = {
  knowledgeId: "synthetic-copper",
  title: "Copper electrical conductivity",
  content:
    "Copper conducts electrical current.",
  subject: "Physics",
  category: "Electrical properties",
  domains: ["Natural Sciences"],
  subjects: ["Physics", "Engineering"],
  concepts: [
    "Copper",
    "Conductivity",
    "Electrical current"
  ],
  classification: "established_fact",
  verified: true,
  verificationStatus: "verified",
    knowledgeScope: "general",

  sharedRetrievalAllowed: true,

  sharingReviewStatus: "approved",

  approvalAuditId: "a".repeat(20),

  sharingAuditId: "b".repeat(20),

  evidenceRevision: 3,

  sharedKnowledgeRevision: 1,

  sharedEvidenceRevision: 3,
  evidenceIds: ["synthetic-evidence"],
  revision: 1
};

const astronomy = {
  ...copper,
  knowledgeId: "synthetic-astronomy",
  title: "Planetary motion",
  content:
    "Planets orbit stars.",
  subject: "Astronomy",
  category: "Orbital mechanics",
  subjects: ["Astronomy"],
  concepts: ["Planets", "Orbits"]
};

const unverified = {
  ...copper,
  verified: false,
  verificationStatus: "pending"
};

function test(name, callback) {
  callback();
  console.log(`PASS: ${name}`);
}

test("Search normalization", () => {
  assert.deepEqual(
    tokenizeKnowledgeText(
      "Athena, explain copper!"
    ),
    ["copper"]
  );
});

test("Verified knowledge accepted", () => {
  assert.equal(
    isSearchableKnowledge(copper),
    true
  );
});

test("Unverified knowledge rejected", () => {
  assert.equal(
    isSearchableKnowledge(unverified),
    false
  );
});

test("Missing evidence rejected", () => {
  assert.equal(
    isSearchableKnowledge({
      ...copper,
      evidenceIds: []
    }),
    false
  );
});

test("Search terms generated", () => {
  const terms =
    buildKnowledgeSearchTerms(copper);

  assert.ok(terms.includes("copper"));
  assert.ok(
    terms.includes("conductivity")
  );
});

test("Relevant knowledge scores higher", () => {
  assert.ok(
    scoreKnowledgeRelevance(
      "copper conductivity",
      copper
    ) >
    scoreKnowledgeRelevance(
      "copper conductivity",
      astronomy
    )
  );
});

test("Unrelated knowledge scores zero", () => {
  assert.equal(
    scoreKnowledgeRelevance(
      "copper conductivity",
      astronomy
    ),
    0
  );
});

test("Unverified knowledge excluded", () => {
  const records = rankKnowledgeRecords(
    "copper conductivity",
    [copper, astronomy, unverified]
  );

  assert.equal(records.length, 1);

  assert.equal(
    records[0].knowledgeId,
    copper.knowledgeId
  );
});

test("Disputed knowledge excluded", () => {
  assert.equal(
    isSearchableKnowledge({
      ...copper,
      classification: "disputed"
    }),
    false
  );
});

test("Empty search returns no results", () => {
  assert.deepEqual(
    rankKnowledgeRecords(
      "Athena",
      [copper]
    ),
    []
  );
});

console.log(
  "\nAll knowledge search tests passed."
);
