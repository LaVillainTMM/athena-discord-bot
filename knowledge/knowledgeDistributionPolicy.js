import {MACHINE_ACTOR} from "./reviewedPromotionPolicy.js";

import {
  requireReviewNotes
} from "./knowledgeAuthorizationPolicy.js";

export function sameEvidenceIds(a, b) {

  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    a.length !== b.length ||
    new Set(a).size !== a.length ||
    new Set(b).size !== b.length
  ) {
    return false;
  }

  const expected = new Set(b);

  return a.every(id => expected.has(id));
}

export function validateDistributionRecord(
  record,
  approval
) {

  return Boolean(

    record &&
    approval &&

    record.verified === true &&

    record.verificationStatus === "verified" &&

    record.knowledgeScope === "general" &&

    record.classification ===
      "strongly_supported" &&

    record.revision ===
      approval.expectedKnowledgeRevision &&

    record.evidenceRevision ===
      approval.expectedEvidenceRevision &&

    typeof record.content === "string" &&

    record.content.trim().length > 0 &&

    typeof record.approvalAuditId === "string" &&

    /^[a-zA-Z0-9]{20}$/.test(
      record.approvalAuditId
    ) &&

    Array.isArray(record.evidenceIds) &&

    record.evidenceIds.length >= 2
  );
}

export function validatePromotionAudit(
  record,
  audit
) {

  return Boolean(

    record &&
    audit &&

    audit.action === "promote_knowledge" &&

    audit.schemaVersion === 1 &&

    audit.knowledgeId === record.knowledgeId &&

    audit.reviewerUID === record.approvedBy &&
    (record.approvedBy===MACHINE_ACTOR
      ?record.approvalActor==="machine_reviewed_v1"&&audit.approvalActor==="machine_reviewed_v1"&&
        audit.assessment?.eligibleForApproval===true&&audit.assessment?.independentSourceCount>=2
      :record.approvalActor===undefined&&audit.approvalActor===undefined) &&

    audit.classification ===
      record.classification &&

    audit.revision === record.revision &&

    audit.evidenceRevision ===
      record.evidenceRevision &&

    sameEvidenceIds(
      audit.evidenceIds,
      record.evidenceIds
    ) &&

    Array.isArray(audit.evidenceReviews)
  );
}

export function buildDistributionState(
  record,
  auditId
) {

  if (
    typeof auditId !== "string" ||
    !/^[a-zA-Z0-9]{20}$/.test(auditId)
  ) {
    throw new Error(
      "Valid distribution audit ID required"
    );
  }

  return {

    sharedRetrievalAllowed: true,

    sharingReviewStatus: "approved",

    sharingAuditId: auditId,

    sharedKnowledgeRevision:
      record.revision,

    sharedEvidenceRevision:
      record.evidenceRevision,

    cacheEligible: true,

    syncStatus: "pending"
  };
}

export function buildEvidenceDistributionState(
  evidence,
  record,
  auditId
) {

  return {

    distributionAllowed: true,

    distributionReviewStatus: "approved",

    distributionAuditId: auditId,

    distributedReviewRevision:
      evidence.reviewRevision,

    distributedKnowledgeRevision:
      record.revision,

    distributedEvidenceRevision:
      record.evidenceRevision
  };
}

export function buildRevocationApproval({
  expectedKnowledgeRevision,
  expectedEvidenceRevision,
  reviewNotes
} = {}) {

  if (
    !Number.isSafeInteger(
      expectedKnowledgeRevision
    ) ||

    expectedKnowledgeRevision < 1 ||

    !Number.isSafeInteger(
      expectedEvidenceRevision
    ) ||

    expectedEvidenceRevision < 1
  ) {
    throw new Error(
      "Valid revisions required"
    );
  }

  return {

    expectedKnowledgeRevision,

    expectedEvidenceRevision,

    reviewNotes:
      requireReviewNotes(reviewNotes)
  };
}

export function buildRevokedDistributionState() {

  return {

    sharedRetrievalAllowed: false,

    sharingReviewStatus: "revoked",

    sharingAuditId: null,

    sharedKnowledgeRevision: null,

    sharedEvidenceRevision: null,

    cacheEligible: false,

    syncStatus: "not_eligible"
  };
}
