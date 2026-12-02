
import { createHash } from "node:crypto";

import {
  UNIVERSAL_TAXONOMY,
  getUniversalSubcategories
} from "./universalTaxonomy.js";

const ENTITY_CATEGORIES = new Set([
  "people",
  "locations",
  "buildings",
  "organizations",
  "events",
  "nature",
  "technology",
  "documents",
  "concepts"
]);

function normalizeIdentity(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function createEntityId({
  category,
  name,
  identityKey
}) {
  if (
    !ENTITY_CATEGORIES.has(category)
  ) {
    throw new Error(
      "Invalid entity category"
    );
  }

  const normalizedName =
    normalizeIdentity(name);

  const normalizedIdentity =
    normalizeIdentity(identityKey);

  if (
    !normalizedName ||
    !normalizedIdentity
  ) {
    throw new Error(
      "Entity name and identity key required"
    );
  }

  return createHash("sha256")
    .update(JSON.stringify([
      category,
      normalizedIdentity
    ]))
    .digest("hex");
}

export function buildEntityCandidate({
  category,
  subcategory,
  name,
  identityKey,
  aliases = [],
  knowledgeIds = []
}) {

  if (
    !ENTITY_CATEGORIES.has(category) ||
    !Object.hasOwn(
      UNIVERSAL_TAXONOMY,
      category
    )
  ) {
    throw new Error(
      "Unsupported entity category"
    );
  }

  const validSubcategory =
    getUniversalSubcategories(category)
      .some(item =>
        item.id === subcategory
      );

  if (!validSubcategory) {
    throw new Error(
      "Invalid entity subcategory"
    );
  }

  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 300
  ) {
    throw new Error(
      "Invalid entity name"
    );
  }

  const entityId = createEntityId({
    category,
    name,
    identityKey
  });

  const safeAliases = [
    ...new Set(
      aliases
        .filter(value =>
          typeof value === "string"
        )
        .map(value =>
          value.trim().slice(0, 300)
        )
        .filter(Boolean)
    )
  ].slice(0, 30);

  const safeKnowledgeIds = [
    ...new Set(
      knowledgeIds.filter(id =>
        typeof id === "string" &&
        /^[a-f0-9]{64}$/.test(id)
      )
    )
  ].slice(0, 100);

  return {
    entityId,

    name: name.trim(),

    identityKey:
      normalizeIdentity(identityKey),

    category,
    subcategory,

    categoryPaths: [
      category,
      `${category}/${subcategory}`
    ],

    aliases: safeAliases,

    knowledgeIds: safeKnowledgeIds,

    reviewStatus: "pending",

    sharedRetrievalAllowed: false,

    revision: 1,

    schemaVersion: 1
  };
}
