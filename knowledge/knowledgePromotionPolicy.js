import { isDeepStrictEqual } from "node:util";

import {
  requireReviewNotes
} from "./knowledgeAuthorizationPolicy.js";

export const PROMOTION_CLASSIFICATIONS =
  Object.freeze([
    "strongly_supported"
  ]);

export function buildPromotionApproval({
  classification = "strongly_supported",
  reviewNotes,
  expectedEvidenceRevision,
  evidenceReviewed,
  limitationsReviewed,
  generalKnowledgeConfirmed
} = {}) {

  if (
    !PROMOTION_CLASSIFICATIONS.includes(
      classification
    )
  ) {
    throw new Error(
      "Classification not authorized for promotion"
    );
  }

  if (
    !Number.isSafeInteger(
      expectedEvidenceRevision
    ) ||
    expectedEvidenceRevision < 1
  ) {
    throw new Error(
      "Valid evidence revision required"
    );
  }

  if (
    evidenceReviewed !== true ||
    limitationsReviewed !== true ||
    generalKnowledgeConfirmed !== true
  ) {
    throw new Error(
      "Complete knowledge review required"
    );
  }

  return {

    classification,

    expectedEvidenceRevision,

    reviewNotes:
      requireReviewNotes(reviewNotes),

    evidenceReviewed: true,

    limitationsReviewed: true,

    generalKnowledgeConfirmed: true
  };
}

export function validatePromotionClaim(
  claim,
  approval
) {

  if (!claim || !approval) {
    return false;
  }

  return Boolean(

    claim.verified === false &&

    claim.verificationStatus ===
      "awaiting_approval" &&

    claim.classification ===
      "strongly_supported" &&

    claim.knowledgeScope === "general" &&

    claim.sharedRetrievalAllowed === false &&

    typeof claim.claim === "string" &&

    claim.claim.trim().length > 0 &&

    Number.isSafeInteger(
      claim.evidenceRevision
    ) &&

    claim.evidenceRevision ===
      approval.expectedEvidenceRevision &&

    claim.assessedEvidenceRevision ===
      claim.evidenceRevision &&

    claim.evidenceAssessment
      ?.eligibleForApproval === true
  );
}

export function validateEvidenceReviewAudit(
  evidence,
  audit
) {

  if (!evidence || !audit) {
    return false;
  }

  if (
    audit.action !== "review_evidence" ||

    audit.schemaVersion !== 1 ||

    audit.evidenceId !== evidence.evidenceId ||

    audit.knowledgeId !== evidence.knowledgeId ||

    audit.sourceId !== evidence.sourceId ||

    audit.snapshotId !== evidence.snapshotId ||

    audit.contentHash !== evidence.contentHash ||

    audit.reviewerUID !== evidence.reviewerUID ||

    evidence.reviewedBy !== evidence.reviewerUID ||

    audit.reviewRevision !==
      evidence.reviewRevision
  ) {
    return false;
  }

  const assessment = audit.assessment;

  if (
    !assessment ||
    typeof assessment !== "object"
  ) {
    return false;
  }

  const requiredFields = [

    "reviewStatus",

    "relation",

    "authenticityConfirmed",

    "sourceInspected",

    "independenceConfirmed",

    "independenceGroup",

    "reviewNotes",

    "sharedRetrievalAllowed",

    "reviewSchemaVersion"
  ];

  if (
    !requiredFields.every(
      field =>
        Object.hasOwn(assessment, field)
    )
  ) {
    return false;
  }

  if (evidence.reviewStatus === "approved") {

    const approvedFields = [

      "sourceType",

      "privacyReviewStatus",

      "rightsReviewStatus",

      "researchOrigin",

      "independenceNotes",

      "methodologyNotes",

      "limitations"
    ];

    if (
      !approvedFields.every(
        field =>
          Object.hasOwn(assessment, field)
      )
    ) {
      return false;
    }
  }

  return Object.entries(assessment)
    .every(([field, value]) =>
      isDeepStrictEqual(
        evidence[field],
        value
      )
    );
}

export function buildPromotionState() {

  return {

    verified: true,

    verificationStatus: "verified",

    knowledgeScope: "general",

    sharedRetrievalAllowed: false,

    cacheEligible: false,

    syncStatus: "not_eligible",

    sharingReviewStatus: "pending",

    revision: 1,

    schemaVersion: 1
  };
}
