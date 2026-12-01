
import { createHash } from "node:crypto";

import {
  requireReviewNotes
} from "./knowledgeAuthorizationPolicy.js";

import {
  validateCandidateProvenance
} from "./claimRegistrationPolicy.js";

export const REVIEW_SOURCE_TYPES = Object.freeze([
  "primary_research",
  "peer_reviewed_research",
  "government_record",
  "official_documentation",
  "academic_publication",
  "direct_observation",
  "historical_record",
  "secondary_source",
  "news_report",
  "user_statement",
  "unknown"
]);

export const REVIEW_RELATIONS = Object.freeze([
  "supports",
  "contradicts",
  "contextual",
  "inconclusive"
]);

export const REVIEW_DECISIONS = Object.freeze([
  "approved",
  "rejected",
  "requires_investigation"
]);

function requireText(value, name, max = 4000) {

  if (
    typeof value !== "string" ||
    value.trim().length < 10 ||
    value.length > max
  ) {
    throw new Error(`Invalid ${name}`);
  }

  return value.trim();
}

export function createIndependenceGroup(
  researchOrigin
) {

  const origin = requireText(
    researchOrigin,
    "research origin",
    1000
  )
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ");

  return createHash("sha256")
    .update(origin)
    .digest("hex");
}

export function buildEvidenceReview({
  decision,
  relation,
  sourceType,
  authenticityConfirmed,
  sourceInspected,
  privacyApproved,
  rightsApproved,
  researchOrigin,
  independenceConfirmed,
  independenceNotes,
  methodologyNotes,
  limitations,
  reviewNotes
} = {}) {

  if (!REVIEW_DECISIONS.includes(decision)) {
    throw new Error("Invalid review decision");
  }

  const notes =
    requireReviewNotes(reviewNotes);

  if (decision !== "approved") {

    return {
      reviewStatus: decision,
      relation: "inconclusive",
      authenticityConfirmed: false,
      sourceInspected: false,
      independenceConfirmed: false,
      independenceGroup: null,
      sharedRetrievalAllowed: false,
      reviewNotes: notes,
      reviewSchemaVersion: 1
    };
  }

  if (!REVIEW_RELATIONS.includes(relation)) {
    throw new Error("Invalid evidence relation");
  }

  if (
    !REVIEW_SOURCE_TYPES.includes(sourceType) ||
    sourceType === "unknown"
  ) {
    throw new Error("Source type review required");
  }

  if (
    authenticityConfirmed !== true ||
    sourceInspected !== true ||
    privacyApproved !== true ||
    rightsApproved !== true
  ) {
    throw new Error(
      "Complete evidence inspection required"
    );
  }

  if (
    relation === "supports" &&
    independenceConfirmed !== true
  ) {
    throw new Error(
      "Supporting evidence independence must be reviewed"
    );
  }

  const origin = requireText(
    researchOrigin,
    "research origin",
    1000
  );

  return {

    reviewStatus: "approved",

    relation,

    sourceType,

    authenticityConfirmed: true,

    sourceInspected: true,

    privacyReviewStatus: "approved",

    rightsReviewStatus: "approved",

    independenceConfirmed:
      independenceConfirmed === true,

    independenceGroup:
      createIndependenceGroup(origin),

    researchOrigin: origin,

    independenceNotes:
      requireText(
        independenceNotes,
        "independence notes"
      ),

    methodologyNotes:
      requireText(
        methodologyNotes,
        "methodology notes"
      ),

    limitations:
      requireText(
        limitations,
        "research limitations"
      ),

    reviewNotes: notes,

    // D4 will authorize shared retrieval.

    sharedRetrievalAllowed: false,

    reviewSchemaVersion: 1
  };
}

export function validateEvidenceProvenance({
  evidence,
  candidate,
  snapshot,
  claim,
  source
} = {}) {

  if (
    !evidence ||
    !candidate ||
    !snapshot ||
    !claim ||
    !source
  ) {
    return false;
  }

  if (
    !validateCandidateProvenance(
      candidate,
      snapshot
    )
  ) {
    return false;
  }

  try {

    const url = new URL(source.url);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      return false;
    }

    url.hash = "";

    return (

      evidence.knowledgeId ===
        claim.knowledgeId &&

      evidence.evidenceId ===
        candidate.evidenceId &&

      candidate.knowledgeId ===
        claim.knowledgeId &&

      candidate.registrationStatus ===
        "registered" &&

      evidence.candidateId ===
        candidate.candidateId &&

      evidence.sourceId ===
        source.sourceId &&

      evidence.sourceId ===
        candidate.sourceId &&

      evidence.snapshotId ===
        snapshot.snapshotId &&

      evidence.contentHash ===
        snapshot.contentHash &&

      evidence.excerpt ===
        candidate.excerpt &&

      evidence.excerptStart ===
        candidate.excerptStart &&

      evidence.excerptEnd ===
        candidate.excerptEnd &&

      evidence.url === url.toString() &&

      claim.claim === candidate.claim &&

      claim.knowledgeScope === "general" &&

      evidence.knowledgeScope === "general" &&

      snapshot.approvedContentHash ===
        snapshot.contentHash &&

      snapshot.authenticityConfirmed === true &&

      snapshot.aiProcessingAllowed === true &&

      snapshot.privacyReviewStatus ===
        "approved" &&

      snapshot.rightsReviewStatus ===
        "approved" &&

      candidate.privacyReviewStatus ===
        "approved" &&

      typeof snapshot.processingReviewerUID ===
        "string" &&

      snapshot.processingReviewerUID.length > 0 &&

      typeof candidate.privacyReviewerUID ===
        "string" &&

      candidate.privacyReviewerUID.length > 0
    );

  } catch {
    return false;
  }
}
