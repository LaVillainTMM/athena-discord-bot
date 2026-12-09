import { createHash } from "node:crypto";
import {
  createApprovedClaimRegistration,
  candidateReviewHash
} from "./approvedClaimRegistrationPolicy.js";
import { createApprovedClaimExtraction } from "./approvedClaimExtractionPolicy.js";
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
  let auditSequence = 0;

  const firestore = {

    collection: c => ({
      doc: (key = String(++auditSequence).padStart(20, "B")) => ({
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
    api, input, review, records, taskKey, firestore,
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

// Extraction tests reuse the actual snapshot registration and approval fixture.
async function extractionFixture(options = {}) {
  const m = fixture();
  const r = await m.register(options.input);
  const key = `athena_source_snapshots/${r.snapshotId}`;
  const approved = options.unapproved ? null : await m.api.approveSourceProcessing(
    r.snapshotId, { ...m.review, expectedContentHash: hashSourceContent(m.records.get(key).content) }, "valid");
  let generated = 0;
  let authCalls = 0;
  const claim = { claim: "Example proposition", excerpt: m.input.content, proposedRelation: "supports" };
  const state = () => m.records.get(key);
  const run = createApprovedClaimExtraction({
    firestore: m.firestore,
    enabled: () => !options.disabled,
    timestamp: () => "time",
    authorize: async (token, action) => {
      authCalls++;
      if (token !== "valid" || authCalls === options.denyAt) throw new Error("Denied");
      return { uid: options.uid || "reviewer", action };
    },
    generate: async snapshot => {
      generated++;
      assert.equal(state().extractionStatus, "running");
      assert.equal(snapshot.contentHash, state().contentHash);
      if (options.fail) throw new Error("provider failure");
      if (options.during) await options.during(m, state());
      return options.claims ?? [claim];
    }
  });
  return { ...m, state, claim, run: (token = "valid") => run(r.snapshotId, token),
    generated: () => generated, processingAuditKey: approved && `athena_knowledge_review_audit/${approved.auditId}`,
    candidates: () => [...m.records].filter(([k]) => k.startsWith("athena_claim_candidates/")).map(([, v]) => v) };
}

test("extraction creates only pending candidates linked to approval and execution", async () => {
  const m = await extractionFixture();
  const r = await m.run();
  assert.equal(r.status, "completed");
  assert.equal(r.acceptedCount, 1);
  const [c] = m.candidates();
  assert.equal(c.verified, false);
  assert.equal(c.sharedRetrievalAllowed, false);
  assert.equal(c.cacheEligible, false);
  assert.equal(c.privacyReviewStatus, "pending");
  assert.equal(c.processingApprovalAuditId, m.state().processingApprovalAuditId);
  assert.equal(c.extractionExecutionId, m.state().extractionExecutionId);
  assert.equal(c.excerptStart, 0);
  assert.deepEqual(m.state().candidateIds, [c.candidateId]);
  assert.equal(m.state().inspectionStatus, "claims_proposed");
});

test("extraction disabled, wrong reviewer or invalid token cannot generate", async () => {
  for (const [options, token] of [[{ disabled: true }, "valid"], [{ uid: "other" }, "valid"], [{}, "bad"]]) {
    const m = await extractionFixture(options);
    await assert.rejects(m.run(token));
    assert.equal(m.generated(), 0);
    assert.equal(m.state().extractionStatus, undefined);
  }
});

test("extraction requires current exact source approval audit", async () => {
  const unapproved = await extractionFixture({ unapproved: true });
  await assert.rejects(unapproved.run());
  assert.equal(unapproved.generated(), 0);
  for (const change of [a => { a.externalAIProcessingApproved = false; }, a => { a.contentHash = "f".repeat(64); }, a => { a.rightsBasis = "Other"; }]) {
    const m = await extractionFixture();
    change(m.records.get(m.processingAuditKey));
    await assert.rejects(m.run());
    assert.equal(m.generated(), 0);
  }
  const m = await extractionFixture();
  m.records.delete(m.processingAuditKey);
  await assert.rejects(m.run());
  assert.equal(m.generated(), 0);
});

test("extraction rechecks task approval and source integrity", async () => {
  for (const change of [m => { m.records.get(m.auditKey).externalQueryApproved = false; }, m => { m.state().content = "Changed"; }, m => { m.state().approvedContentHash = "f".repeat(64); }]) {
    const m = await extractionFixture();
    change(m);
    await assert.rejects(m.run());
    assert.equal(m.generated(), 0);
  }
});

test("oversized source rejected before claim or query", async () => {
  const m = await extractionFixture({ input: { content: "x".repeat(20001) } });
  await assert.rejects(m.run(), /segmentation/);
  assert.equal(m.generated(), 0);
  assert.equal(m.state().extractionStatus, undefined);
});

test("invalid excerpt rejected and duplicates removed", async () => {
  const c = { claim: "Example", excerpt: "An example source excerpt.", proposedRelation: "supports" };
  const m = await extractionFixture({ claims: [c, c, { ...c, excerpt: "Fabricated passage" }] });
  const r = await m.run();
  assert.equal(r.acceptedCount, 1);
  assert.equal(r.duplicateCount, 1);
  assert.equal(r.rejectedCount, 1);
  assert.equal(m.candidates().length, 1);
});

test("completed and empty extraction cannot automatically repeat", async () => {
  for (const options of [{}, { claims: [] }]) {
    const m = await extractionFixture(options);
    const r = await m.run();
    assert.equal(r.status, options.claims ? "no_accepted_claims" : "completed");
    await assert.rejects(m.run());
    assert.equal(m.generated(), 1);
  }
});

test("provider failure holds without retry or candidate writes", async () => {
  const m = await extractionFixture({ fail: true });
  assert.equal((await m.run()).status, "held_after_failure");
  await assert.rejects(m.run());
  assert.equal(m.generated(), 1);
  assert.equal(m.candidates().length, 0);
});

test("authorization loss before provider call preserves running claim", async () => {
  const m = await extractionFixture({ denyAt: 2 });
  await assert.rejects(m.run(), /Denied/);
  assert.equal(m.generated(), 0);
  assert.equal(m.state().extractionStatus, "running");
});

test("revoked processing audit during generation prevents publication", async () => {
  const m = await extractionFixture({ during: (m, s) => {
    m.records.get(`athena_knowledge_review_audit/${s.processingApprovalAuditId}`).rightsApproved = false;
  } });
  await assert.rejects(m.run());
  assert.equal(m.state().extractionStatus, "running");
  assert.equal(m.candidates().length, 0);
});

test("lost execution ownership prevents candidate writes", async () => {
  const m = await extractionFixture({ during: (m, s) => { s.extractionExecutionId = "other"; } });
  await assert.rejects(m.run());
  assert.equal(m.candidates().length, 0);
});

test("database failure before claim prevents generation", async () => {
  const m = await extractionFixture();
  m.fail();
  await assert.rejects(m.run(), /database unavailable/);
  assert.equal(m.generated(), 0);
});


async function registrationFixture(options = {}) {
  const m = await extractionFixture();
  await m.run();

  const c = m.candidates()[0];
  const sha = s => createHash("sha256").update(s).digest("hex");

  const api = createApprovedClaimRegistration({
    firestore: m.firestore,
    enabled: () => !options.disabled,
    timestamp: () => "time",
    deleteField: () => null,

    createKnowledgeId: claim => sha(
      claim.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ")
    ),

    createEvidenceId: ({ knowledgeId, url, excerpt }) =>
      sha(JSON.stringify([knowledgeId, url, excerpt])),

    authorize: async (token, action) => {
      if (token !== "valid") throw new Error("Denied");
      return { uid: options.uid || "reviewer", action };
    }
  });

  const state = () =>
    m.records.get(`athena_claim_candidates/${c.candidateId}`);

  const review = {
    expectedCandidateHash: candidateReviewHash(c),
    privacyApproved: true,
    reviewNotes: "Reviewed the exact public claim and excerpt."
  };

  return {
    ...m, api, state, review,

    approve: patch => api.approveCandidatePrivacy(
      c.candidateId, { ...review, ...patch }, "valid"
    ),

    register: (token = "valid") =>
      api.registerResearchCandidate(c.candidateId, token),

    read: () => api.getCandidateReview(c.candidateId, "valid")
  };
}

test("candidate review binds exact content and returns no private notes", async () => {
  const m = await registrationFixture();
  const r = await m.read();

  assert.equal(r.candidateHash, m.review.expectedCandidateHash);
  assert.equal(r.claim, m.state().claim);
  assert.equal(r.privacyReviewNotes, undefined);

  const a = await m.approve();

  assert.equal(m.state().privacyApprovalAuditId, a.auditId);
  assert.equal(m.state().approvedCandidateHash, r.candidateHash);
  assert.equal(m.state().verified, false);
});

test("candidate approval rejects stale hash and missing consent", async () => {
  const m = await registrationFixture();

  await assert.rejects(
    m.approve({ expectedCandidateHash: "f".repeat(64) })
  );

  await assert.rejects(m.approve({ privacyApproved: false }));

  assert.equal(m.state().privacyReviewStatus, "pending");
});

test("candidate registration requires authenticated owner and enabled flags", async () => {
  for (const options of [{ disabled: true }, { uid: "other" }]) {
    const m = await registrationFixture(options);

    await assert.rejects(m.approve());
    await assert.rejects(m.register());
  }

  const m = await registrationFixture();

  await assert.rejects(m.register("bad"));
});

test("registration creates pending claim evidence queue and linked audit", async () => {
  const m = await registrationFixture();

  await m.approve();

  const r = await m.register();

  const claim = m.records.get(`athena_claims/${r.knowledgeId}`);
  const evidence = m.records.get(`athena_evidence/${r.evidenceId}`);
  const queue = m.records.get(`athena_learning_queue/${r.knowledgeId}`);

  assert.equal(claim.verified, false);
  assert.equal(claim.cacheEligible, false);
  assert.equal(evidence.reviewStatus, "pending");
  assert.equal(evidence.relation, "inconclusive");
  assert.equal(evidence.sharedRetrievalAllowed, false);
  assert.equal(queue.status, "pending");
  assert.equal(evidence.registrationAuditId, m.state().registrationAuditId);

  assert.equal(
    m.records.get(
      `athena_knowledge_review_audit/${evidence.registrationAuditId}`
    ).candidateHash,
    m.review.expectedCandidateHash
  );

  assert.equal(m.records.has(`athena_knowledge/${r.knowledgeId}`), false);

  await assert.rejects(m.register());
});

test("registration denies absent or revoked privacy approval", async () => {
  const m = await registrationFixture();

  await assert.rejects(m.register());

  const a = await m.approve();

  m.records.get(
    `athena_knowledge_review_audit/${a.auditId}`
  ).privacyApproved = false;

  await assert.rejects(m.register());

  assert.equal(m.state().registrationStatus, undefined);
});

test("registration denies changed relation even when candidate identity is unchanged", async () => {
  const m = await registrationFixture();

  await m.approve();

  m.state().proposedRelation = "contradicts";

  await assert.rejects(m.register());
});

test("registration denies revoked processing and changed extraction identity", async () => {
  for (const change of [
    m => {
      m.records.get(m.processingAuditKey).rightsApproved = false;
    },
    m => {
      m.state().extractionExecutionId = "other";
    }
  ]) {
    const m = await registrationFixture();

    await m.approve();

    change(m);

    await assert.rejects(m.register());
  }
});

test("registration preserves authoritative knowledge and existing evidence conflicts", async () => {
  const m = await registrationFixture();

  await m.approve();

  const id = createHash("sha256")
    .update(m.state().claim.toLowerCase())
    .digest("hex");

  m.records.set(`athena_knowledge/${id}`, { verified: true });

  assert.equal((await m.register()).status, "requires_reassessment");
  assert.equal(m.state().registrationStatus, undefined);
});

test("registration database failure does not retry or register", async () => {
  const m = await registrationFixture();

  await m.approve();

  const before = m.calls();

  m.fail();

  await assert.rejects(m.register(), /database unavailable/);

  assert.equal(m.calls(), before + 1);
  assert.equal(m.state().registrationStatus, undefined);
});

test("existing pending claim gains evidence revision without retaining stale assessment", async () => {
  const m = await registrationFixture();

  await m.approve();

  const id = createHash("sha256")
    .update(m.state().claim.toLowerCase())
    .digest("hex");

  m.records.set(`athena_claims/${id}`, {
    knowledgeId: id,
    claim: m.state().claim,
    verified: false,
    knowledgeScope: "general",
    sharedRetrievalAllowed: false,
    cacheEligible: false,
    evidenceRevision: 3,
    revision: 1,
    evidenceAssessment: { old: true },
    assessedEvidenceRevision: 3
  });

  m.records.set(`athena_learning_queue/${id}`, {
    knowledgeId: id,
    task: "validate_claim",
    status: "awaiting_approval",
    createdAt: "old"
  });

  const result = await m.register();

  assert.equal(result.claimCreated, false);
  assert.equal(m.records.get(`athena_claims/${id}`).evidenceRevision, 4);
  assert.equal(m.records.get(`athena_claims/${id}`).evidenceAssessment, null);
  assert.equal(m.records.get(`athena_learning_queue/${id}`).status, "pending");
});

test("existing evidence and incompatible learning queue are preserved", async () => {
  const m = await registrationFixture();

  await m.approve();

  const c = m.state();

  const id = createHash("sha256")
    .update(c.claim.toLowerCase())
    .digest("hex");

  const source = m.records.get(`athena_research_sources/${c.sourceId}`);

  const evidenceId = createHash("sha256")
    .update(JSON.stringify([id, source.url, c.excerpt]))
    .digest("hex");

  const key = `athena_evidence/${evidenceId}`;

  m.records.set(key, { existing: true });

  assert.equal((await m.register()).status, "requires_evidence_review");
  assert.deepEqual(m.records.get(key), { existing: true });

  m.records.delete(key);

  m.records.set(`athena_learning_queue/${id}`, {
    knowledgeId: id,
    status: "running"
  });

  await assert.rejects(m.register(), /learning task/);

  assert.equal(m.state().registrationStatus, undefined);
});

import { createApprovedEvidenceReview } from "./approvedEvidenceReviewPolicy.js";

async function evidenceFixture(options = {}) {
  const m = await registrationFixture();
  await m.approve();
  const r = await m.register();
  const sha = s => createHash("sha256").update(s).digest("hex");

  const api = createApprovedEvidenceReview({
    firestore: m.firestore,
    enabled: () => !options.disabled,
    timestamp: () => "time",
    deleteField: () => null,
    createKnowledgeId: claim =>
      sha(claim.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ")),
    createEvidenceId: ({ knowledgeId, url, excerpt }) =>
      sha(JSON.stringify([knowledgeId, url, excerpt])),
    authorize: async (token, action) => {
      if (token !== "valid") throw new Error("Denied");
      return { uid: "second-reviewer", action };
    }
  });

  const e = () =>
    m.records.get(`athena_evidence/${r.evidenceId}`);

  const claim = () =>
    m.records.get(`athena_claims/${r.knowledgeId}`);

  const queue = () =>
    m.records.get(`athena_learning_queue/${r.knowledgeId}`);

  const review = {
    decision: "approved",
    relation: "supports",
    sourceType: "primary_research",
    authenticityConfirmed: true,
    sourceInspected: true,
    privacyApproved: true,
    rightsApproved: true,
    researchOrigin: "Original historical archive A",
    independenceConfirmed: true,
    independenceNotes: "Reviewed original research origin.",
    methodologyNotes: "Reviewed methodology and excerpt.",
    limitations: "Scope limited to original archive.",
    reviewNotes: "Reviewed exact evidence and claim."
  };

  return {
    ...m, r, e, claim, queue, api,
    read: (token = "valid") =>
      api.getEvidenceReview(r.evidenceId, token),
    submit: (expectedEvidenceHash, patch = {}) =>
      api.reviewKnowledgeEvidence(
        r.evidenceId,
        { ...review, expectedEvidenceHash, ...patch },
        "valid"
      )
  };
}

test("review binds exact evidence, audits, revisions and invalidates prior assessment", async () => {
  const m = await evidenceFixture();

  m.claim().evidenceAssessment = { old: true };
  m.claim().assessedEvidenceRevision = 1;

  const r = await m.read();
  const result = await m.submit(r.evidenceHash);

  assert.equal(result.status, "approved");
  assert.equal(m.e().reviewerUID, "second-reviewer");
  assert.equal(m.e().sharedRetrievalAllowed, false);
  assert.equal(m.claim().evidenceRevision, 2);
  assert.equal(m.claim().verified, false);
  assert.equal(m.claim().evidenceAssessment, null);
  assert.equal(m.queue().status, "pending");

  assert.equal(
    m.records.get(
      `athena_knowledge_review_audit/${result.auditId}`
    ).evidenceHash,
    r.evidenceHash
  );

  await assert.rejects(m.submit(r.evidenceHash));
});

test("review rejects disabled or unauthenticated calls", async () => {
  await assert.rejects(
    (await evidenceFixture({ disabled: true })).read()
  );

  await assert.rejects(
    (await evidenceFixture()).read("bad")
  );
});

test("review rejects stale claim revision", async () => {
  const m = await evidenceFixture();
  const r = await m.read();

  m.claim().evidenceRevision++;

  await assert.rejects(
    m.submit(r.evidenceHash),
    /changed since review/
  );

  assert.equal(m.e().reviewStatus, "pending");
});

test("review rejects altered evidence content", async () => {
  for (const field of ["excerpt", "title", "proposedRelation"]) {
    const m = await evidenceFixture();

    m.e()[field] = "changed";

    await assert.rejects(m.read());
  }
});

test("review rejects missing upstream approval audits", async () => {
  for (const field of [
    "registrationAuditId",
    "privacyApprovalAuditId",
    "processingApprovalAuditId"
  ]) {
    const m = await evidenceFixture();

    m.records.delete(
      `athena_knowledge_review_audit/${m.e()[field]}`
    );

    await assert.rejects(m.read());
  }
});

test("review preserves running tasks and authoritative records", async () => {
  const m = await evidenceFixture();

  m.queue().status = "running";

  await assert.rejects(m.read());

  m.queue().status = "pending";

  m.records.set(
    `athena_knowledge/${m.r.knowledgeId}`,
    { verified: true }
  );

  await assert.rejects(m.read(), /reassessment/);
});

test("review requires approval flags and preserves contradiction", async () => {
  const m = await evidenceFixture();
  const r = await m.read();

  await assert.rejects(
    m.submit(r.evidenceHash, { rightsApproved: false })
  );

  await m.submit(
    r.evidenceHash,
    { relation: "contradicts" }
  );

  assert.equal(m.e().relation, "contradicts");
  assert.equal(m.claim().verified, false);
});

test("review propagates database failure without retry", async () => {
  const m = await evidenceFixture();
  const before = m.calls();

  m.fail();

  await assert.rejects(
    m.read(),
    /database unavailable/
  );

  assert.equal(m.calls(), before + 1);
});


import {
  evaluateCorroboration,
  createCorroborationProcessor
} from "./approvedCorroborationPolicy.js";

async function corroborationFixture() {

  const m = await evidenceFixture();

  const firestore = {

    collection: name => ({
      ...m.firestore.collection(name),

      where: (field, op, value) => ({
        limit: n => ({
          query: true,
          name,
          field,
          value,
          n
        })
      })
    }),

    runTransaction: (fn, options) =>
      m.firestore.runTransaction(tx => fn({

        ...tx,

        get: async ref => {

          if (!ref.query) {
            return tx.get(ref);
          }

          const docs = [...m.records.entries()]
            .filter(([key, value]) =>
              key.startsWith(ref.name + "/") &&
              value[ref.field] === ref.value
            )
            .slice(0, ref.n)
            .map(([key, value]) => ({
              id: key.split("/")[1],
              data: () => value
            }));

          return {
            docs,
            size: docs.length
          };
        }

      }), options)
  };

  const process = createCorroborationProcessor({
    firestore,
    readAssessmentEvidence: m.api.readAssessmentEvidence,
    timestamp: () => "time",
    deleteField: () => null
  });

  const approve = async patch =>
    m.submit((await m.read()).evidenceHash, patch);

  return {
    ...m,

    approve,

    process: () => process({
      taskId: m.r.knowledgeId,
      knowledgeId: m.r.knowledgeId
    })
  };
}

test("corroboration reads pending evidence without granting eligibility", async () => {

  const m = await corroborationFixture();

  const r = await m.process();

  assert.equal(r.pendingCount, 1);
  assert.equal(r.eligibleForApproval, false);
  assert.equal(m.queue().status, "awaiting_evidence");
  assert.equal(m.claim().verified, false);
});

test("corroboration rechecks approved chain and binds current claim revision", async () => {

  const m = await corroborationFixture();

  await m.approve();

  m.claim().evidenceRevision++;

  const r = await m.process();

  assert.equal(r.supportingCount, 1);
  assert.equal(r.independentSourceCount, 1);
  assert.equal(m.claim().assessedEvidenceRevision, 3);
  assert.equal(m.queue().attempts, 1);
  assert.equal(r.eligibleForApproval, false);
});

test("corroboration rejects revoked upstream audits and altered reviewed fields", async () => {

  for (const mutate of [

    m => m.records.delete(
      `athena_knowledge_review_audit/${m.e().registrationAuditId}`
    ),

    m => m.records.delete(
      `athena_knowledge_review_audit/${m.e().privacyApprovalAuditId}`
    ),

    m => m.records.delete(
      `athena_knowledge_review_audit/${m.e().processingApprovalAuditId}`
    ),

    m => { m.e().relation = "contradicts"; },

    m => { m.e().title = "changed"; },

    m => {
      m.records.get(
        `athena_knowledge_review_audit/${m.e().reviewAuditId}`
      ).claimEvidenceRevisionAtReview = 0;
    },

    m => {
      m.e().reviewedEvidenceHash = "f".repeat(64);
    }

  ]) {

    const m = await corroborationFixture();

    await m.approve();

    mutate(m);

    await assert.rejects(m.process());

    assert.equal(m.queue().status, "pending");
    assert.equal(m.claim().verified, false);
  }
});

test("corroboration preserves audited contradictory and rejected evidence", async () => {

  const m = await corroborationFixture();

  await m.approve({ relation: "contradicts" });

  assert.equal(
    (await m.process()).classification,
    "disputed"
  );

  const n = await corroborationFixture();

  await n.approve({ decision: "rejected" });

  assert.equal((await n.process()).pendingCount, 0);
  assert.equal(n.claim().verified, false);
});

test("corroboration preserves investigation holds", async () => {

  const m = await corroborationFixture();

  await m.approve({
    decision: "requires_investigation"
  });

  const result = await m.process();

  assert.equal(result.pendingCount, 1);
  assert.equal(result.eligibleForApproval, false);
});

test("duplicate source identity URL content and origin cannot inflate corroboration", async () => {

  const m = await corroborationFixture();

  await m.approve();

  const a = m.e();

  const b = {
    ...a,
    evidenceId: "b".repeat(64),
    sourceId: "c".repeat(64),
    url: "https://example.org/other",
    contentHash: "d".repeat(64),
    independenceGroup: "e".repeat(64)
  };

  assert.equal(
    evaluateCorroboration([a,b]).eligibleForApproval,
    true
  );

  for (const key of [
    "sourceId",
    "url",
    "contentHash",
    "independenceGroup"
  ]) {

    const result = evaluateCorroboration([
      a,
      { ...b, [key]: a[key] }
    ]);

    assert.equal(result.independentSourceCount, 1);
    assert.equal(result.eligibleForApproval, false);
  }

  const c = {
    ...b,
    evidenceId: "f".repeat(64),
    sourceId: a.sourceId,
    contentHash: b.contentHash,
    independenceGroup: "9".repeat(64)
  };

  assert.equal(
    evaluateCorroboration([a,b,c]).independentSourceCount,
    1
  );
});

test("corroboration holds oversized evidence sets and clears stale assessments", async () => {

  const m = await corroborationFixture();

  for (let i = 0; i < 20; i++) {

    m.records.set(
      `athena_evidence/${String(i).padStart(64,"0")}`,
      { knowledgeId: m.r.knowledgeId }
    );
  }

  m.claim().evidenceAssessment = { old: true };

  assert.equal(
    (await m.process()).status,
    "requires_manual_review"
  );

  assert.equal(m.claim().evidenceAssessment, null);
  assert.equal(m.queue().status, "requires_manual_review");
});

test("corroboration preserves authoritative records skips completed tasks and does not retry failures", async () => {

  const m = await corroborationFixture();

  m.queue().status = "awaiting_approval";

  assert.equal(
    (await m.process()).status,
    "skipped"
  );

  m.queue().status = "pending";

  m.records.set(
    `athena_knowledge/${m.r.knowledgeId}`,
    { verified: true }
  );

  await assert.rejects(
    m.process(),
    /manual review/
  );

  m.records.delete(
    `athena_knowledge/${m.r.knowledgeId}`
  );

  const before = m.calls();

  m.fail();

  await assert.rejects(
    m.process(),
    /database unavailable/
  );

  assert.equal(m.calls(), before + 1);
});

function retainedGapFixture() {
  const m = fixture();
  const digest = value => createHash("sha256").update(value).digest("hex");
  const task = m.records.get(m.taskKey);
  const proposal = m.records.get(`athena_research_proposals/${task.proposalId}`);
  const key = digest(proposal.topic.toLowerCase());
  const knowledgeId = "auto_" + "a".repeat(64);
  const excerpt = "A retained public publication abstract.";
  const excerptHash = digest(excerpt);
  const revision = {
    url:m.input.contentURL, excerpt, excerptHash, kind:"publication_abstract",
    verified:false, sharedRetrievalAllowed:false, reviewStatus:"pending"
  };
  const revisionId = digest(JSON.stringify([revision.url, excerptHash, null]));
  const gapPath = `athena_gap_targets/${key}`;
  const recordPath = `athena_knowledge/${knowledgeId}`;
  const revPath = `${gapPath}/source_revisions/${revisionId}`;
  m.records.set(gapPath, {topic:proposal.topic, source:revision.url,
    knowledgeId, proposalId:task.proposalId});
  m.records.set(recordPath, {title:proposal.topic, source:revision.url,
    platform:"athena_autonomous", user_id:null, knowledgeScope:"unclassified"});
  m.records.set(revPath, revision);
  const input = {taskId:task.taskId, sourceId:m.input.sourceId, gapTargetId:key,
    gapRevisionId:revisionId, expectedContentHash:excerptHash, rightsBasis:"Reviewed rights basis"};
  return {m,input,gapPath,recordPath,revPath,excerpt};
}

test("retained gap revision registers exact text, pending approval, with lineage", async () => {
  const {m,input,excerpt} = retainedGapFixture();
  const result = await m.api.registerSourceSnapshot(input,"valid");
  const record = m.records.get(`athena_source_snapshots/${result.snapshotId}`);
  assert.equal(result.status,"pending_inspection");
  assert.equal(record.content,excerpt);
  assert.equal(record.gapRevisionId,input.gapRevisionId);
  assert.equal(record.gapTargetId,input.gapTargetId);
  assert.equal(record.aiProcessingAllowed,false);
  assert.equal(record.verified,false);
  assert.equal(record.sharedRetrievalAllowed,false);
  assert.equal((await m.api.registerSourceSnapshot(input,"valid")).status,"existing");
});

test("retained gap import refuses changed text, source, private origin, wrong task or reviewer", async () => {
  const changes = [
    x => {x.m.records.get(x.revPath).excerpt = "Altered text";},
    x => {x.m.records.get(x.revPath).url = "https://doi.org/10.1234/other";},
    x => {x.m.records.get(x.recordPath).user_id = "private";},
    x => {x.m.records.get(x.gapPath).proposalId = "a".repeat(64);},
    x => {x.input.expectedContentHash = "b".repeat(64);},
    x => {x.input.content = "supplied override";},
    x => {x.m.records.get(x.m.taskKey).requestedBy = "another";}
  ];
  for (const change of changes) {
    const x = retainedGapFixture();
    change(x);
    await assert.rejects(x.m.api.registerSourceSnapshot(x.input,"valid"));
    assert(![...x.m.records.keys()].some(k=>k.startsWith("athena_source_snapshots/")));
  }
  const {m,input} = retainedGapFixture();
  await assert.rejects(m.api.registerSourceSnapshot(input,"bad"));
});
