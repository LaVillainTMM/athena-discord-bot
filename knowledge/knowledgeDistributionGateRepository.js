import {
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  isSharedKnowledgeAuthorized
} from "./knowledgeSharingPolicy.js";

import {
  evaluateDistributionAuthorization
} from "./knowledgeDistributionGate.js";

const AUDIT_COLLECTION =
  "athena_knowledge_review_audit";

const MAX_EVIDENCE = 20;

const KNOWLEDGE_ID_PATTERN =
  /^[a-f0-9]{64}$/;

const AUDIT_ID_PATTERN =
  /^[a-zA-Z0-9]{20}$/;


function reject(reason) {

  return Object.freeze({

    authorized: false,

    reason,

    record: null,

    automaticRetry: false

  });
}


function validKnowledgeId(value) {

  return (

    typeof value === "string" &&

    KNOWLEDGE_ID_PATTERN.test(value)

  );
}


function validAuditId(value) {

  return (

    typeof value === "string" &&

    AUDIT_ID_PATTERN.test(value)

  );
}


function validEvidenceIds(ids) {

  return (

    Array.isArray(ids) &&

    ids.length >= 2 &&

    ids.length <= MAX_EVIDENCE &&

    ids.every(validKnowledgeId) &&

    new Set(ids).size === ids.length

  );
}


/**
 * Verify distribution authorization using
 * an existing Firestore transaction.
 *
 * All reads must occur before the caller
 * performs transaction writes.
 */

export async function verifyDistributionInTransaction(

  transaction,

  knowledgeId

) {

  if (!validKnowledgeId(knowledgeId)) {

    return reject(
      "invalid_knowledge_identity"
    );
  }

  if (
    !transaction ||
    typeof transaction.get !== "function"
  ) {

    throw new Error(
      "Firestore transaction required"
    );
  }


  // 1. Read authoritative knowledge.

  const knowledgeRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const knowledgeDoc =
    await transaction.get(knowledgeRef);

  if (!knowledgeDoc.exists) {

    return reject(
      "knowledge_missing"
    );
  }

  const record =
    knowledgeDoc.data();

  if (
    !record ||

    knowledgeDoc.id !== knowledgeId ||

    record.knowledgeId !== knowledgeId
  ) {

    return reject(
      "knowledge_identity_mismatch"
    );
  }


  // 2. Validate basic sharing authorization.

  if (!isSharedKnowledgeAuthorized(record)) {

    return reject(
      "sharing_not_authorized"
    );
  }

  if (
    !validAuditId(record.approvalAuditId) ||

    !validAuditId(record.sharingAuditId) ||

    record.approvalAuditId ===
      record.sharingAuditId
  ) {

    return reject(
      "invalid_authorization_audit_identity"
    );
  }

  if (
    !validEvidenceIds(record.evidenceIds)
  ) {

    return reject(
      "evidence_identity_invalid"
    );
  }


  // 3. Retrieve promotion audit.

  const promotionRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc(record.approvalAuditId);

  const promotionDoc =
    await transaction.get(promotionRef);

  if (
    !promotionDoc.exists ||

    promotionDoc.id !==
      record.approvalAuditId
  ) {

    return reject(
      "promotion_audit_missing"
    );
  }


  // 4. Retrieve sharing audit.

  const sharingRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc(record.sharingAuditId);

  const sharingDoc =
    await transaction.get(sharingRef);

  if (
    !sharingDoc.exists ||

    sharingDoc.id !==
      record.sharingAuditId
  ) {

    return reject(
      "sharing_audit_missing"
    );
  }

  const promotionAudit =
    promotionDoc.data();

  const sharingAudit =
    sharingDoc.data();


  // 5. Retrieve each referenced evidence record.

  const evidenceRecords = [];

  for (const evidenceId of record.evidenceIds) {

    const evidenceRef = firestore
      .collection(COLLECTIONS.evidence)
      .doc(evidenceId);

    const evidenceDoc =
      await transaction.get(evidenceRef);

    if (!evidenceDoc.exists) {

      return reject(
        "evidence_document_missing"
      );
    }

    const evidence =
      evidenceDoc.data();

    if (
      !evidence ||

      evidenceDoc.id !== evidenceId ||

      evidence.evidenceId !== evidenceId ||

      evidence.knowledgeId !== knowledgeId
    ) {

      return reject(
        "evidence_document_identity_mismatch"
      );
    }

    evidenceRecords.push(evidence);
  }


  // 6. Evaluate centralized distribution policy.

  const decision =
    evaluateDistributionAuthorization({

      knowledgeId,

      record,

      promotionAudit,

      sharingAudit,

      evidenceRecords

    });

  if (decision.authorized !== true) {

    return reject(
      decision.reason ||
      "distribution_not_authorized"
    );
  }


  // 7. Return authorized server-side record.

  return Object.freeze({

    authorized: true,

    reason: "distribution_authorized",

    knowledgeId,

    revision: record.revision,

    evidenceRevision:
      record.evidenceRevision,

    approvalAuditId:
      record.approvalAuditId,

    sharingAuditId:
      record.sharingAuditId,

    evidenceCount:
      evidenceRecords.length,

    record,

    automaticRetry: false

  });
}


/**
 * Standalone authorization verification.
 *
 * Database failures propagate to the caller.
 * They must never be interpreted as missing
 * or revoked knowledge.
 */

export async function verifyKnowledgeDistribution(

  knowledgeId

) {

  if (!validKnowledgeId(knowledgeId)) {

    return reject(
      "invalid_knowledge_identity"
    );
  }

  return firestore.runTransaction(

    async transaction => {

      return verifyDistributionInTransaction(

        transaction,

        knowledgeId

      );
    },

    {
      maxAttempts: 1
    }

  );
}


/**
 * Return authorized knowledge or null.
 *
 * Intended for internal server-side consumers.
 * Database failures remain exceptions.
 */

export async function getAuthorizedKnowledgeRecord(

  knowledgeId

) {

  const result =
    await verifyKnowledgeDistribution(
      knowledgeId
    );

  if (result.authorized !== true) {

    return null;
  }

  return result.record;
}
