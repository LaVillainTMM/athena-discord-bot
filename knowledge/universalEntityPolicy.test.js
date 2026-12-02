
import assert from "node:assert/strict";

import {
  createEntityId,
  buildEntityCandidate
} from "./universalEntityPolicy.js";

const person = {
  category: "people",
  subcategory: "scientists",
  name: "Nikola Tesla",
  identityKey: "example:tesla:1856",
  aliases: ["Tesla"],
  knowledgeIds: ["a".repeat(64)]
};

const entity =
  buildEntityCandidate(person);

assert.equal(
  entity.category,
  "people"
);

assert.equal(
  entity.subcategory,
  "scientists"
);

assert.ok(
  entity.categoryPaths.includes(
    "people/scientists"
  )
);

console.log("PASS: Entity classification");

assert.equal(
  createEntityId(person),

  createEntityId({
    ...person,
    name: "Tesla"
  })
);

console.log("PASS: Stable entity identity");

assert.notEqual(
  createEntityId(person),

  createEntityId({
    ...person,
    identityKey: "example:different-person"
  })
);

console.log("PASS: Distinct identities");

assert.equal(
  entity.reviewStatus,
  "pending"
);

assert.equal(
  entity.sharedRetrievalAllowed,
  false
);

console.log("PASS: Pending entity protection");

assert.throws(() =>
  buildEntityCandidate({
    ...person,
    subcategory: "invalid_category"
  })
);

console.log("PASS: Invalid category rejected");

assert.equal(
  entity.knowledgeIds.length,
  1
);

console.log("PASS: Knowledge references");

console.log(
  "ALL ENTITY POLICY TESTS PASSED"
);
