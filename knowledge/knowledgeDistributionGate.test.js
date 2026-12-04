import assert from "node:assert/strict";

import { test } from "node:test";

import {

  evaluateDistributionAuthorization

} from "./knowledgeDistributionGate.js";

const ID = "a".repeat(64);

const EVIDENCE_IDS = [

  "b".repeat(64),

  "c".repeat(64)

];

function fixture() {

  const record = {

    knowledgeId: ID,

    verified: true,

    verificationStatus: "verified",

    knowledgeScope: "general",

    classification: "strongly_supported",

    approvedBy: "synthetic-reviewer",

    sharedRetrievalAllowed: true,

    sharingReviewStatus: "approved",

    approvalAuditId: "d".repeat(20),

    sharingAuditId: "e".repeat(20),

    revision: 3,

    evidenceRevision: 5,

    sharedKnowledgeRevision: 3,

    sharedEvidenceRevision: 5,

    evidenceIds: [...EVIDENCE_IDS]

  };

  const promotionAudit = {

    action: "promote_knowledge",

    schemaVersion: 1,

    knowledgeId: ID,

    reviewerUID: record.approvedBy,

    classification: record.classification,

    revision: 3,

    evidenceRevision: 5,

    evidenceIds: [...EVIDENCE_IDS],

    evidenceReviews: []

  };

  const sharingAudit = {

    action: "authorize_knowledge_sharing",

    knowledgeId: ID,

    promotionAuditId: record.approvalAuditId,

    revision: 3,

    evidenceRevision: 5,

    approval: {

      privacyApproved: true,

      distributionRightsApproved: true,

      generalKnowledgeConfirmed: true,

      evidenceDistributionApproved: true

    }
  };

  const evidenceRecords =
    EVIDENCE_IDS.map(evidenceId => ({

      evidenceId,

      knowledgeId: ID,

      knowledgeScope: "general",

      reviewStatus: "approved",

      authenticityConfirmed: true,

      sourceInspected: true,

      privacyReviewStatus: "approved",

      rightsReviewStatus: "approved",

      distributionReviewStatus: "approved",

      distributionAllowed: true,

      distributionAuditId: record.sharingAuditId,

      reviewRevision: 2,

      distributedReviewRevision: 2,

      distributedKnowledgeRevision: 3,

      distributedEvidenceRevision: 5

    }));

  return {

    knowledgeId: ID,

    record,

    promotionAudit,

    sharingAudit,

    evidenceRecords

  };
}

test("authorized distribution passes", () => {

  const result =
    evaluateDistributionAuthorization(fixture());

  assert.equal(result.authorized, true);

  assert.equal(result.automaticRetry, false);
});

const rejected = [

  [
    "invalid knowledge ID",
    f => { f.knowledgeId = "invalid"; },
    "invalid_knowledge_identity"
  ],

  [
    "missing knowledge",
    f => { f.record = null; },
    "knowledge_missing"
  ],

  [
    "identity mismatch",
    f => {
      f.record.knowledgeId = "f".repeat(64);
    },
    "knowledge_identity_mismatch"
  ],

  [
    "private knowledge",
    f => {
      f.record.knowledgeScope = "private";
    },
    "sharing_not_authorized"
  ],

  [
    "revoked sharing",
    f => {
      f.record.sharedRetrievalAllowed = false;
    },
    "sharing_not_authorized"
  ],

  [
    "missing promotion audit",
    f => { f.promotionAudit = null; },
    "promotion_audit_invalid"
  ],

  [
    "promotion revision mismatch",
    f => { f.promotionAudit.revision = 2; },
    "promotion_audit_invalid"
  ],

  [
    "missing sharing audit",
    f => { f.sharingAudit = null; },
    "sharing_audit_invalid"
  ],

  [
    "sharing revision mismatch",
    f => {
      f.sharingAudit.evidenceRevision = 4;
    },
    "sharing_audit_invalid"
  ],

  [
    "privacy approval missing",
    f => {
      f.sharingAudit.approval.privacyApproved = false;
    },
    "sharing_audit_invalid"
  ],

  [
    "distribution rights missing",
    f => {
      f.sharingAudit.approval.distributionRightsApproved = false;
    },
    "sharing_audit_invalid"
  ],

  [
    "evidence record missing",
    f => { f.evidenceRecords.pop(); },
    "evidence_set_mismatch"
  ],

  [
    "duplicate evidence record",
    f => {
      f.evidenceRecords[1] = f.evidenceRecords[0];
    },
    "evidence_set_mismatch"
  ],

  [
    "evidence sharing revoked",
    f => {
      f.evidenceRecords[0].distributionAllowed = false;
    },
    "evidence_distribution_not_authorized"
  ],

  [
    "evidence revision mismatch",
    f => {
      f.evidenceRecords[0].reviewRevision = 3;
    },
    "evidence_distribution_not_authorized"
  ],

  [
    "evidence audit mismatch",
    f => {
      f.evidenceRecords[0].distributionAuditId =
        "z".repeat(20);
    },
    "evidence_distribution_not_authorized"
  ],

  [
    "restricted evidence",
    f => {
      f.evidenceRecords[0].knowledgeScope =
        "restricted";
    },
    "evidence_distribution_not_authorized"
  ]

];

for (const [name, modify, reason] of rejected) {

  test(name, () => {

    const data = fixture();

    modify(data);

    const result =
      evaluateDistributionAuthorization(data);

    assert.equal(result.authorized, false);

    assert.equal(result.reason, reason);

    assert.equal(result.automaticRetry, false);

  });
}

test("authorization decision is immutable", () => {

  const result =
    evaluateDistributionAuthorization(fixture());

  assert.equal(Object.isFrozen(result), true);
});