import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildCacheRecord,
  CACHE_TTL_MS
} from "./knowledgeSyncPolicy.js";

import {
  evaluateCacheReplacement,
  classifySynchronizationState
} from "./knowledgeRevisionPolicy.js";

const ID = "a".repeat(64);

const NOW = 1000000;

function record(changes = {}, time = NOW) {

  const source = {

    knowledgeId: ID,

    title: "Synthetic knowledge",

    content: "Example content",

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

const cases = [

  ["missing cache",
    null, current, true],

  ["older knowledge",
    current,
    record({ revision: 4 }), false],

  ["older evidence",
    current,
    record({ evidenceRevision: 7 }), false],

  ["mixed revision regression",
    current,
    record({
      revision: 6,
      evidenceRevision: 7
    }), false],

  ["newer knowledge",
    current,
    record({ revision: 6 }), true],

  ["newer evidence",
    current,
    record({ evidenceRevision: 9 }), true],

  ["newer knowledge and evidence",
    current,
    record({
      revision: 6,
      evidenceRevision: 9
    }), true],

  ["content conflict",
    current,
    record({ content: "Different" }), false],

  ["matching cache",
    current, current, true],

  ["outdated refresh",
    current,
    record({}, NOW - 1000), false],

  ["identity conflict",
    current,
    record({
      knowledgeId: "e".repeat(64)
    }), false],

  ["corrupted incoming hash",
    current,
    {
      ...current,
      integrityHash: "invalid"
    }, false],

  ["corrupted existing hash",
    {
      ...current,
      integrityHash: "invalid"
    },
    current, false],

  ["expired existing cache",
    record({}, NOW - CACHE_TTL_MS - 1),
    current, true],

  ["expired incoming cache",
    null,
    record({}, NOW - CACHE_TTL_MS - 1),
    false],

  ["future incoming timestamp",
    null,
    record({}, NOW + 1000),
    false]
];

for (
  const [name, cached, incoming, expected]
  of cases
) {

  test(name, () => {

    assert.equal(

      evaluateCacheReplacement(
        cached,
        incoming,
        NOW
      ).allowed,

      expected
    );
  });
}

const reconciliationCases = [

  ["missing cache",
    current, null, true,
    "synchronization_required"],

  ["revoked sharing",
    current, current, false,
    "invalidation_required"],

  ["missing authoritative record",
    null, current, false,
    "invalidation_required"],

  ["nothing distributed",
    null, null, false,
    "not_distributed"],

  ["current cache",
    current, current, true,
    "cache_current"],

  ["new evidence available",
    record({ evidenceRevision: 9 }),
    current, true,
    "revision_update_required"],

  ["expired cache",
    current,
    record({}, NOW - CACHE_TTL_MS - 1),
    true,
    "refresh_required"],

  ["conflicting cache",
    current,
    record({ content: "Conflict" }),
    true,
    "review_required"]
];

for (
  const [
    name,
    authoritative,
    cached,
    authorized,
    expected
  ] of reconciliationCases
) {

  test(`reconciliation: ${name}`, () => {

    assert.equal(

      classifySynchronizationState(
        authoritative,
        cached,
        authorized,
        NOW
      ),

      expected
    );
  });
}
