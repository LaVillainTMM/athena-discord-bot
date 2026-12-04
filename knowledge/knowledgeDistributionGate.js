import {

  isSharedKnowledgeAuthorized,

  isEvidenceSharingAuthorized

} from "./knowledgeSharingPolicy.js";

import {

  validatePromotionAudit,

  sameEvidenceIds

} from "./knowledgeDistributionPolicy.js";

function decision(authorized, reason) {

  return Object.freeze({

    authorized,

    reason,

    automaticRetry: false

  });
}

export function evaluateDistributionAuthorization({

  knowledgeId,

  record,

  promotionAudit,

  sharingAudit,

  evidenceRecords

} = {}) {

  if (
    typeof knowledgeId !== "string" ||
    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {

    return decision(
      false,
      "invalid_knowledge_identity"
    );
  }

  if (!record) {

    return decision(
      false,
      "knowledge_missing"
    );
  }

  if (record.knowledgeId !== knowledgeId) {

    return decision(
      false,
      "knowledge_identity_mismatch"
    );
  }

  if (!isSharedKnowledgeAuthorized(record)) {

    return decision(
      false,
      "sharing_not_authorized"
    );
  }

  if (
    !validatePromotionAudit(
      record,
      promotionAudit
    )
  ) {

    return decision(
      false,
      "promotion_audit_invalid"
    );
  }

  if (
    !sharingAudit ||

    sharingAudit.action !==
      "authorize_knowledge_sharing" ||

    sharingAudit.knowledgeId !== knowledgeId ||

    sharingAudit.promotionAuditId !==
      record.approvalAuditId ||

    sharingAudit.revision !==
      record.revision ||

    sharingAudit.evidenceRevision !==
      record.evidenceRevision ||

    sharingAudit.approval?.privacyApproved !== true ||

    sharingAudit.approval?.distributionRightsApproved !== true ||

    sharingAudit.approval?.generalKnowledgeConfirmed !== true ||

    sharingAudit.approval?.evidenceDistributionApproved !== true
  ) {

    return decision(
      false,
      "sharing_audit_invalid"
    );
  }

  if (
    !Array.isArray(record.evidenceIds) ||

    record.evidenceIds.length < 2 ||

    record.evidenceIds.length > 20 ||

    record.evidenceIds.some(
      id =>
        typeof id !== "string" ||
        !/^[a-f0-9]{64}$/.test(id)
    ) ||

    new Set(record.evidenceIds).size !==
      record.evidenceIds.length
  ) {

    return decision(
      false,
      "evidence_identity_invalid"
    );
  }

  if (
    !Array.isArray(evidenceRecords) ||

    evidenceRecords.length !==
      record.evidenceIds.length ||

    !sameEvidenceIds(

      evidenceRecords.map(
        evidence => evidence?.evidenceId
      ),

      record.evidenceIds

    )
  ) {

    return decision(
      false,
      "evidence_set_mismatch"
    );
  }

  for (const evidence of evidenceRecords) {

    if (
      !isEvidenceSharingAuthorized(
        evidence,
        record
      )
    ) {

      return decision(
        false,
        "evidence_distribution_not_authorized"
      );
    }
  }

  return decision(
    true,
    "distribution_authorized"
  );
}