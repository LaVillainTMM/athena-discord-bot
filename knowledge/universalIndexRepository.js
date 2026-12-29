import {
  admin,
  firestore
} from "../firebase.js";

import {
  buildUniversalIndexEntry
} from "./universalIndexPolicy.js";

import {
  verifyDistributionInTransaction
} from "./knowledgeDistributionGateRepository.js";

export const INDEX_COLLECTION =
  "athena_knowledge_index";

export async function indexKnowledgeRecord(
  knowledgeId, fence=null
) {
  if (
    typeof knowledgeId !== "string" ||
    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {
    return {
      status: "unsupported_id",
      automaticRetry: false
    };
  }

  const indexRef = firestore
    .collection(INDEX_COLLECTION)
    .doc(knowledgeId);

  return firestore.runTransaction(
    async tx => {
      if(fence)await fence(tx);
      const authorization =
        await verifyDistributionInTransaction(
          tx,
          knowledgeId
        );

      if (authorization.authorized !== true) {
        tx.delete(indexRef);

        return {
          knowledgeId,
          status:
            authorization.reason === "knowledge_missing"
              ? "missing"
              : authorization.reason === "sharing_not_authorized"
                ? "not_authorized"
                : "audit_not_authorized",
          reason: authorization.reason,
          automaticRetry: false
        };
      }

      const record = authorization.record;

      const entry = buildUniversalIndexEntry(
        knowledgeId,
        record
      );

      if (!entry) {
        tx.delete(indexRef);

        return {
          knowledgeId,
          status: "not_authorized",
          automaticRetry: false
        };
      }

      tx.set(indexRef, {
        ...entry,

        approvalAuditId:
          record.approvalAuditId,

        indexedAt:
          admin.firestore.FieldValue
            .serverTimestamp()
      });

      return {
        knowledgeId,
        status: "indexed",
        revision: record.revision,
        evidenceRevision: record.evidenceRevision,
        automaticRetry: false
      };
    },
    { maxAttempts: 1 }
  );
}
