import { createHash } from "node:crypto";
import { buildInspectionQueue } from "./eventEvidencePolicy.js";
import { buildResearchProposal } from "./researchIntakePolicy.js";
import { buildAcquisitionTask } from "./knowledgeAcquisitionPolicy.js";
import { buildSourceCandidate, normalizeGapURL } from "./sourceDiscoveryPolicy.js";
import { buildSourceSnapshot, validateSourceSnapshot } from "./evidenceInspectionPolicy.js";
import { buildSourceApproval, requireReviewNotes } from "./knowledgeAuthorizationPolicy.js";

const hash = value => createHash("sha256").update(value).digest("hex");
const id = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const auditId = value => typeof value === "string" && /^[A-Za-z0-9]{20}$/.test(value);

export function createApprovedSourceInspection({
  firestore, authorize, enabled, timestamp
}) {

  const ref = (collection, key) =>
    firestore.collection(collection).doc(key);

  async function reviewer(token, action) {

    if (!enabled()) {
      throw new Error("Source inspection disabled");
    }

    const r = await authorize(token, action);

    if (!r?.uid || r.action !== action) {
      throw new Error("Reviewer denied");
    }

    return r.uid;
  }

  async function readTask(tx, taskId, sourceId, uid) {

    if (!id(taskId) || !id(sourceId)) {
      throw new Error("Invalid source or task ID");
    }

    const t = (await tx.get(
      ref("athena_acquisition_queue", taskId)
    )).data();

    if (
        !t ||
        t.taskId !== taskId ||
        t.requestedBy !== uid ||
        t.status !== "awaiting_source_inspection" ||
        t.attempts !== 1 ||
        t.automaticRetry !== false ||
        t.cacheEligible !== false ||
        !id(t.proposalId) ||
        !auditId(t.proposalApprovalAuditId) ||
        !Array.isArray(t.discoveredSourceIds) ||
        t.discoveredSourceIds.length > 5 ||
        t.discoveredSourceIds.some(x => !id(x)) ||
        new Set(t.discoveredSourceIds).size !== t.discoveredSourceIds.length ||
        t.sourceCount !== t.discoveredSourceIds.length ||
        !t.discoveredSourceIds.includes(sourceId)
    ) {
      throw new Error("Task not eligible");
    }

    const p = (await tx.get(
      ref("athena_research_proposals", t.proposalId)
    )).data();

    const a = (await tx.get(
      ref("athena_knowledge_review_audit", t.proposalApprovalAuditId)
    )).data();

    if (!p || !a) {
      throw new Error("Missing proposal approval");
    }

    const expected = buildResearchProposal(p);

    if (
        expected.proposalId !== t.proposalId ||
        Object.keys(expected).some(
          k => k !== "status" && p[k] !== expected[k]
        ) ||
        p.status !== "approved_for_acquisition" ||
        p.taskId !== taskId ||
        p.approvedBy !== uid ||
        p.approvalAuditId !== t.proposalApprovalAuditId ||
        a.action !== "approve_research_proposal" ||
        a.schemaVersion !== 1 ||
        a.proposalId !== t.proposalId ||
        a.taskId !== taskId ||
        a.reviewerUID !== uid ||
        a.topic !== p.topic ||
        a.generalResearchApproved !== true ||
        a.externalQueryApproved !== true
    ) {
      throw new Error("Proposal approval mismatch");
    }

    requireReviewNotes(a.reviewNotes);

    const task = buildAcquisitionTask({
      topic: p.topic,
      subject: "Unclassified",
      objective: `Find attributable public sources for proposal ${t.proposalId}.`,
      origin: "authorized_manual",
      requestedBy: uid,
      knowledgeScope: "general"
    });

    if (Object.keys(task).some(
        k => !["status", "attempts"].includes(k) &&
             t[k] !== task[k]
    )) {
      throw new Error("Task changed");
    }

    const s = (await tx.get(
      ref("athena_research_sources", sourceId)
    )).data();

    if (
        !s ||
        s.sourceId !== sourceId ||
        buildSourceCandidate(s).sourceId !== sourceId
    ) {
      throw new Error("Source identity mismatch");
    }

    return t;
  }

  async function registerSourceSnapshot(input, token) {

    const uid = await reviewer(token, "register_source_snapshot");
    const taskId = input?.taskId;
    const fromGap = input?.gapRevisionId !== undefined;

    return firestore.runTransaction(async tx => {
      if (!enabled()) throw new Error("Source inspection disabled");

      const task = await readTask(tx, taskId, input?.sourceId, uid);
      let material = input;
      let lineage = {};

      if (fromGap) {
        if (!id(input.gapTargetId) || !id(input.gapRevisionId) ||
            !id(input.expectedContentHash) || input.content !== undefined) {
          throw new Error("Exact retained revision required");
        }
        const p = (await tx.get(ref("athena_research_proposals", task.proposalId))).data();
        const key = hash(p.topic.toLowerCase());
        if (key !== input.gapTargetId) throw new Error("Gap identity mismatch");
        const gap = (await tx.get(ref("athena_gap_targets", key))).data();
        if (!gap || gap.topic !== p.topic || gap.proposalId !== task.proposalId ||
            typeof gap.knowledgeId !== "string" ||
            !/^[A-Za-z0-9_-]{1,100}$/.test(gap.knowledgeId)) {
          throw new Error("Gap provenance mismatch");
        }
        const record = (await tx.get(ref("athena_knowledge", gap.knowledgeId))).data();
        if (!record || record.platform !== "athena_autonomous" || record.user_id !== null ||
            !["unclassified","general"].includes(record.knowledgeScope) ||
            typeof record.title !== "string" ||
            record.title.normalize("NFKC").replace(/\s+/g," ").trim().slice(0,250) !== p.topic ||
            !normalizeGapURL(record.source) || normalizeGapURL(record.source) !== gap.source) {
          throw new Error("Original source provenance mismatch");
        }
        const revision = (await tx.get(ref(
          `athena_gap_targets/${key}/source_revisions`, input.gapRevisionId
        ))).data();
        const source = (await tx.get(ref("athena_research_sources", input.sourceId))).data();
        if (!revision || typeof revision.excerpt !== "string" ||
            !revision.excerpt.trim() || revision.excerpt.length > 1800 ||
            revision.verified !== false || revision.sharedRetrievalAllowed !== false ||
            revision.reviewStatus !== "pending" ||
            !buildInspectionQueue(revision.url, [], []).includes(revision.url) ||
            source?.url !== revision.url ||
            hash(revision.excerpt) !== revision.excerptHash ||
            revision.excerptHash !== input.expectedContentHash ||
            hash(JSON.stringify([revision.url, revision.excerptHash, revision.responseHash || null])) !== input.gapRevisionId) {
          throw new Error("Retained revision changed or ineligible");
        }
        material = {
          sourceId: input.sourceId,
          content: revision.excerpt,
          contentURL: revision.url,
          contentType: revision.kind === "publication_abstract" ? "abstract" : "authorized_excerpt",
          rightsBasis: input.rightsBasis
        };
        lineage = { gapTargetId: key, gapRevisionId: input.gapRevisionId };
      }

      const snapshot = buildSourceSnapshot({ ...material, submittedBy: uid });
      const target = ref("athena_source_snapshots", snapshot.snapshotId);

      const old = await tx.get(target);

      if (old.exists) {

        const s = old.data();

        if (
            !validateSourceSnapshot(s) ||
            s.snapshotId !== snapshot.snapshotId ||
            s.submittedBy !== uid ||
            s.acquisitionTaskId !== taskId ||
            s.rightsBasis !== snapshot.rightsBasis
        ) {
          throw new Error("Snapshot ownership conflict");
        }

        return {
          snapshotId: snapshot.snapshotId,
          status: "existing"
        };
      }

      tx.create(target, {
        ...snapshot,
        ...lineage,
        acquisitionTaskId: taskId,
        aiProcessingAllowed: false,
        privacyReviewStatus: "pending",
        rightsReviewStatus: "pending",
        cacheEligible: false,
        createdAt: timestamp(),
        updatedAt: timestamp()
      });

      return {
        snapshotId: snapshot.snapshotId,
        status: "pending_inspection"
      };

    }, { maxAttempts: 1 });
  }

  async function approveSourceProcessing(
    snapshotId, review, token
  ) {

    const uid = await reviewer(
      token, "approve_source_processing"
    );

    if (
        !id(snapshotId) ||
        !id(review?.expectedContentHash) ||
        typeof review.expectedRightsBasis !== "string"
    ) {
      throw new Error("Exact source review required");
    }

    const approval = buildSourceApproval(review);

    const target = ref(
      "athena_source_snapshots",
      snapshotId
    );

    return firestore.runTransaction(async tx => {

      if (!enabled()) {
        throw new Error("Source inspection disabled");
      }

      const snap = await tx.get(target);
      const s = snap.data();

      if (
          !s ||
          s.snapshotId !== snapshotId ||
          !validateSourceSnapshot(s) ||
          s.submittedBy !== uid ||
          s.inspectionStatus !== "pending" ||
          s.verified !== false ||
          s.sharedRetrievalAllowed !== false ||
          s.sourceInspected !== false ||
          s.authenticityConfirmed !== false ||
          s.cacheEligible !== false ||
          s.aiProcessingAllowed !== false ||
          s.privacyReviewStatus !== "pending" ||
          s.rightsReviewStatus !== "pending" ||
          s.processingApprovalAuditId ||
          s.contentHash !== review.expectedContentHash ||
          s.rightsBasis !== review.expectedRightsBasis
      ) {
        throw new Error("Snapshot changed or not eligible");
      }

      await readTask(
        tx, s.acquisitionTaskId, s.sourceId, uid
      );

      const audit = firestore
        .collection("athena_knowledge_review_audit")
        .doc();

      const now = timestamp();

      tx.create(audit, {
        action: "approve_source_processing",
        reviewerUID: uid,
        snapshotId,
        sourceId: s.sourceId,
        taskId: s.acquisitionTaskId,
        contentHash: s.contentHash,
        contentURL: s.contentURL,
        rightsBasis: s.rightsBasis,
        authenticityConfirmed: true,
        privacyApproved: true,
        rightsApproved: true,
        externalAIProcessingApproved: true,
        reviewNotes: approval.processingReviewNotes,
        createdAt: now,
        schemaVersion: 1
      });

      tx.update(target, {
        ...approval,
        processingApprovedBy: uid,
        processingReviewerUID: uid,
        approvedContentHash: s.contentHash,
        processingApprovalAuditId: audit.id,
        processingApprovedAt: now,
        updatedAt: now
      });

      return {
        snapshotId,
        status: "processing_approved",
        auditId: audit.id
      };

    }, { maxAttempts: 1 });
  }

  return {
    registerSourceSnapshot,
    approveSourceProcessing,
    readTask
  };
}
