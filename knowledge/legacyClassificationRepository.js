
import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  MIGRATION_COLLECTION
} from "./legacyMigrationRepository.js";

import {
  requireKnowledgeReviewer
} from "./knowledgeAuthorization.js";

import {
  buildLegacyClassification
} from "./legacyClassificationPolicy.js";

export async function classifyLegacyRecord(
  idToken,
  migrationId,
  input
) {

  const reviewer =
    await requireKnowledgeReviewer(
      idToken,
      "classify_legacy_knowledge"
    );

  if (
    typeof migrationId !== "string" ||
    !/^[a-f0-9]{64}$/.test(migrationId)
  ) {

    throw new Error(
      "Invalid migration identifier"
    );
  }

  const migrationRef = firestore
    .collection(MIGRATION_COLLECTION)
    .doc(migrationId);

  const auditRef = firestore
    .collection("athena_legacy_review_audit")
    .doc();

  return firestore.runTransaction(
    async tx => {

      const migration =
        await tx.get(migrationRef);

      if (!migration.exists) {

        throw new Error(
          "Migration record unavailable"
        );
      }

      const current =
        migration.data();

      if (current.status !== "triaged") {

        throw new Error(
          "Record is not awaiting classification"
        );
      }

      if (
        current.sourceCollection !==
          COLLECTIONS.knowledge ||
        typeof current.legacyId !== "string" ||
        !current.legacyId ||
        current.legacyId.includes("/")
      ) {

        throw new Error(
          "Invalid source reference"
        );
      }

      const sourceRef = firestore
        .collection(COLLECTIONS.knowledge)
        .doc(current.legacyId);

      const source =
        await tx.get(sourceRef);

      if (
        !source.exists ||
        !current.sourceUpdatedAt ||
        !source.updateTime.isEqual(
          current.sourceUpdatedAt
        )
      ) {

        throw new Error(
          "Original knowledge record changed"
        );
      }

      const classification =
        buildLegacyClassification(
          source.data(),
          input
        );

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      tx.create(auditRef, {

        action: "classify_legacy_knowledge",

        migrationId,

        reviewerUID: reviewer.uid,

        sourceUpdatedAt:
          source.updateTime,

        previousStatus:
          current.status,

        decision:
          classification.classificationDecision,

        reviewNotes:
          classification.reviewNotes,

        privacyReview:
          classification.privacyReview,

        createdAt: timestamp,

        schemaVersion: 1
      });

      tx.update(migrationRef, {

        ...classification,

        classificationAuditId:
          auditRef.id,

        classifiedBy:
          reviewer.uid,

        classifiedAt:
          timestamp
      });

      return {

        migrationId,

        status: classification.status,

        auditId: auditRef.id,

        verified: false,

        sharedRetrievalAllowed: false
      };
    },

    { maxAttempts: 1 }
  );
}
