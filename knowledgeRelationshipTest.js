import assert from "node:assert/strict";

import {
  createRelationship,
  normalizeRelationshipType
} from "./knowledge/knowledgeRelationships.js";

const sourceId = "a".repeat(64);
const targetId = "b".repeat(64);

const relationship = createRelationship({
  sourceId,
  targetId,
  type: "related_to",
  description: "Synthetic relationship test"
});

assert.equal(relationship.verified, false);

assert.equal(
  relationship.verificationStatus,
  "pending"
);

console.log("[PASS] Verification safeguards");

const duplicate = createRelationship({
  sourceId,
  targetId,
  type: "related_to",
  description: "Synthetic relationship test"
});

assert.equal(
  relationship.relationshipId,
  duplicate.relationshipId
);

console.log("[PASS] Duplicate detection");

const reversed = createRelationship({
  sourceId: targetId,
  targetId: sourceId,
  type: "related_to",
  description: "Synthetic relationship test"
});

assert.equal(
  relationship.relationshipId,
  reversed.relationshipId
);

console.log("[PASS] Symmetric relationships");

const directionalA = createRelationship({
  sourceId,
  targetId,
  type: "causes",
  description: "Synthetic directional test"
});

const directionalB = createRelationship({
  sourceId: targetId,
  targetId: sourceId,
  type: "causes",
  description: "Synthetic directional test"
});

assert.notEqual(
  directionalA.relationshipId,
  directionalB.relationshipId
);

console.log("[PASS] Directional relationships");

assert.throws(() => {
  createRelationship({
    sourceId,
    targetId: sourceId,
    type: "related_to",
    description: "Invalid self-reference"
  });
});

console.log("[PASS] Self-reference prevention");

assert.throws(() => {
  normalizeRelationshipType("invalid_type");
});

console.log("[PASS] Invalid relationship rejection");

assert.throws(() => {
  createRelationship({
    sourceId: "invalid",
    targetId,
    type: "related_to",
    description: "Invalid identifier"
  });
});

console.log("[PASS] Identifier validation");

const differentContext = createRelationship({
  sourceId,
  targetId,
  type: "related_to",
  description: "Synthetic relationship test",
  context: "Different experimental conditions"
});

assert.notEqual(
  relationship.relationshipId,
  differentContext.relationshipId
);

console.log("[PASS] Context preservation");

console.log(
  "All knowledge relationship tests passed."
);
