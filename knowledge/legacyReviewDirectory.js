
import { firestore } from "../firebase.js";

import {
  MIGRATION_COLLECTION
} from "./legacyMigrationRepository.js";

export async function getLegacyReviewDirectory() {

  const snapshot = await firestore
    .collection(MIGRATION_COLLECTION)
    .where("status", "==", "triaged")
    .limit(25)
    .get();

  return snapshot.docs.map(doc => {

    const data = doc.data();

    return {

      migrationId: doc.id,

      status: data.status,

      reviewRoute:
        data.reviewRoute || "pending",

      privacyReason:
        data.privacyReason || "not_classified",

      privacyReview:
        data.privacyReview || "pending",

      identityReview:
        data.identityReview || "pending",

      evidenceReview:
        data.evidenceReview || "pending",

      classificationReview:
        data.classificationReview || "pending",

      distributionReview:
        data.distributionReview || "pending",

      verified: false,

      sharedRetrievalAllowed: false
    };
  });
}
