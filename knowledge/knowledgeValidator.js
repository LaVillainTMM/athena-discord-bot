import {
  getClaimEvidence
} from "./evidenceManager.js";

const PRIMARY_SOURCE_TYPES = new Set([
  "primary_research",
  "government_record",
  "official_documentation",
  "direct_observation",
  "historical_record"
]);

function isReviewedEvidence(item) {

  return Boolean(

    item &&

    item.reviewStatus === "approved" &&

    item.authenticityConfirmed === true &&

    item.sourceInspected === true &&

    item.privacyReviewStatus === "approved" &&

    item.rightsReviewStatus === "approved" &&

    item.reviewSchemaVersion === 1 &&

    typeof item.reviewedBy === "string" &&

    item.reviewedBy.length > 0 &&

    item.reviewerUID === item.reviewedBy &&

    typeof item.reviewAuditId === "string" &&

    item.reviewAuditId.length > 0 &&

    Number.isSafeInteger(
      item.reviewRevision
    ) &&

    item.reviewRevision >= 1 &&

    ["supports", "contradicts",
      "contextual", "inconclusive"]
      .includes(item.relation)
  );
}

export function evaluateEvidence(
  evidence = []
) {

  const reviewed =
    evidence.filter(isReviewedEvidence);

  const supporting =
    reviewed.filter(item =>

      item.relation === "supports" &&

      item.independenceConfirmed === true &&

      typeof item.independenceGroup ===
        "string" &&

      /^[a-f0-9]{64}$/.test(
        item.independenceGroup
      )
    );

  const contradicting =
    reviewed.filter(item =>
      item.relation === "contradicts"
    );

  const independentGroups = new Set(
    supporting.map(
      item => item.independenceGroup
    )
  );

  const primarySources =
    supporting.filter(item =>
      PRIMARY_SOURCE_TYPES.has(
        item.sourceType
      )
    );

  const pendingCount =
    evidence.filter(item =>

      !item ||

      (
        item.reviewStatus !== "rejected" &&

        !isReviewedEvidence(item)
      ) ||

      (
        item.relation === "supports" &&

        item.reviewStatus === "approved" &&

        !supporting.includes(item)
      )
    ).length;

  const result = {

    evidenceCount: evidence.length,

    reviewedCount: reviewed.length,

    supportingCount: supporting.length,

    contradictingCount:
      contradicting.length,

    independentSourceCount:
      independentGroups.size,

    primarySourceCount:
      primarySources.length,

    pendingCount,

    evidenceIds:
      reviewed.map(item => item.evidenceId),

    verified: false,

    eligibleForApproval: false,

    classification: "unverified",

    verificationStatus: "pending",

    reason:
      "Insufficient reviewed evidence"
  };

  if (contradicting.length > 0) {

    return {

      ...result,

      classification: "disputed",

      verificationStatus:
        "requires_investigation",

      reason:
        "Contradictory evidence requires review"
    };
  }

  if (pendingCount > 0) {

    return {

      ...result,

      reason:
        "Evidence investigation remains incomplete"
    };
  }

  if (
    independentGroups.size >= 2 &&

    primarySources.length >= 1
  ) {

    return {

      ...result,

      eligibleForApproval: true,

      classification: "strongly_supported",

      verificationStatus:
        "awaiting_approval",

      reason:
        "Independent supporting evidence available"
    };
  }

  if (supporting.length > 0) {

    return {

      ...result,

      classification: "unverified",

      verificationStatus:
        "requires_more_evidence",

      reason:
        "Additional independent evidence required"
    };
  }

  return result;
}

export async function validateKnowledge(
  knowledgeId
) {

  const evidence =
    await getClaimEvidence(
      knowledgeId,
      100
    );

  if (evidence.length >= 100) {

    return {

      knowledgeId,

      verified: false,

      eligibleForApproval: false,

      classification: "unverified",

      verificationStatus:
        "requires_manual_review",

      reason:
        "Evidence retrieval limit reached"
    };
  }

  const assessment =
    evaluateEvidence(evidence);

  console.log(
    `[KnowledgeValidator] ${knowledgeId}: ` +
    assessment.verificationStatus
  );

  return {
    knowledgeId,
    ...assessment
  };
}
