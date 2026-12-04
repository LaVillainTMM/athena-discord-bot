import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildCacheRecord,
  CACHE_TTL_MS
} from "./knowledgeSyncPolicy.js";

import {
  planReconciliation
} from "./knowledgeReconciliationPolicy.js";

const ID = "a".repeat(64);
const NOW = 1000000;

function record(changes = {}, time = NOW) {

  const source = {
    knowledgeId: ID,
    title: "Synthetic knowledge",
    content: "Synthetic content",
    subject: "Physics",
    category: "Science",
    classification: "strongly_supported",
    verified: true,
    verificationStatus: "verified",
    knowledgeScope: "general",
    sharedRetrievalAllowed: true,
    sharingReviewStatus: "approved",
    approvalAuditId: "a".repeat(20),
    sharingAuditId: "b".repeat(20),
    cacheEligible: true,
    evidenceIds: [
      "c".repeat(64),
      "d".repeat(64)
    ],
    revision: 5,
    evidenceRevision: 8,
    ...changes
  };

  source.sharedKnowledgeRevision =
    source.revision;

  source.sharedEvidenceRevision =
    source.evidenceRevision;

  return buildCacheRecord(
    source.knowledgeId,
    source,
    time
  );
}

const current = record();

function verify(
  authoritative,
  cached,
  authorized,
  expected
) {

  const plan = planReconciliation({
    knowledgeId: ID,
    authoritative,
    cached,
    authorized,
    now: NOW
  });

  assert.equal(plan.action, expected);
  assert.equal(plan.automaticRetry, false);
  assert.equal(plan.knowledgeId, ID);
}

test("missing cache", () => {
  verify(current, null, true, "synchronize");
});

test("older knowledge", () => {
  verify(
    current,
    record({ revision: 4 }),
    true,
    "synchronize"
  );
});

test("older evidence", () => {
  verify(
    current,
    record({ evidenceRevision: 7 }),
    true,
    "synchronize"
  );
});

test("expired cache", () => {
  verify(
    current,
    record({}, NOW - CACHE_TTL_MS - 1),
    true,
    "refresh"
  );
});

test("current cache", () => {
  verify(current, current, true, "preserve");
});

test("revoked authorization", () => {
  verify(current, current, false, "invalidate");
});

test("missing authoritative source", () => {
  verify(null, current, false, "invalidate");
});

test("nothing distributed", () => {
  verify(null, null, false, "preserve");
});

test("conflicting content", () => {
  verify(
    current,
    record({ content: "Different" }),
    true,
    "hold"
  );
});

test("corrupted cache", () => {
  verify(
    current,
    {
      ...current,
      integrityHash: "invalid"
    },
    true,
    "hold"
  );
});

test("newer cached evidence", () => {
  verify(
    current,
    record({ evidenceRevision: 9 }),
    true,
    "hold"
  );
});

test("identity conflict", () => {
  verify(
    current,
    record({ knowledgeId: "e".repeat(64) }),
    true,
    "hold"
  );
});

test("invalid identity rejected", () => {
  assert.throws(
    () => planReconciliation({
      knowledgeId: "invalid"
    }),
    /Invalid reconciliation knowledge ID/
  );
});

test("execution plan is immutable", () => {
  const plan = planReconciliation({
    knowledgeId: ID,
    authoritative: current,
    authorized: true,
    now: NOW
  });

  assert.equal(Object.isFrozen(plan), true);
});