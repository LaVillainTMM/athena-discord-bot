
import { createHash } from "node:crypto";

import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

export const MIGRATION_COLLECTION =
  "athena_legacy_migration";

export async function registerLegacyRecord(
  legacyId
) {

  if (
    typeof legacyId !== "string" ||
    !legacyId.trim() ||
    legacyId.includes("/")
  ) {
    throw new Error("Invalid legacy identifier");
  }

  if (/^[a-f0-9]{64}$/.test(legacyId)) {
    return "modern_identifier";
  }

  const migrationId = createHash("sha256")
    .update(
      JSON.stringify([
        COLLECTIONS.knowledge,
        legacyId
      ])
    )
    .digest("hex");

  const sourceRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(legacyId);

  const migrationRef = firestore
    .collection(MIGRATION_COLLECTION)
    .doc(migrationId);

  return firestore.runTransaction(
    async tx => {

      const source = await tx.get(sourceRef);

      if (!source.exists) {
        return "missing";
      }

      const record = source.data();

      if (
        record.knowledgeScope === "private" ||
        record.knowledgeScope === "restricted"
      ) {
        return "restricted";
      }

      const existing =
        await tx.get(migrationRef);

      if (existing.exists) {
        return "already_registered";
      }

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
