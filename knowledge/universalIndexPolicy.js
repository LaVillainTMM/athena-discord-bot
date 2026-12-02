
import {
  isSharedKnowledgeAuthorized
} from "./knowledgeSharingPolicy.js";

import {
  getSubjectHierarchy
} from "./knowledgeTaxonomy.js";

import {
  normalizeIndexKey
} from "./universalTaxonomy.js";

export const INDEX_SCHEMA_VERSION = 1;

export function buildUniversalIndexEntry(
  knowledgeId,
  record
) {
  if (
    typeof knowledgeId !== "string" ||
    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {
    throw new Error("Invalid knowledge ID");
  }

  if (
    !isSharedKnowledgeAuthorized(record)
  ) {
    return null;
  }

  if (
    record.knowledgeId !== knowledgeId
  ) {
    return null;
  }

  const subjects = [
    record.subject,
    ...(Array.isArray(record.subjects)
      ? record.subjects
      : [])
  ].filter(value =>
    typeof value === "string" &&
    value.trim()
  );

  const categoryPaths = new Set();

  for (const subject of subjects) {
    const hierarchy =
      getSubjectHierarchy(subject);

    if (
      hierarchy.subject === "Unclassified"
    ) {
      continue;
    }

    for (const domain of hierarchy.domains) {
      const domainKey =
        normalizeIndexKey(domain);

      const subjectKey =
        normalizeIndexKey(hierarchy.subject);

      categoryPaths.add("subjects");

      categoryPaths.add(
        `subjects/${domainKey}`
      );

      categoryPaths.add(
        `subjects/${domainKey}/${subjectKey}`
      );
    }
  }

  if (categoryPaths.size === 0) {
    categoryPaths.add("unclassified");
    categoryPaths.add(
      "unclassified/pending"
    );
  }

  const searchTerms = [
    record.title,
    record.subject,
    ...subjects,
    ...(Array.isArray(record.concepts)
      ? record.concepts
      : [])
  ]
    .filter(value => typeof value === "string")
    .join(" ")
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(term => term.length >= 2);

  return {
    knowledgeId,

    title: String(
      record.title || "Untitled"
    ).slice(0, 500),

    categoryPaths: [...categoryPaths],

    searchTerms: [
      ...new Set(searchTerms)
    ].slice(0, 150),

    classification: record.classification,

    revision: record.revision,

    evidenceRevision: record.evidenceRevision,

    sharingAuditId: record.sharingAuditId,

    knowledgeScope: "general",

    schemaVersion: INDEX_SCHEMA_VERSION
  };
}
