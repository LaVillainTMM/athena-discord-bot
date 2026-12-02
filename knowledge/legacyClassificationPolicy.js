
import {
  inspectLegacyPrivacy
} from "./legacyReviewPolicy.js";

import {
  requireReviewNotes
} from "./knowledgeAuthorizationPolicy.js";

export function buildLegacyClassification(
  record,
  input = {}
) {

  const {
    decision,
    privacyApproved,
    generalKnowledgeConfirmed,
    reviewNotes
  } = input;

  if (
    !["general", "restricted", "defer"]
      .includes(decision)
  ) {

    throw new Error(
      "Invalid classification decision"
    );
  }

  const notes =
    requireReviewNotes(reviewNotes);

  const privacy =
    inspectLegacyPrivacy(record);

  if (privacy === "invalid_record") {

    throw new Error(
      "Invalid original knowledge record"
    );
  }

  if (decision === "general") {

    if (
      privacy === "explicitly_restricted" ||
      privacy === "user_associated"
    ) {

      throw new Error(
        "Restricted knowledge cannot be promoted"
      );
    }

    if (
      privacyApproved !== true ||
      generalKnowledgeConfirmed !== true
    ) {

      throw new Error(
        "Explicit privacy approval required"
      );
    }
  }

  return {

    classificationDecision: decision,

    classificationReview:
      decision === "defer"
        ? "pending"
        : "approved",

    privacyReview:
      decision === "general"
        ? "approved"
        : decision === "restricted"
          ? "restricted"
          : "pending",

    status:
      decision === "general"
        ? "evidence_preparation_required"
        : decision === "restricted"
          ? "restricted"
          : "triaged",

    reviewNotes: notes,

    verified: false,

    sharedRetrievalAllowed: false,

    cacheEligible: false,

    automaticRetry: false
  };
}
