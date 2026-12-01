import {
  requireReviewNotes
} from "./knowledgeAuthorizationPolicy.js";

export function isSharedKnowledgeAuthorized(
  record
) {

  return Boolean(

    record &&

    record.verified === true &&

    record.verificationStatus === "verified" &&

    record.knowledgeScope === "general" &&

    record.sharedRetrievalAllowed === true &&

    record.sharingReviewStatus === "approved" &&

    typeof record.approvalAuditId === "string" &&

    /^[a-zA-Z0-9]{20}$/.test(
      record.approvalAuditId
    ) &&

    typeof record.sharingAuditId === "string" &&

    /^[a-zA-Z0-9]{20}$/.test(
      record.sharingAuditId
    ) &&

    Number.isSafeInteger(record.revision) &&

    record.revision >= 1 &&

    record.sharedKnowledgeRevision ===
      record.revision &&

    Number.isSafeInteger(
      record.evidenceRevision
    ) &&

    record.evidenceRevision >= 1 &&

    record.sharedEvidenceRevision ===
      record.evidenceRevision
  );
}

export function buildSharingApproval({
  expectedKnowledgeRevision,
  expectedEvidenceRevision,
  generalKnowledgeConfirmed,
  privacyApproved,
  distributionRightsApproved,
  evidenceDistributionApproved,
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
      "Valid knowledge and evidence revisions required"
    );
  }

  if (
    generalKnowledgeConfirmed !== true ||

    privacyApproved !== true ||

    distributionRightsApproved !== true ||

    evidenceDistributionApproved !== true
  ) {

    throw new Error(
      "Complete distribution approval required"
    );
  }

  return {

    expectedKnowledgeRevision,

    expectedEvidenceRevision,

    generalKnowledgeConfirmed: true,

    privacyApproved: true,

    distributionRightsApproved: true,

    evidenceDistributionApproved: true,

    reviewNotes:
      requireReviewNotes(reviewNotes)
  };
}

export function isEvidenceSharingAuthorized(
  evidence,
  record
) {

  if (
    !evidence ||

    !isSharedKnowledgeAuthorized(record)
  ) {
    return false;
  }

  return Boolean(

    evidence.knowledgeId ===
      record.knowledgeId &&

    evidence.knowledgeScope === "general" &&

    evidence.reviewStatus === "approved" &&

    evidence.authenticityConfirmed === true &&

    evidence.sourceInspected === true &&

    evidence.privacyReviewStatus === "approved" &&

    evidence.rightsReviewStatus === "approved" &&

    evidence.distributionReviewStatus ===
      "approved" &&

    evidence.distributionAllowed === true &&

    evidence.distributionAuditId ===
      record.sharingAuditId &&

    Number.isSafeInteger(
      evidence.reviewRevision
    ) &&

    evidence.reviewRevision >= 1 &&

    evidence.distributedReviewRevision ===
      evidence.reviewRevision &&

    evidence.distributedKnowledgeRevision ===
      record.revision &&

    evidence.distributedEvidenceRevision ===
      record.evidenceRevision &&

    Array.isArray(record.evidenceIds) &&

    record.evidenceIds.includes(
      evidence.evidenceId
    )
  );
}
