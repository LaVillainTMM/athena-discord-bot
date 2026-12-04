import assert from "node:assert/strict";
import { test } from "node:test";
import { createApprovedSourceInspection } from "./approvedSourceInspectionPolicy.js";
import { buildResearchProposal } from "./researchIntakePolicy.js";
import { buildAcquisitionTask } from "./knowledgeAcquisitionPolicy.js";
import { buildSourceCandidate } from "./sourceDiscoveryPolicy.js";
import { hashSourceContent } from "./evidenceInspectionPolicy.js";

function fixture() {

  const uid = "reviewer";
  const audit = "A".repeat(20);

  const p = buildResearchProposal({
    topic: "History of Chicago",
    origin: "discord_admin"
  });

  const t = buildAcquisitionTask({
    topic: p.topic,
    requestedBy: uid,
    knowledgeScope: "general",
    objective: `Find attributable public sources for proposal ${p.proposalId}.`
  });

  const s = buildSourceCandidate({
    provider: "crossref",
    title: "Example",
    doi: "10.1234/example"
  });

  const taskKey = `athena_acquisition_queue/${t.taskId}`;

  const records = new Map([

    [taskKey, {
      ...t,
      status: "awaiting_source_inspection",
      attempts: 1,
      automaticRetry: false,
      cacheEligible: false,
      proposalId: p.proposalId,
      proposalApprovalAuditId: audit,
      discoveredSourceIds: [s.sourceId],
      sourceCount: 1
    }],

    [`athena_research_proposals/${p.proposalId}`, {
      ...p,
      status: "approved_for_acquisition",
      approvedBy: uid,
      taskId: t.taskId,
      approvalAuditId: audit
    }],

    [`athena_knowledge_review_audit/${audit}`, {
      action: "approve_research_proposal",
      schemaVersion: 1,
      proposalId: p.proposalId,
      taskId: t.taskId,
      reviewerUID: uid,
      topic: p.topic,
      generalResearchApproved: true,
      externalQueryApproved: true,
      reviewNotes: "Public historical records only."
    }],

    [`athena_research_sources/${s.sourceId}`, s]
  ]);

  let disabled = false;
  let fail = false;
  let calls = 0;

  const firestore = {

    collection: c => ({
      doc: (key = "B".repeat(20)) => ({
        path: `${c}/${key}`,
        id: key
      })
    }),

    async runTransaction(fn, config) {

      calls++;
      assert.equal(config.maxAttempts, 1);

      if (fail) {
        throw new Error("database unavailable");
      }

      const writes = [];

      const result = await fn({

        async get(ref) {

          assert.equal(writes.length, 0);

          return {
            exists: records.has(ref.path),
            data: () => records.get(ref.path)
          };
        },

        create(ref, value) {
          assert.ok(!records.has(ref.path));
          writes.push([ref.path, value]);
        },

        update(ref, value) {
          writes.push([
            ref.path,
            { ...records.get(ref.path), ...value }
          ]);
        }
      });

      for (const [k, v] of writes) {
        records.set(k, v);
      }

      return result;
    }
  };

  const api = createApprovedSourceInspection({

    firestore,

    enabled: () => !disabled,

    timestamp: () => "time",

    authorize: async (token, action) => {

      if (token !== "valid") {
        throw new Error("Denied");
      }

      return { uid, action };
    }
  });

  const input = {
    taskId: t.taskId,
    sourceId: s.sourceId,
    content: "An example source excerpt.",
    contentType: "authorized_excerpt",
    contentURL: s.url,
    rightsBasis: "Public domain"
  };

  const review = {
    expectedContentHash: hashSourceContent(input.content),
    expectedRightsBasis: input.rightsBasis,
    authenticityConfirmed: true,
    privacyApproved: true,
    rightsApproved: true,
    externalAIProcessingApproved: true,
    reviewNotes: "Checked public source and processing rights."
  };

  return {
    api, input, review, records, taskKey,
    auditKey: `athena_knowledge_review_audit/${audit}`,
    disable: () => { disabled = true; },
    fail: () => { fail = true; },
    calls: () => calls,
    register: patch => api.registerSourceSnapshot(
      { ...input, ...patch }, "valid"
    )
  };
}

test("inspection registers unapproved snapshot and ignores injected privileges", async () => {

  const m = fixture();

  const r = await m.register({
    submittedBy: "fake",
    verified: true,
    aiProcessingAllowed: true
  });

  const s = m.records.get(
    `athena_source_snapshots/${r.snapshotId}`
  );

  assert.equal(r.status, "pending_inspection");
  assert.equal(s.submittedBy, "reviewer");
  assert.equal(s.verified, false);
  assert.equal(s.aiProcessingAllowed, false);
  assert.equal(s.sharedRetrievalAllowed, false);
});

test("disabled and unauthorized inspection do not reach database", async () => {

  const m = fixture();

  await assert.rejects(
    m.api.registerSourceSnapshot(m.input, "bad")
  );

  m.disable();

  await assert.rejects(m.register());

  assert.equal(m.calls(), 0);
});

test("inspection refuses wrong owner, unlisted source, and revoked approval", async () => {

  for (const change of [

    m => {
      m.records.get(m.taskKey).requestedBy = "other";
    },

    m => {
      m.records.get(m.taskKey).discoveredSourceIds = [];
    },

    m => {
      m.records.get(m.auditKey).externalQueryApproved = false;
    }

  ]) {

    const m = fixture();

    change(m);

    await assert.rejects(m.register());

    assert.equal(m.records.size, 4);
  }
});

test("snapshot registration is idempotent but never adopts another task or rights basis", async () => {

  const m = fixture();
  const r = await m.register();

  assert.equal(
    (await m.register()).status,
    "existing"
  );

  await assert.rejects(
    m.register({ rightsBasis: "Different rights" }),
    /conflict/
  );

  m.records.get(
    `athena_source_snapshots/${r.snapshotId}`
  ).acquisitionTaskId = "a".repeat(64);

  await assert.rejects(m.register(), /conflict/);
});

test("source approval links exact snapshot and audit without factual promotion", async () => {

  const m = fixture();
  const r = await m.register();

  const a = await m.api.approveSourceProcessing(
    r.snapshotId, m.review, "valid"
  );

  const s = m.records.get(
    `athena_source_snapshots/${r.snapshotId}`
  );

  const audit = m.records.get(
    `athena_knowledge_review_audit/${a.auditId}`
  );

  assert.equal(s.processingApprovalAuditId, a.auditId);
  assert.equal(audit.contentHash, s.contentHash);
  assert.equal(audit.taskId, m.input.taskId);
  assert.equal(audit.rightsBasis, s.rightsBasis);
  assert.equal(s.aiProcessingAllowed, true);
  assert.equal(s.verified, false);
  assert.equal(s.sharedRetrievalAllowed, false);
  assert.equal(s.inspectionStatus, "pending");

  await assert.rejects(
    m.api.approveSourceProcessing(
      r.snapshotId, m.review, "valid"
    )
  );
});

test("source approval requires matching content, rights and explicit AI consent", async () => {

  const m = fixture();
  const r = await m.register();

  for (const patch of [
    { expectedContentHash: "f".repeat(64) },
    { expectedRightsBasis: "Other" },
    { externalAIProcessingApproved: false }
  ]) {

    await assert.rejects(
      m.api.approveSourceProcessing(
        r.snapshotId,
        { ...m.review, ...patch },
        "valid"
      )
    );
  }

  assert.equal(m.records.size, 5);
});

test("source approval rechecks task and snapshot integrity", async () => {

  const m = fixture();
  const r = await m.register();

  m.records.get(m.auditKey).generalResearchApproved = false;

  await assert.rejects(
    m.api.approveSourceProcessing(
      r.snapshotId, m.review, "valid"
    )
  );

  m.records.get(m.auditKey).generalResearchApproved = true;

  m.records.get(
    `athena_source_snapshots/${r.snapshotId}`
  ).content = "Changed";

  await assert.rejects(
    m.api.approveSourceProcessing(
      r.snapshotId, m.review, "valid"
    )
  );

  assert.equal(m.records.size, 5);
});

test("inspection database errors propagate without retry", async () => {

  const m = fixture();

  m.fail();

  await assert.rejects(
    m.register(), /database unavailable/
  );

  assert.equal(m.calls(), 1);
  assert.equal(m.records.size, 4);
});
