
import { getClaimEvidence } from "./evidenceManager.js";

const PRIMARY_SOURCE_TYPES = new Set([
  "primary_research",
  "government_record",
  "official_documentation",
  "direct_observation",
  "historical_record"
]);

export function evaluateEvidence(evidence = []) {
  const reviewed = evidence.filter(item =>
    item.reviewStatus === "approved" &&
    item.authenticityConfirmed === true &&
    item.sourceInspected === true &&
    typeof item.reviewedBy === "string" &&
    item.reviewedBy.trim().length > 0
  );

  const supporting = reviewed.filter(item =>
    item.relation === "supports"
  );

  const contradicting = reviewed.filter(item =>
    item.relation === "contradicts"
  );

  const independentGroups = new Set(
    supporting
      .map(item => item.independenceGroup)
      .filter(group =>
        typeof group === "string" &&
        group.trim().length > 0
      )
  );

  const primarySources = supporting.filter(item =>
    PRIMARY_SOURCE_TYPES.has(item.sourceType)
  );

  const pendingCount = evidence.filter(item =>
    item.reviewStatus === "pending"
  ).length;

  const result = {
    evidenceCount: evidence.length,
    reviewedCount: reviewed.length,
    supportingCount: supporting.length,
    contradictingCount: contradicting.length,
    independentSourceCount: independentGroups.size,
    primarySourceCount: primarySources.length,
    pendingCount,
    evidenceIds: reviewed.map(item => item.evidenceId),
    verified: false,
    eligibleForApproval: false,
    classification: "unverified",
    verificationStatus: "pending",
    reason: "Insufficient reviewed evidence"
  };

  if (contradicting.length > 0) {
    return {
      ...result,
      classification: "disputed",
      verificationStatus: "requires_investigation",
      reason: "Contradictory evidence requires review"
    };
  }

  if (pendingCount > 0) {
    return {
      ...result,
      reason: "Evidence review remains incomplete"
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
      verificationStatus: "awaiting_approval",
      reason: "Independent supporting evidence available"
    };
  }

  if (supporting.length > 0) {
    return {
      ...result,
      classification: "strongly_supported",
      verificationStatus: "requires_more_evidence",
      reason: "Additional independent evidence required"
    };
  }

  return result;
}

export async function validateKnowledge(knowledgeId) {
  const evidence = await getClaimEvidence(
    knowledgeId,
    100
  );

  const assessment = evaluateEvidence(evidence);

  console.log(
    `[KnowledgeValidator] ${knowledgeId}: ` +
    assessment.verificationStatus
  );

  return {
    knowledgeId,
    ...assessment
  };
}
