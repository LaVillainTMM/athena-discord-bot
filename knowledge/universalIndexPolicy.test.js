
import assert from "node:assert/strict";

import {
  getUniversalCategories,
  getUniversalSubcategories
} from "./universalTaxonomy.js";

import {
  buildUniversalIndexEntry
} from "./universalIndexPolicy.js";

const knowledgeId = "a".repeat(64);

const record = {
  knowledgeId,

  title: "Electromagnetism",

  subject: "Physics",

  subjects: ["Physics", "Engineering"],

  concepts: [
    "Electricity",
    "Magnetism"
  ],

  verified: true,

  verificationStatus: "verified",

  knowledgeScope: "general",

  sharedRetrievalAllowed: true,

  sharingReviewStatus: "approved",

  approvalAuditId: "A".repeat(20),

  sharingAuditId: "B".repeat(20),

  classification: "scientific_theory",

  revision: 1,

  evidenceRevision: 1,

  sharedKnowledgeRevision: 1,

  sharedEvidenceRevision: 1
};

assert.equal(
  getUniversalCategories().length,
  11
);

console.log("PASS: Universal categories");

assert.ok(
  getUniversalSubcategories("people")
    .some(item => item.id === "scientists")
);

console.log("PASS: People subcategories");

const entry = buildUniversalIndexEntry(
  knowledgeId,
  record
);

assert.ok(
  entry.categoryPaths.includes(
    "subjects/natural_sciences/physics"
  )
);

assert.ok(
  entry.categoryPaths.includes(
    "subjects/applied_sciences/engineering"
  )
);

console.log("PASS: Multiple category paths");

assert.ok(
  entry.searchTerms.includes("electricity")
);

console.log("PASS: Searchable concepts");

assert.equal(
  buildUniversalIndexEntry(
    knowledgeId,
    {
      ...record,
      knowledgeScope: "private"
    }
  ),
  null
);

console.log("PASS: Private knowledge excluded");

assert.equal(
  buildUniversalIndexEntry(
    knowledgeId,
    {
      ...record,
      sharedRetrievalAllowed: false
    }
  ),
  null
);

console.log("PASS: Unauthorized knowledge excluded");

assert.equal(
  buildUniversalIndexEntry(
    knowledgeId,
    {
      ...record,
      revision: 2
    }
  ),
  null
);

console.log("PASS: Stale approval excluded");

const unclassified = buildUniversalIndexEntry(
  knowledgeId,
  {
    ...record,
    subject: "Unknown",
    subjects: []
  }
);

assert.ok(
  unclassified.categoryPaths.includes(
    "unclassified/pending"
  )
);

console.log("PASS: Unclassified knowledge retained");

console.log(
  "Universal Knowledge Index tests passed."
);
