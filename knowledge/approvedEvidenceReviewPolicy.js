import { reconstructReview } from "./approvedCorroborationPolicy.js";
import { createHash } from "node:crypto";
import { createApprovedClaimRegistration } from "./approvedClaimRegistrationPolicy.js";
import { buildRegistrationPayload, requireRegistrationId } from "./claimRegistrationPolicy.js";
import { buildEvidenceReview, validateEvidenceProvenance } from "./evidenceReviewPolicy.js";

import { requireReviewNotes } from "./knowledgeAuthorizationPolicy.js";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const auditId = value => typeof value === "string" && /^[A-Za-z0-9]{20}$/.test(value);

export function createApprovedEvidenceReview(deps) {
  const { firestore, authorize, enabled, timestamp, deleteField,
    createKnowledgeId, createEvidenceId } = deps;
  const { readCandidate } = createApprovedClaimRegistration(deps);
  const ref = (collection, id) => firestore.collection(collection).doc(id);
  const audits = "athena_knowledge_review_audit";
  const read = async (tx, collection, id) => (await tx.get(ref(collection, id))).data();

  async function reviewer(token) {
    if (!enabled()) throw new Error("Evidence review disabled");
    const r = await authorize(token, "review_evidence");
    if (typeof r?.uid !== "string" || !r.uid || r.action !== "review_evidence") {
      throw new Error("Reviewer denied");
    }
    return r.uid;
  }

  async function readPending(tx, id, allowReviewed = false) {
    if (!enabled()) throw new Error("Evidence review disabled");
    const e = await read(tx, "athena_evidence", requireRegistrationId(id));
    const reviewed = e?.reviewStatus !== "pending";

    if (
        !e ||
        e.evidenceId !== id ||
        (!allowReviewed && reviewed) ||

        (!reviewed && (
          e.reviewRevision !== undefined ||
          e.reviewAuditId !== undefined ||
          e.reviewedEvidenceHash !== undefined
        )) ||

        e.cacheEligible !== false ||
        e.sharedRetrievalAllowed !== false ||
        !auditId(e.registrationAuditId) ||
        !auditId(e.privacyApprovalAuditId)
    ) {
      throw new Error("Evidence not eligible for initial review");
    }

    const candidateId = requireRegistrationId(e.candidateId);
    const owner = (await read(tx, "athena_claim_candidates", candidateId))?.submittedBy;

    if (typeof owner !== "string" || !owner) {
      throw new Error("Candidate owner missing");
    }

    const { c, s, t, hash: candidateHash } =
      await readCandidate(tx, candidateId, owner, "registered");

    const privacy = await read(tx, audits, e.privacyApprovalAuditId);
    const registration = await read(tx, audits, e.registrationAuditId);

    const matches = (record, expected) =>
      record && Object.entries(expected).every(([k,v]) => record[k] === v);

    const linkage = {
      reviewerUID: owner, candidateId, candidateHash,
      snapshotId: s.snapshotId,
      processingApprovalAuditId: c.processingApprovalAuditId,
      schemaVersion: 1
    };

    if (!matches(c, {
      registeredBy: owner, privacyApprovedBy: owner, privacyReviewerUID: owner,
      privacyReviewStatus: "approved", approvedCandidateHash: candidateHash,
      registrationAuditId: e.registrationAuditId,
      privacyApprovalAuditId: e.privacyApprovalAuditId
    }) || e.processingApprovalAuditId !== c.processingApprovalAuditId ||
      e.candidateHash !== candidateHash ||
      !matches(privacy, {
        ...linkage, action: "approve_candidate_privacy",
        contentHash: s.contentHash, privacyApproved: true,
        reviewNotes: c.privacyReviewNotes
      }) ||
      requireReviewNotes(privacy.reviewNotes) !== c.privacyReviewNotes ||
      !matches(registration, {
        ...linkage, action: "register_research_candidate",
        knowledgeId: e.knowledgeId, evidenceId: id,
        privacyApprovalAuditId: e.privacyApprovalAuditId
      })) {

      throw new Error("Registration audit mismatch");
    }

    const knowledgeId = requireRegistrationId(e.knowledgeId);

    const claim = await read(tx, "athena_claims", knowledgeId);
    const queue = await read(tx, "athena_learning_queue", knowledgeId);
    const source = await read(tx, "athena_research_sources", requireRegistrationId(e.sourceId));

    if ((await tx.get(ref("athena_knowledge", knowledgeId))).exists) {
      throw new Error("Requires reassessment");
    }

    if (!claim || claim.verified !== false ||
        claim.sharedRetrievalAllowed !== false ||
        claim.cacheEligible !== false ||
        !Number.isSafeInteger(claim.evidenceRevision) ||
        claim.evidenceRevision < 1 ||
        claim.evidenceRevision >= Number.MAX_SAFE_INTEGER ||
        !queue || queue.knowledgeId !== knowledgeId ||
        queue.task !== "validate_claim" ||
        !["pending", "awaiting_evidence", "awaiting_approval"].includes(queue.status) ||
        !validateEvidenceProvenance({
          evidence: e, candidate: c, snapshot: s, claim, source
        })) {

      throw new Error("Evidence provenance or learning state mismatch");
    }

    const payload = buildRegistrationPayload({
      candidate: c, snapshot: s, source, task: t
    });

    const url = new URL(payload.evidence.url);
    url.hash = "";
    payload.evidence.url = url.toString();

    let revision = claim.evidenceRevision;
    let expected = payload.evidence;

    if (reviewed) {

      if (!auditId(e.reviewAuditId)) {
        throw new Error("Missing review audit");
      }

      const audit = await read(tx, audits, e.reviewAuditId);

      const assessment = reconstructReview(e, audit, claim);

      revision = audit.claimEvidenceRevisionAtReview;

      expected = {
        ...expected,
        ...assessment,
        reviewedBy: e.reviewerUID,
        reviewedAt: audit.createdAt
      };
    }

    // Reviewed timestamps are checked separately
    // by reconstructReview.

    const { reviewedAt, ...fields } = expected;

    if (
        !matches(e, fields) ||
        (!reviewed && e.reviewedAt !== null) ||

        createKnowledgeId(claim.claim) !== knowledgeId ||

        createEvidenceId({
          knowledgeId,
          url: e.url,
          excerpt: e.excerpt
        }) !== id
    ) {

      throw new Error("Evidence content changed");
    }

    const evidenceHash = hash([
      id,
      knowledgeId,
      candidateHash,
      e.registrationAuditId,
      e.privacyApprovalAuditId,
      e.processingApprovalAuditId,
      payload.evidence,
      claim.claim,
      revision
    ]);

    if (reviewed && evidenceHash !== e.reviewedEvidenceHash) {
      throw new Error("Reviewed evidence hash mismatch");
    }

    return { e, claim, evidenceHash };
  }

  async function getEvidenceReview(id, token) {
    await reviewer(token);

    return firestore.runTransaction(async tx => {
      const { e, claim, evidenceHash } = await readPending(tx, id);

      return {
        evidenceId: id, evidenceHash,
        knowledgeId: e.knowledgeId, claim: claim.claim,
        excerpt: e.excerpt, title: e.title,
        url: e.url, publisher: e.publisher,
        proposedRelation: e.proposedRelation,
        evidenceRevision: claim.evidenceRevision
      };

    }, { maxAttempts: 1 });
  }

  async function reviewKnowledgeEvidence(id, review, token) {
    const uid = await reviewer(token);
    const assessment = buildEvidenceReview(review);

    requireRegistrationId(review?.expectedEvidenceHash);

    return firestore.runTransaction(async tx => {
      const { e, claim, evidenceHash } = await readPending(tx, id);

      if (review.expectedEvidenceHash !== evidenceHash) {
        throw new Error("Evidence changed since review");
      }

      const audit = firestore.collection(audits).doc();
      const now = timestamp();

      tx.create(audit, {
        action: "review_evidence", schemaVersion: 1, reviewerUID: uid,
        knowledgeId: e.knowledgeId, evidenceId: id,
        sourceId: e.sourceId, snapshotId: e.snapshotId,
        contentHash: e.contentHash, candidateHash: e.candidateHash,
        evidenceHash,
        registrationAuditId: e.registrationAuditId,
        privacyApprovalAuditId: e.privacyApprovalAuditId,
        processingApprovalAuditId: e.processingApprovalAuditId,
        previousReviewStatus: "pending",
        previousReviewRevision: 0,
        reviewRevision: 1,
        claimEvidenceRevisionAtReview: claim.evidenceRevision,
        assessment, createdAt: now
      });

      tx.update(ref("athena_evidence", id), {
        ...assessment, reviewedBy: uid, reviewerUID: uid,
        reviewedAt: now, reviewRevision: 1,
        reviewAuditId: audit.id, reviewedEvidenceHash: evidenceHash,
        cacheEligible: false, updatedAt: now
      });

      tx.update(ref("athena_claims", e.knowledgeId), {
        verified: false, verificationStatus: "pending",
        classification: "unverified",
        sharedRetrievalAllowed: false, cacheEligible: false,
        evidenceRevision: claim.evidenceRevision + 1,
        evidenceAssessment: deleteField(),
        assessedEvidenceRevision: deleteField(),
        updatedAt: now
      });

      tx.update(ref("athena_learning_queue", e.knowledgeId), {
        status: "pending", attempts: 0,
        assessment: deleteField(),
        assessedEvidenceRevision: deleteField(),
        updatedAt: now
      });

      return {
        status: assessment.reviewStatus,
        knowledgeId: e.knowledgeId, evidenceId: id,
        reviewRevision: 1, auditId: audit.id,
        validationQueued: true
      };

    }, { maxAttempts: 1 });
  }

  return {
    getEvidenceReview,
    reviewKnowledgeEvidence,

    readAssessmentEvidence: async (tx, id) =>
      (await readPending(tx, id, true)).e
  };
}
