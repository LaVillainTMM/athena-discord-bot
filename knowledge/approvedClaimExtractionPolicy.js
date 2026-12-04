import { randomUUID } from "node:crypto";
import { createApprovedSourceInspection } from "./approvedSourceInspectionPolicy.js";
import { validateSourceSnapshot } from "./evidenceInspectionPolicy.js";
import { buildExtractionPrompt, validateExtractedClaims } from "./claimExtractionPolicy.js";
import { requireReviewNotes } from "./knowledgeAuthorizationPolicy.js";

export const EXTRACTION_ACTION = "extract_source_claims";
const validId = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);

export function createApprovedClaimExtraction({ firestore, authorize, enabled, timestamp, generate }) {
  const { readTask } = createApprovedSourceInspection({ firestore, authorize, enabled, timestamp });
  const ref = (collection, id) => firestore.collection(collection).doc(id);

  return async function extractAuthorizedSnapshot(snapshotId, token) {
    if (!enabled() || !validId(snapshotId)) throw new Error("Extraction disabled or invalid ID");
    const executionId = randomUUID();
    const target = ref("athena_source_snapshots", snapshotId);
    const reviewer = await authorize(token, EXTRACTION_ACTION);
    const uid = reviewer?.uid;
    if (!uid || reviewer.action !== EXTRACTION_ACTION) throw new Error("Reviewer denied");

    async function reauthorize() {
      const current = await authorize(token, EXTRACTION_ACTION);
      if (!enabled() || current?.uid !== uid || current.action !== EXTRACTION_ACTION) {
        throw new Error("Extraction authorization changed");
      }
    }

    async function readApproved(tx, running) {
      if (!enabled()) throw new Error("Extraction disabled");
      const s = (await tx.get(target)).data();
      if (!s || s.snapshotId !== snapshotId || !validateSourceSnapshot(s) ||
          s.submittedBy !== uid || s.processingApprovedBy !== uid ||
          s.processingReviewerUID !== uid || s.approvedContentHash !== s.contentHash ||
          s.inspectionStatus !== "pending" || s.reviewStatus !== "pending" ||
          s.verified !== false || s.sharedRetrievalAllowed !== false ||
          s.cacheEligible !== false || s.sourceInspected !== false ||
          s.authenticityConfirmed !== true || s.aiProcessingAllowed !== true ||
          s.privacyReviewStatus !== "approved" || s.rightsReviewStatus !== "approved" ||
          typeof s.processingApprovalAuditId !== "string" ||
          !/^[A-Za-z0-9]{20}$/.test(s.processingApprovalAuditId) ||
          s.candidateIds !== undefined ||
          (running ? s.extractionStatus !== "running" ||
                     s.extractionExecutionId !== executionId || s.extractionAttempts !== 1 ||
                     s.automaticRetry !== false
                   : s.extractionStatus !== undefined || s.extractionExecutionId !== undefined ||
                     s.extractionAttempts !== undefined)) {
        throw new Error("Snapshot not eligible or ownership lost");
      }
      const t = await readTask(tx, s.acquisitionTaskId, s.sourceId, uid);
      const a = (await tx.get(ref("athena_knowledge_review_audit", s.processingApprovalAuditId))).data();
      if (!a || a.action !== "approve_source_processing" || a.schemaVersion !== 1 ||
          a.reviewerUID !== uid || a.snapshotId !== snapshotId || a.sourceId !== s.sourceId ||
          a.taskId !== s.acquisitionTaskId || a.contentHash !== s.contentHash ||
          a.contentURL !== s.contentURL || a.rightsBasis !== s.rightsBasis ||
          a.authenticityConfirmed !== true || a.privacyApproved !== true ||
          a.rightsApproved !== true || a.externalAIProcessingApproved !== true ||
          requireReviewNotes(a.reviewNotes) !== s.processingReviewNotes) {
        throw new Error("Processing approval audit mismatch");
      }
      // Validate the exact input size before claiming or sending content.
      buildExtractionPrompt(s);
      const binding = JSON.stringify([s.snapshotId, s.contentHash, s.processingApprovalAuditId,
        s.acquisitionTaskId, s.rightsBasis, s.processingReviewNotes, t.proposalId, t.proposalApprovalAuditId]);
      return { snapshot: s, binding };
    }

    const claimed = await firestore.runTransaction(async tx => {
      const approved = await readApproved(tx, false);
      tx.update(target, { extractionStatus: "running", extractionExecutionId: executionId,
        extractionAttempts: 1, automaticRetry: false, extractionStartedAt: timestamp(), updatedAt: timestamp() });
      return approved;
    }, { maxAttempts: 1 });

    await reauthorize();
    const current = await firestore.runTransaction(tx => readApproved(tx, true), { maxAttempts: 1 });
    if (current.binding !== claimed.binding) throw new Error("Approval changed before extraction");

    let extraction;
    let status;
    try {
      if (!enabled()) throw new Error("Extraction disabled");
      const claims = await generate(current.snapshot);
      extraction = validateExtractedClaims(current.snapshot, claims);
      status = extraction.acceptedCount ? "completed" : "no_accepted_claims";
    } catch {
      extraction = { candidates: [], acceptedCount: 0, rejectedCount: 0, duplicateCount: 0 };
      status = "held_after_failure";
    }

    await reauthorize();
    return firestore.runTransaction(async tx => {
      const latest = await readApproved(tx, true);
      if (latest.binding !== claimed.binding) throw new Error("Approval changed during extraction");
      const candidates = extraction.candidates;
      const refs = candidates.map(c => ref("athena_claim_candidates", c.candidateId));
      for (const r of refs) {
        if ((await tx.get(r)).exists) throw new Error("Candidate already exists; inspect conflict");
      }
      const now = timestamp();
      for (let i = 0; i < refs.length; i++) {
        tx.create(refs[i], { ...candidates[i], acquisitionTaskId: latest.snapshot.acquisitionTaskId,
          submittedBy: uid, processingApprovalAuditId: latest.snapshot.processingApprovalAuditId,
          extractionExecutionId: executionId, privacyReviewStatus: "pending", cacheEligible: false,
          createdAt: now, updatedAt: now });
      }
      tx.update(target, { extractionStatus: status, extractionCompletedAt: now,
        candidateIds: candidates.map(c => c.candidateId),
        inspectionStatus: candidates.length ? "claims_proposed" : "pending",
        extractionAcceptedCount: extraction.acceptedCount,
        extractionRejectedCount: extraction.rejectedCount,
        extractionDuplicateCount: extraction.duplicateCount,
        automaticRetry: false, updatedAt: now });
      return { snapshotId, status, acceptedCount: extraction.acceptedCount,
        rejectedCount: extraction.rejectedCount, duplicateCount: extraction.duplicateCount,
        automaticRetry: false };
    }, { maxAttempts: 1 });
  };
}
