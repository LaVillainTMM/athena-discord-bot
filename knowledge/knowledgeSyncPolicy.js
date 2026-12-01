import { createHash } from "node:crypto";

import {
  isSharedKnowledgeAuthorized
} from "./knowledgeSharingPolicy.js";

export const CACHE_SCHEMA_VERSION = 2;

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

    isSharedKnowledgeAuthorized(record) &&

    record.cacheEligible === true &&

    APPROVED_CLASSIFICATIONS.has(
      record.classification
    ) &&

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

      record.knowledgeScope,

      record.sharedRetrievalAllowed,

      record.sharingReviewStatus,

      record.approvalAuditId,

      record.sharingAuditId,

      record.cacheEligible,

      record.evidenceIds,

      record.revision,

      record.evidenceRevision,

      record.sharedKnowledgeRevision,

      record.sharedEvidenceRevision,

      record.schemaVersion

    ]))
    .digest("hex");
}

export function buildCacheRecord(
  knowledgeId,
  record,
  now = Date.now()
) {

  if (
    typeof knowledgeId !== "string" ||

    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {

    throw new Error(
      "Invalid knowledge ID"
    );
  }

  if (!isCacheEligible(record)) {

    throw new Error(
      "Knowledge record is not cache eligible"
    );
  }

  if (
    record.knowledgeId &&
    record.knowledgeId !== knowledgeId
  ) {

    throw new Error(
      "Knowledge identity mismatch"
    );
  }

  const cacheRecord = {

    knowledgeId,

    title: record.title || "",

    content: record.content,

    subject:
      record.subject || "Unclassified",

    category:
      record.category || "General",

    domains: record.domains || [],

    subjects: record.subjects || [],

    concepts: record.concepts || [],

    classification: record.classification,

    verified: true,

    verificationStatus: "verified",

    knowledgeScope: "general",

    sharedRetrievalAllowed: true,

    sharingReviewStatus: "approved",

    approvalAuditId:
      record.approvalAuditId,

    sharingAuditId:
      record.sharingAuditId,

    cacheEligible: true,

    evidenceIds:
      record.evidenceIds,

    revision:
      record.revision,

    evidenceRevision:
      record.evidenceRevision,

    sharedKnowledgeRevision:
      record.sharedKnowledgeRevision,

    sharedEvidenceRevision:
      record.sharedEvidenceRevision,

    schemaVersion:
      CACHE_SCHEMA_VERSION,

    cachedAt: now,

    expiresAt:
      now + CACHE_TTL_MS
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

  if (!isCacheEligible(record)) {
    return false;
  }

  if (

    record.schemaVersion !==
      CACHE_SCHEMA_VERSION ||

    !Number.isFinite(record.cachedAt) ||

    !Number.isFinite(record.expiresAt) ||

    record.cachedAt > now ||

    record.expiresAt <= now ||

    record.expiresAt - record.cachedAt !==
      CACHE_TTL_MS
  ) {

    return false;
  }

  return (

    record.integrityHash ===

    createIntegrityHash(record)
  );
}
