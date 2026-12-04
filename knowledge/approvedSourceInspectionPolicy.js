import { buildResearchProposal } from "./researchIntakePolicy.js";
import { buildAcquisitionTask } from "./knowledgeAcquisitionPolicy.js";
import { buildSourceCandidate } from "./sourceDiscoveryPolicy.js";
import { buildSourceSnapshot, validateSourceSnapshot } from "./evidenceInspectionPolicy.js";
import { buildSourceApproval, requireReviewNotes } from "./knowledgeAuthorizationPolicy.js";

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

    const uid = await reviewer(
      token, "register_source_snapshot"
    );

    const snapshot = buildSourceSnapshot({
      ...input,
      submittedBy: uid
    });

    const taskId = input.taskId;

    const target = ref(
      "athena_source_snapshots",
      snapshot.snapshotId
    );

    return firestore.runTransaction(async tx => {

      if (!enabled()) {
        throw new Error("Source inspection disabled");
      }

      await readTask(
        tx, taskId, snapshot.sourceId, uid
      );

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
