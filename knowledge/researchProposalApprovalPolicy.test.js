import assert from "node:assert/strict";
import { test } from "node:test";
import { buildResearchProposal } from "./researchIntakePolicy.js";
import {
  createProposalApproval,
  APPROVAL_ACTION
} from "./researchProposalApprovalPolicy.js";

const proposal = buildResearchProposal({
  topic: "History of Chicago",
  origin: "discord_admin"
});

const id = proposal.proposalId;

const review = {
  expectedTopic: proposal.topic,
  generalResearchApproved: true,
  externalQueryApproved: true,
  reviewNotes: "Public historical sources only."
};

function mock(options = {}) {

  const calls = [];
  const writes = [];

  const firestore = {
    collection(name) {
      return {
        doc(key = "audit-id") {
          return { name, id: key };
        }
      };
    },

    async runTransaction(fn, config) {
      assert.equal(config.maxAttempts, 1);
      calls.push("transaction");

      const staged = [];

      const result = await fn({

        async get(ref) {
          assert.equal(staged.length, 0);

          if (options.fail) {
            throw new Error("database unavailable");
          }

          if (ref.name === "athena_research_proposals") {
            return {
              exists: !options.missing,
              data: () => ({ ...proposal, ...options.patch })
            };
          }

          assert.equal(ref.name, "athena_acquisition_queue");

          return { exists: !!options.taskExists };
        },

        create(ref, value) {
          staged.push({ ref, value });
        },

        update(ref, value) {
          staged.push({ ref, value });
        }
      });

      writes.push(...staged);
      return result;
    }
  };

  const approve = createProposalApproval({
    firestore,

    serverTimestamp: () => "server-time",

    enabled: () => !options.disabled,

    authorize: async (token, action) => {
      calls.push("auth");

      assert.equal(token, "token");
      assert.equal(action, APPROVAL_ACTION);

      if (options.denied) {
        throw new Error("Access denied");
      }

      return { uid: "reviewer-uid", action };
    }
  });

  return { approve, writes, calls };
}

test("proposal approval creates linked audit and acquisition task atomically", async () => {
  const m = mock();
  const result = await m.approve(id, review, "token");

  assert.deepEqual(m.calls, ["auth", "transaction"]);
  assert.equal(m.writes.length, 3);

  const [audit, task, updated] = m.writes;

  assert.equal(audit.ref.name, "athena_knowledge_review_audit");
  assert.equal(audit.value.reviewerUID, "reviewer-uid");
  assert.equal(task.ref.name, "athena_acquisition_queue");
  assert.equal(task.value.requestedBy, "reviewer-uid");
  assert.equal(task.value.proposalApprovalAuditId, audit.ref.id);
  assert.equal(task.value.status, "pending");
  assert.equal(task.value.verified, false);
  assert.equal(task.value.sharedRetrievalAllowed, false);
  assert.equal(task.value.cacheEligible, false);
  assert.equal(updated.value.taskId, result.taskId);
  assert.equal(updated.value.status, "approved_for_acquisition");
  assert.equal(result.automaticExecution, false);
});

test("proposal approval disabled causes no authentication or writes", async () => {
  const m = mock({ disabled: true });

  await assert.rejects(
    m.approve(id, review, "token"), /disabled/
  );

  assert.deepEqual(m.calls, []);
});

test("proposal approval denies unauthorized reviewer before transaction", async () => {
  const m = mock({ denied: true });

  await assert.rejects(
    m.approve(id, review, "token"), /Access denied/
  );

  assert.deepEqual(m.calls, ["auth"]);
});

test("proposal approval requires both explicit consent flags and review notes", async () => {
  const m = mock();

  for (const patch of [
    { generalResearchApproved: false },
    { externalQueryApproved: false },
    { reviewNotes: "short" }
  ]) {
    await assert.rejects(
      m.approve(id, { ...review, ...patch }, "token")
    );
  }

  assert.deepEqual(m.calls, []);
});

test("proposal approval rejects invalid identity before transaction", async () => {
  const m = mock();

  await assert.rejects(
    m.approve("legacy", review, "token")
  );

  assert.deepEqual(m.calls, []);
});

test("proposal approval rejects missing document", async () => {
  const m = mock({ missing: true });

  await assert.rejects(
    m.approve(id, review, "token"), /missing/
  );

  assert.equal(m.writes.length, 0);
});

test("proposal approval rejects changed topic or identity", async () => {

  for (const patch of [
    { topic: "Changed topic" },
    { proposalId: "b".repeat(64) }
  ]) {
    const m = mock({ patch });

    await assert.rejects(
      m.approve(id, review, "token")
    );

    assert.equal(m.writes.length, 0);
  }
});

test("proposal approval rejects stale review and protected state changes", async () => {
  const m = mock();

  await assert.rejects(
    m.approve(id, {
      ...review,
      expectedTopic: "Other"
    }, "token")
  );

  for (const patch of [
    { status: "approved_for_acquisition" },
    { verified: true },
    { sharedRetrievalAllowed: true },
    { automaticExecution: true }
  ]) {

    const changed = mock({ patch });

    await assert.rejects(
      changed.approve(id, review, "token")
    );

    assert.equal(changed.writes.length, 0);
  }
});

test("proposal approval never overwrites an existing acquisition task", async () => {
  const m = mock({ taskExists: true });

  await assert.rejects(
    m.approve(id, review, "token"), /already exists/
  );

  assert.equal(m.writes.length, 0);
});

test("proposal approval propagates database error without retry", async () => {
  const m = mock({ fail: true });

  await assert.rejects(
    m.approve(id, review, "token"), /database unavailable/
  );

  assert.deepEqual(m.calls, ["auth", "transaction"]);
  assert.equal(m.writes.length, 0);
});
