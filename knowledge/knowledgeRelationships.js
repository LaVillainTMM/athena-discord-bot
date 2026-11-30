
import { createHash } from "node:crypto";

export const RELATIONSHIP_TYPES = Object.freeze([
  "is_a",
  "part_of",
  "has_property",
  "causes",
  "correlates_with",
  "supports",
  "contradicts",
  "depends_on",
  "derived_from",
  "used_in",
  "related_to",
  "supersedes"
]);

const SYMMETRIC_RELATIONSHIPS = new Set([
  "correlates_with",
  "contradicts",
  "related_to"
]);

export function normalizeRelationshipType(type) {
  const normalized = String(type || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  if (!RELATIONSHIP_TYPES.includes(normalized)) {
    throw new Error(
      `Unsupported relationship type: ${normalized}`
    );
  }

  return normalized;
}

export function validateKnowledgeId(id) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{64}$/.test(id)
  ) {
    throw new Error("Invalid knowledge ID");
  }

  return id;
}

export function createRelationship({
  sourceId,
  targetId,
  type,
  description,
  context = ""
}) {

  let source = validateKnowledgeId(sourceId);
  let target = validateKnowledgeId(targetId);

  if (source === target) {
    throw new Error(
      "Self-referencing relationships are not allowed"
    );
  }

  const relationshipType =
    normalizeRelationshipType(type);

  if (
    typeof description !== "string" ||
    !description.trim() ||
    description.length > 4000
  ) {
    throw new Error(
      "A valid relationship description is required"
    );
  }

  if (
    typeof context !== "string" ||
    context.length > 2000
  ) {
    throw new Error("Invalid relationship context");
  }

  if (
    SYMMETRIC_RELATIONSHIPS.has(relationshipType) &&
    source > target
  ) {
    [source, target] = [target, source];
  }

  const statement = description.trim();
  const scope = context.trim();

  const relationshipId = createHash("sha256")
    .update(JSON.stringify([
      source,
      relationshipType,
      target,
      statement,
      scope
    ]))
    .digest("hex");

  return {
    relationshipId,
    sourceId: source,
    targetId: target,
    endpointIds: [source, target],
    type: relationshipType,
    description: statement,
    context: scope,

    symmetric: SYMMETRIC_RELATIONSHIPS.has(
      relationshipType
    ),

    verified: false,
    verificationStatus: "pending",
    revision: 1,
    schemaVersion: 1
  };
}
