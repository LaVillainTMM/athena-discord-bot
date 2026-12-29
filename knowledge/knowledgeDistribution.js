
import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS,
  createKnowledgeId
} from "./knowledgeRepository.js";

import {
  requireKnowledgeReviewer
} from "./knowledgeAuthorization.js";

import {
  requireRegistrationId
} from "./claimRegistrationPolicy.js";

import {
  evaluateEvidence
} from "./knowledgeValidationPolicy.js";

import {
  validateEvidenceReviewAudit
} from "./knowledgePromotionPolicy.js";

import {
  buildSharingApproval,
  isSharedKnowledgeAuthorized
} from "./knowledgeSharingPolicy.js";

import {
  sameEvidenceIds,
  validateDistributionRecord,
  validatePromotionAudit,
  buildDistributionState,
  buildEvidenceDistributionState,
  buildRevocationApproval,
  buildRevokedDistributionState
} from "./knowledgeDistributionPolicy.js";

import {
  invalidateKnowledgeCache
} from "./knowledgeSync.js";

import {
  buildKnowledgeSearchTerms
} from "./knowledgeSearchPolicy.js";

const AUDIT_COLLECTION =
  "athena_knowledge_review_audit";

const MAX_EVIDENCE = 20;

function requireSharingEnabled() {

  if (
    process.env.ATHENA_KNOWLEDGE_SHARING
      !== "true"
  ) {
    throw new Error(
      "Knowledge distribution disabled"
    );
  }
}

function requireAuditId(id) {

  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9]{20}$/.test(id)
  ) {
    throw new Error(
      "Invalid audit ID"
    );
  }

  return id;
}

export async function authorizeKnowledgeSharing(
  knowledgeId,
  review,
  idToken
) {

  requireSharingEnabled();

  requireRegistrationId(knowledgeId);

  const reviewer =
    await requireKnowledgeReviewer(
      idToken,
      "authorize_knowledge_sharing"
    );

  const approval =
    buildSharingApproval(review);

  const knowledgeRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(knowledgeId);

  const auditRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc();

  const evidenceQuery = firestore
    .collection(COLLECTIONS.evidence)
    .where("knowledgeId", "==", knowledgeId)
    .limit(MAX_EVIDENCE + 1);

  return firestore.runTransaction(
    async tx => {

      requireSharingEnabled();

      const [
        knowledgeDoc,
        claimDoc
      ] = await tx.getAll(
        knowledgeRef,
        claimRef
      );

      if (
        !knowledgeDoc.exists ||
        !claimDoc.exists
      ) {
        throw new Error(
          "Permanent knowledge or claim missing"
        );
      }

      const record = knowledgeDoc.data();

      const claim = claimDoc.data();

      if (
        !validateDistributionRecord(
          record,
          approval
        )
      ) {
        throw new Error(
          "Knowledge distribution requirements not met"
        );
      }

      if (
        record.knowledgeId !== knowledgeId ||

        createKnowledgeId(record.content) !==
          knowledgeId ||

        claim.knowledgeId !== knowledgeId ||

        claim.claim !== record.content ||

        claim.verified !== true ||

        claim.verificationStatus !== "verified" ||

        claim.knowledgeScope !== "general" ||

        claim.revision !== record.revision ||

        claim.evidenceRevision !==
          record.evidenceRevision ||

        claim.approvalAuditId !==
          record.approvalAuditId
      ) {
        throw new Error(
          "Knowledge and claim mismatch"
        );
      }

      if (
        isSharedKnowledgeAuthorized(record)
      ) {
        return {

          status: "already_authorized",

          knowledgeId,

          sharingAuditId:
            record.sharingAuditId
        };
      }

      const promotionAuditDoc = await tx.get(
        firestore
          .collection(AUDIT_COLLECTION)
          .doc(
            requireAuditId(
              record.approvalAuditId
            )
          )
      );

      if (
        !promotionAuditDoc.exists ||

        !validatePromotionAudit(
          record,
          promotionAuditDoc.data()
        )
      ) {
        throw new Error(
          "Promotion audit validation failed"
        );
      }

      const promotionAudit =
        promotionAuditDoc.data();

      const evidenceSnapshot =
        await tx.get(evidenceQuery);

      if (
        evidenceSnapshot.size > MAX_EVIDENCE
      ) {
        throw new Error(
          "Extended evidence review required"
        );
      }

      const evidence =
        evidenceSnapshot.docs.map(doc => {

          const item = doc.data();

          if (
            item.evidenceId !== doc.id ||

            item.knowledgeId !== knowledgeId
          ) {
            throw new Error(
              "Evidence identity mismatch"
            );
          }

          return item;
        });

      const assessment =
        evaluateEvidence(evidence);

      if (
        !assessment.eligibleForApproval ||

        !sameEvidenceIds(
          assessment.evidenceIds,
          record.evidenceIds
        ) ||

        !sameEvidenceIds(

          evidence.map(
            item => item.evidenceId
          ),

          promotionAudit.evidenceReviews.map(
            item => item.evidenceId
          )
        )
      ) {
        throw new Error(
          "Evidence changed after promotion"
        );
      }

      const distributableEvidence = [];

      for (const item of evidence) {

        const originalReview =
          promotionAudit.evidenceReviews.find(
            review =>
              review.evidenceId ===
                item.evidenceId
          );

        if (
          !originalReview ||

          originalReview.reviewRevision !==
            item.reviewRevision ||

          originalReview.reviewAuditId !==
            item.reviewAuditId ||

          originalReview.contentHash !==
            item.contentHash
        ) {
          throw new Error(
            "Evidence review revision changed"
          );
        }

        const reviewAuditDoc = await tx.get(
          firestore
            .collection(AUDIT_COLLECTION)
            .doc(
              requireAuditId(
                item.reviewAuditId
              )
            )
        );

        if (
          !reviewAuditDoc.exists ||

          !validateEvidenceReviewAudit(
            item,
            reviewAuditDoc.data()
          )
        ) {
          throw new Error(
            "Evidence review audit mismatch"
          );
        }

        if (
          record.evidenceIds.includes(
            item.evidenceId
          )
        ) {

          if (
            item.knowledgeScope !== "general" ||

            item.reviewStatus !== "approved" ||

            item.privacyReviewStatus !==
              "approved" ||

            item.rightsReviewStatus !==
              "approved"
          ) {
            throw new Error(
              "Evidence distribution prohibited"
            );
          }

          distributableEvidence.push(item);
        }
      }

      // All transaction reads are complete.

      requireSharingEnabled();

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      const distributionState =
        buildDistributionState(
          record,
          auditRef.id
        );

      tx.update(knowledgeRef, {

        ...distributionState,
        searchTerms: buildKnowledgeSearchTerms(record),

        sharingApprovedBy: reviewer.uid,

        sharingApprovedAt: timestamp,

        updatedAt: timestamp
      });

      tx.update(claimRef, {

        sharedRetrievalAllowed: true,

        sharingReviewStatus: "approved",

        sharingAuditId: auditRef.id,

        updatedAt: timestamp
      });

      for (const item of distributableEvidence) {

        const evidenceRef = firestore
          .collection(COLLECTIONS.evidence)
          .doc(item.evidenceId);

        tx.update(evidenceRef, {

          ...buildEvidenceDistributionState(
            item,
            record,
            auditRef.id
          ),

          distributionApprovedBy:
            reviewer.uid,

          distributionApprovedAt:
            timestamp,

          updatedAt: timestamp
        });
      }

      tx.create(auditRef, {

        action: "authorize_knowledge_sharing",

        knowledgeId,

        reviewerUID: reviewer.uid,

        promotionAuditId:
          record.approvalAuditId,

        revision: record.revision,

        evidenceRevision:
          record.evidenceRevision,

        evidenceIds:
          record.evidenceIds,

        evidenceReviews:
          distributableEvidence.map(item => ({

            evidenceId: item.evidenceId,

            reviewRevision:
              item.reviewRevision,

            reviewAuditId:
              item.reviewAuditId,

            contentHash:
              item.contentHash
          })),

        approval,

        createdAt: timestamp,

        schemaVersion: 1
      });

      return {

        status: "authorized",

        knowledgeId,

        sharingAuditId: auditRef.id,

        evidenceCount:
          distributableEvidence.length,

        syncStatus: "pending"
      };
    }
  );
}

export async function revokeKnowledgeSharing(
  knowledgeId,
  review,
  idToken
) {

  requireRegistrationId(knowledgeId);

  const reviewer =
    await requireKnowledgeReviewer(
      idToken,
      "revoke_knowledge_sharing"
    );

  const approval =
    buildRevocationApproval(review);

  const knowledgeRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(knowledgeId);

  const auditRef = firestore
    .collection(AUDIT_COLLECTION)
    .doc();

  const result = await firestore.runTransaction(
    async tx => {

      const [
        knowledgeDoc,
        claimDoc
      ] = await tx.getAll(
        knowledgeRef,
        claimRef
      );

      if (!knowledgeDoc.exists) {
        throw new Error(
          "Knowledge record missing"
        );
      }

      const record = knowledgeDoc.data();

      if (
        record.revision !==
          approval.expectedKnowledgeRevision ||

        record.evidenceRevision !==
          approval.expectedEvidenceRevision
      ) {
        throw new Error(
          "Knowledge revision changed"
        );
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      tx.update(knowledgeRef, {

        ...buildRevokedDistributionState(),

        sharingRevokedBy: reviewer.uid,

        sharingRevokedAt: timestamp,

        revocationAuditId: auditRef.id,

        updatedAt: timestamp
      });

      if (claimDoc.exists) {

        tx.update(claimRef, {

          sharedRetrievalAllowed: false,

          sharingReviewStatus: "revoked",

          sharingAuditId: null,

          updatedAt: timestamp
        });
      }

      tx.create(auditRef, {

        action: "revoke_knowledge_sharing",

        knowledgeId,

        reviewerUID: reviewer.uid,

        previousSharingAuditId:
          record.sharingAuditId || null,

        revision: record.revision,

        evidenceRevision:
          record.evidenceRevision,

        reviewNotes:
          approval.reviewNotes,

        createdAt: timestamp,

        schemaVersion: 1
      });

      return {

        status: "revoked",

        knowledgeId,

        revocationAuditId: auditRef.id
      };
    }
  );

  // Firestore revocation is already committed.
  // Cache cleanup is a separate operation.

  try {

    const cleanup =
      await invalidateKnowledgeCache(
        knowledgeId
      );

    return {

      ...result,

      cacheStatus: cleanup.status
    };

  } catch (error) {

    console.warn(
      "[KnowledgeDistribution] Cache cleanup failed:",
      error.message
    );

    return {

      ...result,

      cacheStatus: "cleanup_required"
    };
  }
}
