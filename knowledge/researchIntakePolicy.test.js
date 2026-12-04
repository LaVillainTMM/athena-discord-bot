import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildResearchProposal,
  createResearchIntake,
  RESEARCH_PROPOSALS
} from "./researchIntakePolicy.js";

const input = { topic: "History of Chicago", origin: "discord_admin" };

test("intake forces review and removes caller supplied privileges", () => {
  const p = buildResearchProposal({
    ...input, verified: true, status: "approved",
    knowledgeScope: "general", sharedRetrievalAllowed: true,
    automaticExecution: true, cacheEligible: true,
    parentTitle: "private", requestedBy: "fake"
  });
  assert.equal(p.status, "pending_operator_review");
  assert.equal(p.knowledgeScope, "unclassified");
  for (const k of ["verified", "sharedRetrievalAllowed", "automaticExecution", "cacheEligible"]) {
    assert.equal(p[k], false);
  }
  assert.equal(p.parentTitle, undefined);
  assert.equal(p.requestedBy, undefined);
});

test("intake normalizes duplicates", () => {
  assert.equal(buildResearchProposal(input).proposalId,
    buildResearchProposal({ ...input, topic: " HISTORY  OF CHICAGO " }).proposalId);
});

test("intake keeps routing identities distinct", () => {
  const id = buildResearchProposal(input).proposalId;
  assert.notEqual(id, buildResearchProposal({ ...input, origin: "legacy_subject" }).proposalId);
  assert.notEqual(id, buildResearchProposal({ ...input, subjectType: "practical" }).proposalId);
});

test("intake rejects invalid topics", () => {
  for (const topic of [null, {}, "  ", "x".repeat(251), "abc\u0000def"]) {
    assert.throws(() => buildResearchProposal({ ...input, topic }));
  }
});

test("intake rejects invalid routing", () => {
  assert.throws(() => buildResearchProposal({ ...input, origin: "approved" }));
  assert.throws(() => buildResearchProposal({ ...input, subjectType: "unknown" }));
});

function mock({ exists = false, fail = false } = {}) {
  const calls = [];
  const firestore = {
    collection(name) {
      assert.equal(name, RESEARCH_PROPOSALS);
      return { doc(id) { assert.match(id, /^[a-f0-9]{64}$/); return id; } };
    },
    async runTransaction(fn, options) {
      assert.equal(options.maxAttempts, 1);
      calls.push("transaction");
      return fn({
        async get() {
          if (fail) throw new Error("database unavailable");
          return { exists };
        },
        create(ref, value) { calls.push({ ref, value }); }
      });
    }
  };
  return { calls, submit: createResearchIntake({ firestore, serverTimestamp: () => "server-time" }) };
}

test("intake persists only a pending proposal", async () => {
  const { calls, submit } = mock();
  const result = await submit(input);
  assert.equal(result.created, true);
  assert.equal(result.status, "pending_operator_review");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].value.proposalId, result.proposalId);
  assert.equal(calls[1].value.createdAt, "server-time");
  assert.equal(calls[1].value.automaticExecution, false);
});

test("intake never overwrites existing proposals", async () => {
  const { calls, submit } = mock({ exists: true });
  assert.equal((await submit(input)).created, false);
  assert.deepEqual(calls, ["transaction"]);
});

test("intake propagates database failure without a retry", async () => {
  const { calls, submit } = mock({ fail: true });
  await assert.rejects(submit(input), /database unavailable/);
  assert.deepEqual(calls, ["transaction"]);
});
