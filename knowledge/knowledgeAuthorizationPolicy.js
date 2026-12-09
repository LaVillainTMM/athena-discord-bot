export const REVIEW_ACTIONS = Object.freeze([
  "view_legacy_review",
  "view_gap_review",
    "classify_legacy_knowledge",
  "discover_research_sources",
  "approve_research_proposal",
  "extract_source_claims",
  "register_source_snapshot",
  "approve_source_processing",

  "register_research_candidate",
  "approve_candidate_privacy",

  "review_evidence",

  "promote_knowledge",

  "reassess_knowledge",

  "authorize_knowledge_sharing",

  "revoke_knowledge_sharing"
]);

export function parseAuthorizedUIDs(value) {

  return new Set(
    String(value || "")
      .split(",")
      .map(uid => uid.trim())
      .filter(Boolean)
  );
}

export function isAuthorizedReviewer(
  identity,
  allowedUIDs
) {

  return Boolean(
    identity &&

    typeof identity.uid === "string" &&

    identity.uid.length > 0 &&

    identity.email_verified === true &&

    identity.athenaKnowledgeAdmin === true &&

    allowedUIDs instanceof Set &&

    allowedUIDs.has(identity.uid)
  );
}

export function validateReviewAction(action) {

  if (!REVIEW_ACTIONS.includes(action)) {

    throw new Error(
      "Invalid knowledge review action"
    );
  }

  return action;
}

export function requireReviewNotes(value) {

  if (
    typeof value !== "string" ||

    value.trim().length < 20 ||

    value.length > 10000
  ) {

    throw new Error(
      "Review notes must contain 20–10000 characters"
    );
  }

  return value.trim();
}

export function buildSourceApproval({
  authenticityConfirmed,
  privacyApproved,
  rightsApproved,
  externalAIProcessingApproved,
  reviewNotes
} = {}) {

  if (
    authenticityConfirmed !== true ||

    privacyApproved !== true ||

    rightsApproved !== true ||

    externalAIProcessingApproved !== true
  ) {

    throw new Error(
      "All source processing reviews are required"
    );
  }

  return {

    authenticityConfirmed: true,

    privacyReviewStatus: "approved",

    rightsReviewStatus: "approved",

    aiProcessingAllowed: true,

    processingReviewNotes:
      requireReviewNotes(reviewNotes),

    // Processing approval is not factual approval.

    verified: false,

    sourceInspected: false,

    sharedRetrievalAllowed: false
  };
}

export function buildCandidatePrivacyApproval({
  privacyApproved,
  reviewNotes
} = {}) {

  if (privacyApproved !== true) {

    throw new Error(
      "Candidate privacy approval required"
    );
  }

  return {

    privacyReviewStatus: "approved",

    privacyReviewNotes:
      requireReviewNotes(reviewNotes),

    verified: false,

    sharedRetrievalAllowed: false
  };
}
