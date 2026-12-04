import assert from "node:assert/strict";
import { test } from "node:test";
import { buildResearchProposal } from "./researchIntakePolicy.js";
import { buildAcquisitionTask } from "./knowledgeAcquisitionPolicy.js";
import { createApprovedDiscovery } from "./approvedDiscoveryPolicy.js";

function fixture(options = {}) {

  const p = buildResearchProposal({
    topic: "History of Chicago",
    origin: "discord_admin"
  });

  const uid = "reviewer";
  const aid = "A".repeat(20);

  const t = {
    ...buildAcquisitionTask({
      topic: p.topic,
      subject: "Unclassified",
      objective: `Find attributable public sources for proposal ${p.proposalId}.`,
      requestedBy: uid,
      knowledgeScope: "general"
    }),
    proposalId: p.proposalId,
    proposalApprovalAuditId: aid,
    cacheEligible: false,
    ...options.task
  };

  const key = `athena_acquisition_queue/${t.taskId}`;

  const records = new Map([
    [key, t],

    [`athena_research_proposals/${p.proposalId}`, {
      ...p,
      status: "approved_for_acquisition",
      taskId: t.taskId,
      approvedBy: uid,
      approvalAuditId: aid,
      ...options.proposal
    }],

    [`athena_knowledge_review_audit/${aid}`, {
      action: "approve_research_proposal",
      proposalId: p.proposalId,
      taskId: t.taskId,
      reviewerUID: uid,
      topic: p.topic,
      generalResearchApproved: true,
      externalQueryApproved: true,
      schemaVersion: 1,
      reviewNotes: "Only public historical documents.",
      ...options.audit
    }]
  ]);

  let queries = 0;

  const firestore = {

    collection: n => ({
      doc: id => `${n}/${id}`
    }),

    async runTransaction(fn, config) {

      assert.equal(config.maxAttempts, 1);

      const writes = [];

      const result = await fn({

        async get(ref) {

          assert.equal(writes.length, 0);

          return {
            exists: records.has(ref),
            data: () => records.get(ref)
          };
        },

        update(ref, value) {
          writes.push([
            ref,
            { ...records.get(ref), ...value }
          ]);
        },

        create(ref, value) {
          assert.ok(!records.has(ref));
          writes.push([ref, value]);
        }
      });

      for (const [ref, value] of writes) {
        records.set(ref, value);
      }

      return result;
    }
  };

  const run = createApprovedDiscovery({

    firestore,

    enabled: () => !options.disabled,

    timestamp: () => "time",

    authorize: async (token, action) => {

      if (token !== "valid") {
        throw new Error("Denied");
      }

      return { uid, action };
    },

    discover: async task => {

      queries++;

      assert.equal(task.status, "pending");
      assert.equal(records.get(key).status, "discovery_running");

      if (options.fail) {
        throw new Error("provider unavailable");
      }

      if (options.change) {
        records.get(key).topic = "Changed";
      }

      return options.empty
        ? { status: "no_sources", sources: [] }
        : {
          status: "discovered",
          sources: [{
            provider: "crossref",
            title: "Example",
            doi: "10.1234/example",
            verified: true
          }]
        };
    }
  });

  return {
    run: token => run(t.taskId, token),
    state: () => records.get(key),
    queries: () => queries,
    records
  };
}

test("approved discovery claims before query and stores unverified metadata", async () => {

  const m = fixture();
  const r = await m.run("valid");

  assert.equal(r.status, "awaiting_source_inspection");
  assert.equal(r.sourceCount, 1);

  const s = [...m.records].find(
    ([k]) => k.startsWith("athena_research_sources/")
  )[1];

  assert.equal(s.verified, false);
  assert.equal(s.sharedRetrievalAllowed, false);
  assert.equal(m.queries(), 1);
});

test("disabled or unauthorized never queries", async () => {

  for (const [m, token] of [
    [fixture({ disabled: true }), "valid"],
    [fixture(), "bad"]
  ]) {
    await assert.rejects(m.run(token));
    assert.equal(m.queries(), 0);
  }
});

test("wrong task owner rejected", async () => {

  const m = fixture({
    task: { requestedBy: "other" }
  });

  await assert.rejects(m.run("valid"));
  assert.equal(m.queries(), 0);
});

test("missing or altered approval rejected", async () => {

  for (const options of [
    { audit: { externalQueryApproved: false } },
    { proposal: { status: "revoked" } },
    { task: { maxSources: 100 } }
  ]) {

    const m = fixture(options);

    await assert.rejects(m.run("valid"));
    assert.equal(m.queries(), 0);
  }
});

test("completed discovery cannot execute again", async () => {

  const m = fixture();

  await m.run("valid");
  await assert.rejects(m.run("valid"));

  assert.equal(m.queries(), 1);
});

test("provider failure held without retry", async () => {

  const m = fixture({ fail: true });

  assert.equal(
    (await m.run("valid")).status,
    "discovery_held"
  );

  await assert.rejects(m.run("valid"));

  assert.equal(m.queries(), 1);
});

test("no sources is recorded without retry", async () => {

  const m = fixture({ empty: true });

  assert.equal(
    (await m.run("valid")).status,
    "discovery_no_sources"
  );

  assert.equal(m.state().sourceCount, 0);
});

test("changed task blocks publication after query", async () => {

  const m = fixture({ change: true });

  await assert.rejects(m.run("valid"));

  assert.equal(m.state().status, "discovery_running");

  assert.equal(
    [...m.records.keys()].filter(
      k => k.startsWith("athena_research_sources/")
    ).length,
    0
  );
});
