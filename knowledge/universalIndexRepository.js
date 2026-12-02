
import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  buildUniversalIndexEntry
} from "./universalIndexPolicy.js";

import {
  validatePromotionAudit
} from "./knowledgeDistributionPolicy.js";

export const INDEX_COLLECTION =
  "athena_knowledge_index";

const AUDIT_COLLECTION =
  "athena_knowledge_review_audit";

export async function indexKnowledgeRecord(
  knowledgeId
) {

  if (
    typeof knowledgeId !== "string" ||
    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {
    return {
      status: "unsupported_id"
    };
  }

  const knowledgeRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const indexRef = firestore
    .collection(INDEX_COLLECTION)
    .doc(knowledgeId);

  return firestore.runTransaction(
    async tx => {

      const snapshot =
        await tx.get(knowledgeRef);

      if (!snapshot.exists) {
        tx.delete(indexRef);

        return {
          status: "missing"
        };
      }

      const record = snapshot.data();

      const entry =
        buildUniversalIndexEntry(
          knowledgeId,
          record
        );

      if (!entry) {
        tx.delete(indexRef);

        return {
          status: "not_authorized"
        };
      }

      const promotionDoc = await tx.get(
        firestore
          .collection(AUDIT_COLLECTION)
          .doc(record.approvalAuditId)
      );

      const sharingDoc = await tx.get(
        firestore
          .collection(AUDIT_COLLECTION)
          .doc(record.sharingAuditId)
      );

      const sharing = sharingDoc.exists
        ? sharingDoc.data()
        : null;

      const approved =
        promotionDoc.exists &&

        validatePromotionAudit(
          record,
          promotionDoc.data()
        ) &&

        sharing?.action ===
          "authorize_knowledge_sharing" &&

        sharing.knowledgeId === knowledgeId &&

        sharing.promotionAuditId ===
          record.approvalAuditId &&

        sharing.revision ===
          record.revision &&

        sharing.evidenceRevision ===
          record.evidenceRevision &&

        sharing.approval?.privacyApproved ===
          true &&

        sharing.approval
          ?.distributionRightsApproved === true &&

        sharing.approval
          ?.generalKnowledgeConfirmed === true &&

        sharing.approval
          ?.evidenceDistributionApproved === true;

      if (!approved) {
        tx.delete(indexRef);

        return {
          status: "audit_not_authorized"
        };
      }

      tx.set(indexRef, {
        ...entry,

        indexedAt:
          admin.firestore.FieldValue
            .serverTimestamp()
      });

      return {
        status: "indexed",
        knowledgeId,
        revision: record.revision
      };
    },

    {
      maxAttempts: 1
    }
  );
}
