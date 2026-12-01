import {
  buildClaimCandidate,
  validateSourceSnapshot
} from "./evidenceInspectionPolicy.js";

import {
  classifyNewClaim
} from "./knowledgeClassifier.js";

export function requireRegistrationId(value) {

  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{64}$/.test(value)
  ) {
    throw new Error("Invalid registration ID");
  }

  return value;
}

export function validateCandidateProvenance(
  candidate,
  snapshot
) {

  if (
    !candidate ||
    !validateSourceSnapshot(snapshot)
  ) {
    return false;
  }

  try {

    const rebuilt = buildClaimCandidate(
      snapshot,
      {
        claim: candidate.claim,
        excerpt: candidate.excerpt,
        proposedRelation:
          candidate.proposedRelation
      }
    );

    return (
      rebuilt.candidateId ===
        candidate.candidateId &&

      rebuilt.sourceId ===
        candidate.sourceId &&

      rebuilt.snapshotId ===
        candidate.snapshotId &&

      rebuilt.contentHash ===
        candidate.contentHash &&

      rebuilt.excerptStart ===
        candidate.excerptStart &&

      rebuilt.excerptEnd ===
        candidate.excerptEnd &&

      candidate.verified === false &&

      candidate.reviewStatus === "pending" &&

      candidate.sharedRetrievalAllowed === false
    );

  } catch {
    return false;
  }
}

export function canAssociateClaim(
  existing,
  proposedClaim
) {

  if (!existing) {
    return true;
  }

  if (
    existing.verified !== false ||

    existing.verificationStatus === "verified"
  ) {
    return false;
  }

  if (
    existing.knowledgeScope !== "general" ||

    existing.sharedRetrievalAllowed !== false
  ) {
    return false;
  }

  if (
    typeof existing.claim !== "string" ||

    typeof proposedClaim !== "string"
  ) {
    return false;
  }

  // Conservative matching preserves case,
  // units, punctuation and qualifications.

  return (
    existing.claim.trim() ===
      proposedClaim.trim()
  );
}

export function buildRegistrationPayload({
  candidate,
  snapshot,
  source,
  task
} = {}) {

  if (
    !validateCandidateProvenance(
      candidate,
      snapshot
    )
  ) {
    throw new Error(
      "Candidate provenance failed"
    );
  }

  if (
    !source ||

    source.sourceId !== candidate.sourceId
  ) {
    throw new Error(
      "Research source mismatch"
    );
  }

  if (
    !task ||

    task.knowledgeScope !== "general" ||

    task.status !==
      "awaiting_source_inspection" ||

    !Array.isArray(
      task.discoveredSourceIds
    ) ||

    !task.discoveredSourceIds.includes(
      source.sourceId
    )
  ) {
    throw new Error(
      "Research task not eligible"
    );
  }

  if (
    snapshot.privacyReviewStatus !== "approved" ||

    snapshot.rightsReviewStatus !== "approved" ||

    snapshot.aiProcessingAllowed !== true
  ) {
    throw new Error(
      "Source processing approval required"
    );
  }

  if (
    candidate.privacyReviewStatus !== "approved"
  ) {
    throw new Error(
      "Candidate privacy approval required"
    );
  }

  const classification = classifyNewClaim({
    subject: task.subject,

    category: "Research",

    concepts: []
  });

  return {

    claim: {

      title:
        candidate.claim.slice(0, 250),

      claim: candidate.claim,

      ...classification,

      source: source.url,

      knowledgeScope: "general",

      sharedRetrievalAllowed: false,

      cacheEligible: false,

      verified: false,

      verificationStatus: "pending",

      classification: "unverified",

      schemaVersion: 1
    },

    evidence: {

      title:
        String(source.title || "")
          .slice(0, 500),

      publisher:
        String(source.publisher || "")
          .slice(0, 250),

      url: source.url,

      excerpt: candidate.excerpt,

      sourceType: "unknown",

      publishedAt: source.publishedYear
        ? String(source.publishedYear)
        : null,

      sourceId: source.sourceId,

      snapshotId: snapshot.snapshotId,

      contentHash: snapshot.contentHash,

      candidateId: candidate.candidateId,

      excerptStart: candidate.excerptStart,

      excerptEnd: candidate.excerptEnd,

      proposedRelation:
        candidate.proposedRelation,

      relation: "inconclusive",

      reviewStatus: "pending",

      authenticityConfirmed: false,

      sourceInspected: false,

      independenceGroup: null,

      reviewNotes: null,

      reviewedBy: null,

      reviewedAt: null,

      knowledgeScope: "general",

      sharedRetrievalAllowed: false,

      schemaVersion: 1
    }
  };
}
