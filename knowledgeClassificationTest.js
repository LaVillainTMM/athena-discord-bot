import assert from "node:assert/strict";

import {
  classifyNewClaim
} from "./knowledge/knowledgeClassifier.js";

const result = classifyNewClaim({
  subject: "Chemistry",
  category: "Polymer chemistry",
  relatedSubjects: [
    "Engineering",
    "Materials Science"
  ],
  concepts: [
    "Polyvinyl chloride",
    "Polymers",
    "Thermoplastics"
  ]
});

assert.equal(result.subject, "Chemistry");

assert.ok(
  result.domains.includes("Natural Sciences")
);

assert.ok(
  result.subjects.includes("Engineering")
);

assert.ok(
  result.subjects.includes("Materials Science")
);

assert.equal(result.concepts.length, 3);
assert.equal(result.verified, false);

assert.equal(
  result.verificationStatus,
  "pending"
);

console.log("[PASS] Subject classification");
console.log("[PASS] Domain classification");
console.log("[PASS] Cross-subject classification");
console.log("[PASS] Concept classification");
console.log("[PASS] Verification safeguards");

console.log(JSON.stringify(result, null, 2));
