import { createHash } from "node:crypto";
import { createApprovedSourceInspection } from "./approvedSourceInspectionPolicy.js";
import {
  buildRegistrationPayload,
  requireRegistrationId,
  canAssociateClaim,
  validateCandidateProvenance
} from "./claimRegistrationPolicy.js";
import {
  buildCandidatePrivacyApproval,
  requireReviewNotes
} from "./knowledgeAuthorizationPolicy.js";

const auditId = x =>
  typeof x === "string" && /^[A-Za-z0-9]{20}$/.test(x);

export function candidateReviewHash(c) {
  return createHash("sha256").update(JSON.stringify([
    c.candidateId, c.claim, c.excerpt, c.excerptStart, c.excerptEnd,
    c.proposedRelation, c.snapshotId, c.sourceId, c.contentHash,
    c.acquisitionTaskId, c.submittedBy, c.processingApprovalAuditId,
    c.extractionExecutionId
  ])).digest("hex");
}

export function createApprovedClaimRegistration({
  firestore, authorize, enabled, timestamp, deleteField,
  createKnowledgeId, createEvidenceId
}) {
  const { readTask } = createApprovedSourceInspection({
    firestore, authorize, enabled, timestamp
  });

  const ref = (collection, id) => firestore.collection(collection).doc(id);
  const audit = () => firestore.collection("athena_knowledge_review_audit").doc();

  async function reviewer(token, action) {
    if (!enabled()) throw new Error("Claim registration disabled");

    const r = await authorize(token, action);

    if (typeof r?.uid !== "string" || !r.uid || r.action !== action) {
      throw new Error("Reviewer denied");
    }

    return r.uid;
  }

  async function readCandidate(tx, id, uid, registrationStatus = undefined) {
    if (!enabled()) throw new Error("Claim registration disabled");

    const target = ref("athena_claim_candidates", requireRegistrationId(id));
    const c = (await tx.get(target)).data();

    if (!c ||
        c.candidateId !== id ||
        c.submittedBy !== uid ||
        c.registrationStatus !== registrationStatus ||
        c.cacheEligible !== false ||
        c.sourceInspected !== false ||
        c.authenticityConfirmed !== false ||
        c.relation !== "inconclusive" ||
        c.classification !== "unverified" ||
        c.verificationStatus !== "pending") {
      throw new Error("Candidate not eligible");
    }

    const s = (await tx.get(
      ref("athena_source_snapshots", requireRegistrationId(c.snapshotId))
    )).data();

    if (!s ||
        !validateCandidateProvenance(c, s) ||
        s.submittedBy !== uid ||
        s.processingApprovedBy !== uid ||
        s.processingReviewerUID !== uid ||
        s.acquisitionTaskId !== c.acquisitionTaskId ||
        s.processingApprovalAuditId !== c.processingApprovalAuditId ||
        !auditId(s.processingApprovalAuditId) ||
        s.approvedContentHash !== s.contentHash ||
        s.extractionStatus !== "completed" ||
        s.inspectionStatus !== "claims_proposed" ||
        s.extractionAttempts !== 1 ||
        s.automaticRetry !== false ||
        typeof s.extractionExecutionId !== "string" ||
        !s.extractionExecutionId ||
        s.extractionExecutionId !== c.extractionExecutionId ||
        s.verified !== false ||
        s.sharedRetrievalAllowed !== false ||
        s.cacheEligible !== false ||
        s.sourceInspected !== false ||
        s.authenticityConfirmed !== true ||
        s.aiProcessingAllowed !== true ||
        s.privacyReviewStatus !== "approved" ||
        s.rightsReviewStatus !== "approved" ||
        !Array.isArray(s.candidateIds) ||
        s.candidateIds.length > 10 ||
        new Set(s.candidateIds).size !== s.candidateIds.length ||
        !s.candidateIds.includes(id)) {
      throw new Error("Candidate provenance failed");
    }

    const t = await readTask(tx, c.acquisitionTaskId, c.sourceId, uid);

    const a = (await tx.get(
      ref("athena_knowledge_review_audit", s.processingApprovalAuditId)
    )).data();

    if (!a ||
        a.action !== "approve_source_processing" ||
        a.schemaVersion !== 1 ||
        a.reviewerUID !== uid ||
        a.snapshotId !== s.snapshotId ||
        a.sourceId !== s.sourceId ||
        a.taskId !== s.acquisitionTaskId ||
        a.contentHash !== s.contentHash ||
        a.contentURL !== s.contentURL ||
        a.rightsBasis !== s.rightsBasis ||
        a.authenticityConfirmed !== true ||
        a.privacyApproved !== true ||
        a.rightsApproved !== true ||
        a.externalAIProcessingApproved !== true ||
        requireReviewNotes(a.reviewNotes) !== s.processingReviewNotes) {
      throw new Error("Processing approval mismatch");
    }

    return {
      target, c, s, t,
      hash: candidateReviewHash(c)
    };
  }

  async function getCandidateReview(id, token) {
    const uid = await reviewer(token, "approve_candidate_privacy");

    return firestore.runTransaction(async tx => {
      const { c, hash } = await readCandidate(tx, id, uid);

      return {
        candidateId: id,
        candidateHash: hash,
        claim: c.claim,
        excerpt: c.excerpt,
        proposedRelation: c.proposedRelation,
        snapshotId: c.snapshotId,
        sourceId: c.sourceId,
        privacyReviewStatus: c.privacyReviewStatus
      };
    }, { maxAttempts: 1 });
  }

  async function approveCandidatePrivacy(id, review, token) {
    const uid = await reviewer(token, "approve_candidate_privacy");

    const approval = buildCandidatePrivacyApproval(review);

    requireRegistrationId(review?.expectedCandidateHash);

    return firestore.runTransaction(async tx => {
      const { target, c, hash } = await readCandidate(tx, id, uid);

      if (c.privacyReviewStatus !== "pending" ||
          c.privacyApprovalAuditId !== undefined ||
          hash !== review.expectedCandidateHash) {
        throw new Error("Candidate changed or already reviewed");
      }

      const a = audit();
      const now = timestamp();

      tx.create(a, {
        action: "approve_candidate_privacy",
        reviewerUID: uid,
        candidateId: id,
        snapshotId: c.snapshotId,
        contentHash: c.contentHash,
        candidateHash: hash,
        processingApprovalAuditId: c.processingApprovalAuditId,
        privacyApproved: true,
        reviewNotes: approval.privacyReviewNotes,
        createdAt: now,
        schemaVersion: 1
      });

      tx.update(target, {
        ...approval,
        privacyApprovedBy: uid,
        privacyReviewerUID: uid,
        privacyApprovalAuditId: a.id,
        approvedCandidateHash: hash,
        privacyApprovedAt: now,
        updatedAt: now
      });

      return {
        candidateId: id,
        status: "candidate_privacy_approved",
        auditId: a.id
      };
    }, { maxAttempts: 1 });
  }

  async function registerResearchCandidate(id, token) {
    const uid = await reviewer(token, "register_research_candidate");

    return firestore.runTransaction(async tx => {
      const { target, c, s, t, hash } = await readCandidate(tx, id, uid);

      if (c.privacyReviewStatus !== "approved" ||
          c.privacyApprovedBy !== uid ||
          c.privacyReviewerUID !== uid ||
          c.approvedCandidateHash !== hash ||
          !auditId(c.privacyApprovalAuditId)) {
        throw new Error("Candidate privacy approval required");
      }

      const p = (await tx.get(
        ref("athena_knowledge_review_audit", c.privacyApprovalAuditId)
      )).data();

      if (!p ||
          p.action !== "approve_candidate_privacy" ||
          p.schemaVersion !== 1 ||
          p.reviewerUID !== uid ||
          p.candidateId !== id ||
          p.snapshotId !== c.snapshotId ||
          p.contentHash !== c.contentHash ||
          p.candidateHash !== hash ||
          p.processingApprovalAuditId !== c.processingApprovalAuditId ||
          p.privacyApproved !== true ||
          requireReviewNotes(p.reviewNotes) !== c.privacyReviewNotes) {
        throw new Error("Candidate privacy audit mismatch");
      }

      const source = (await tx.get(
        ref("athena_research_sources", c.sourceId)
      )).data();

      const payload = buildRegistrationPayload({
        candidate: c,
        snapshot: s,
        source,
        task: t
      });

      const knowledgeId = createKnowledgeId(payload.claim.claim);
      const url = new URL(payload.evidence.url);

      if (url.protocol !== "https:" || url.username || url.password) {
        throw new Error("Invalid source URL");
      }

      url.hash = "";
      payload.evidence.url = url.toString();

      const evidenceId = createEvidenceId({
        knowledgeId,
        url: payload.evidence.url,
        excerpt: c.excerpt
      });

      const claimRef = ref("athena_claims", knowledgeId);
      const evidenceRef = ref("athena_evidence", evidenceId);
      const queueRef = ref("athena_learning_queue", knowledgeId);

      const claim = (await tx.get(claimRef)).data();
      const evidence = await tx.get(evidenceRef);
      const queue = (await tx.get(queueRef)).data();
      const verified = await tx.get(ref("athena_knowledge", knowledgeId));

      if (verified.exists) {
        return { status: "requires_reassessment", knowledgeId };
      }

      if (!canAssociateClaim(claim, c.claim) ||
          (claim && (
            claim.knowledgeId !== knowledgeId ||
            claim.cacheEligible !== false ||
            !Number.isSafeInteger(claim.evidenceRevision) ||
            claim.evidenceRevision < 1 ||
            claim.evidenceRevision >= Number.MAX_SAFE_INTEGER
          ))) {
        return { status: "requires_claim_review", knowledgeId };
      }

      if (evidence.exists) {
        return {
          status: "requires_evidence_review",
          knowledgeId,
          evidenceId
        };
      }

      if (queue && (
          !claim ||
          queue.knowledgeId !== knowledgeId ||
          queue.task !== "validate_claim" ||
          !["pending", "awaiting_evidence", "awaiting_approval"].includes(queue.status)
        )) {
        throw new Error("Existing learning task requires review");
      }

      const now = timestamp();
      const a = audit();

      if (!claim) {
        tx.create(claimRef, {
          ...payload.claim,
          knowledgeId,
          evidenceCandidates: [],
          evidenceRevision: 1,
          revision: 1,
          createdAt: now,
          updatedAt: now
        });
      } else {
        tx.update(claimRef, {
          verified: false,
          verificationStatus: "pending",
          classification: "unverified",
          sharedRetrievalAllowed: false,
          cacheEligible: false,
          evidenceAssessment: deleteField(),
          assessedEvidenceRevision: deleteField(),
          evidenceRevision: claim.evidenceRevision + 1,
          updatedAt: now
        });
      }

      tx.create(evidenceRef, {
        ...payload.evidence,
        knowledgeId,
        evidenceId,
        cacheEligible: false,
        registrationAuditId: a.id,
        privacyApprovalAuditId: c.privacyApprovalAuditId,
        processingApprovalAuditId: c.processingApprovalAuditId,
        candidateHash: hash,
        createdAt: now,
        updatedAt: now
      });

      const nextQueue = {
        knowledgeId,
        task: "validate_claim",
        status: "pending",
        attempts: 0,
        createdAt: queue?.createdAt ?? now,
        updatedAt: now
      };

      if (queue) {
        tx.update(queueRef, {
          ...nextQueue,
          assessment: deleteField(),
          assessedEvidenceRevision: deleteField()
        });
      } else {
        tx.create(queueRef, nextQueue);
      }

      tx.create(a, {
        action: "register_research_candidate",
        reviewerUID: uid,
        candidateId: id,
        candidateHash: hash,
        knowledgeId,
        evidenceId,
        snapshotId: s.snapshotId,
        privacyApprovalAuditId: c.privacyApprovalAuditId,
        processingApprovalAuditId: c.processingApprovalAuditId,
        createdAt: now,
        schemaVersion: 1
      });

      tx.update(target, {
        registrationStatus: "registered",
        knowledgeId,
        evidenceId,
        registrationAuditId: a.id,
        registeredBy: uid,
        registeredAt: now,
        updatedAt: now
      });

      return {
        status: "registered",
        knowledgeId,
        evidenceId,
        claimCreated: !claim,
        evidenceCreated: true
      };
    }, { maxAttempts: 1 });
  }

  return {
    getCandidateReview,
    approveCandidatePrivacy,
    registerResearchCandidate,
    readCandidate
  };
}
