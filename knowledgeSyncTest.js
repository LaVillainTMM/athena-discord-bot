
import assert from "node:assert/strict";

import {
  isCacheEligible,
  buildCacheRecord,
  validateCacheRecord,
  CACHE_TTL_MS
} from "./knowledge/knowledgeSyncPolicy.js";

const knowledgeId = "a".repeat(64);

const record = {
  title: "Synthetic test record",
  content: "Synthetic test content",
  subject: "Mathematics",
  category: "Testing",

  domains: ["Formal Sciences"],
  subjects: ["Mathematics"],
  concepts: ["Testing"],

  verified: true,
  verificationStatus: "verified",
  classification: "established_fact",
    knowledgeScope: "general",

  sharedRetrievalAllowed: true,

  sharingReviewStatus: "approved",

  approvalAuditId: "a".repeat(20),

  sharingAuditId: "b".repeat(20),

  evidenceRevision: 3,

  sharedKnowledgeRevision: 1,

  sharedEvidenceRevision: 3,

  cacheEligible: true,
  evidenceIds: ["synthetic-evidence"],

  revision: 1
};

assert.equal(isCacheEligible(record), true);

console.log("[PASS] Eligible record");

assert.equal(
  isCacheEligible({
    ...record,
    verified: false
  }),
  false
);

console.log("[PASS] Unverified record rejected");

assert.equal(
  isCacheEligible({
    ...record,
    evidenceIds: []
  }),
  false
);

console.log("[PASS] Missing evidence rejected");

assert.equal(
  isCacheEligible({
    ...record,
    classification: "opinion"
  }),
  false
);

console.log("[PASS] Opinion rejected");

const now = Date.now();

const cached = buildCacheRecord(
  knowledgeId,
  record,
  now
);

assert.equal(
  validateCacheRecord(cached, now),
  true
);

console.log("[PASS] Cache integrity");

assert.equal(
  validateCacheRecord({
    ...cached,
    content: "Modified content"
  }, now),
  false
);

console.log("[PASS] Modified content rejected");

assert.equal(
  validateCacheRecord(
    cached,
    now + CACHE_TTL_MS + 1
  ),
  false
);

console.log("[PASS] Expired cache rejected");

assert.equal(
  validateCacheRecord({
    ...cached,
    revision: 2
  }, now),
  false
);

console.log("[PASS] Modified revision rejected");

console.log(
  "All knowledge synchronization tests passed."
);
