import { createHash } from "node:crypto";

export const CACHE_SCHEMA_VERSION = 1;

export const KNOWLEDGE_CACHE_PATH =
  "athena/knowledge/records";

export const CACHE_TTL_MS =
  5 * 60 * 1000;

const APPROVED_CLASSIFICATIONS = new Set([
  "established_fact",
  "directly_verified",
  "strongly_supported",
  "scientific_theory"
]);

export function isCacheEligible(record) {

  return Boolean(
    record &&
    record.verified === true &&
    record.verificationStatus === "verified" &&
    record.cacheEligible === true &&
    APPROVED_CLASSIFICATIONS.has(
      record.classification
    ) &&
    Number.isSafeInteger(record.revision) &&
    record.revision >= 1 &&
    typeof record.content === "string" &&
    record.content.trim().length > 0 &&
    Array.isArray(record.evidenceIds) &&
    record.evidenceIds.length > 0
  );
}

export function createIntegrityHash(record) {

  return createHash("sha256")
    .update(JSON.stringify([
      record.knowledgeId,
      record.title,
      record.content,
      record.subject,
      record.category,
            record.domains || [],
      record.subjects || [],
      record.concepts || [],
      record.classification,
      record.verified,
      record.verificationStatus,
      record.evidenceIds,
      record.revision,
      record.schemaVersion
    ]))
    .digest("hex");
}

export function buildCacheRecord(
  knowledgeId,
  record,
  now = Date.now()
) {

  if (!/^[a-f0-9]{64}$/.test(knowledgeId)) {
    throw new Error("Invalid knowledge ID");
  }

  if (!isCacheEligible(record)) {
    throw new Error(
      "Knowledge record is not cache eligible"
    );
  }

  const cacheRecord = {
    knowledgeId,

    title: record.title || "",
    content: record.content,

    subject: record.subject || "Unclassified",
    category: record.category || "General",

    domains: record.domains || [],
    subjects: record.subjects || [],
    concepts: record.concepts || [],

    classification: record.classification,

    verified: true,
    verificationStatus: "verified",

    evidenceIds: record.evidenceIds,

    revision: record.revision,
    schemaVersion: CACHE_SCHEMA_VERSION,

    cachedAt: now,
    expiresAt: now + CACHE_TTL_MS
  };

  return {
    ...cacheRecord,

    integrityHash:
      createIntegrityHash(cacheRecord)
  };
}

export function validateCacheRecord(
  record,
  now = Date.now()
) {

  if (!record) return false;

  if (
    record.verified !== true ||
    record.verificationStatus !== "verified" ||
    !APPROVED_CLASSIFICATIONS.has(
      record.classification
    ) ||
    record.schemaVersion !== CACHE_SCHEMA_VERSION ||
    !Number.isFinite(record.expiresAt) ||
    record.expiresAt <= now
  ) {
    return false;
  }

  return (
    record.integrityHash ===
    createIntegrityHash(record)
  );
}
