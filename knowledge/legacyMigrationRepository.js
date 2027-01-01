
import { legacyMigrationId,legacyRegistrationDecision,isLegacyId,isCanonicalId } from "./legacyReconciliationPolicy.js";

import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

export const MIGRATION_COLLECTION =
  "athena_legacy_migration";

export async function registerLegacyRecord(legacyId,fence=null) {
  if(isCanonicalId(legacyId))return "modern_identifier";
  if(!isLegacyId(legacyId))return "invalid_id";
  const migrationId=legacyMigrationId(legacyId);

  const sourceRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(legacyId);

  const migrationRef = firestore
    .collection(MIGRATION_COLLECTION)
    .doc(migrationId);

  return firestore.runTransaction(
    async tx => {

      if(fence)await fence(tx);
      const source=await tx.get(sourceRef);
      const existing=await tx.get(migrationRef);
      const decision=legacyRegistrationDecision(legacyId,source,existing.data());
      if(decision==="source_revision_requeued"){
        tx.update(migrationRef,{
          sourceUpdatedAt:source.updateTime,status:"pending_review",
          reviewRoute:null,privacyReason:null,preparationStatus:null,proposalId:null,
          referenceStatus:null,publicReferenceId:null,referenceRegistryHash:null,
          referenceCheckedAt:null,referenceScope:null,
          sourceRevisionRequeuedAt:admin.firestore.FieldValue.serverTimestamp()
        });
        return decision;
      }
      if(decision!=="registered")return decision;

      tx.create(migrationRef, {

        migrationId,

        legacyId,

        sourceCollection:
          COLLECTIONS.knowledge,

        sourceUpdatedAt:
          source.updateTime,

        status: "pending_review",

        privacyReview: "pending",

        identityReview: "pending",

        evidenceReview: "pending",

        classificationReview: "pending",

        distributionReview: "pending",

        canonicalKnowledgeId: null,

        verified: false,

        sharedRetrievalAllowed: false,

        cacheEligible: false,

        automaticRetry: false,

        schemaVersion: 1,

        registeredAt:
          admin.firestore.FieldValue
            .serverTimestamp()
      });

      return "registered";
    },

    { maxAttempts: 1 }
  );
}
