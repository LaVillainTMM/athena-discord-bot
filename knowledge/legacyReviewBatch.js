import { workerLifecycle } from "./workerLifecycle.js";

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
  classifyLegacyReview,
  inspectLegacyPrivacy
} from "./legacyReviewPolicy.js";

const REVIEW_INTERVAL_MS = 600_000;
let reviewRunning = false;
let reviewTimer = null;

async function runLegacyReviewBatchInternal() {

  if (
    process.env.ATHENA_LEGACY_REVIEW !== "true"
  ) return;

  const state = firestore
    .collection("athena_worker_status")
    .doc("legacy_review_v1");

  const claimed =
    await firestore.runTransaction(
      async tx => {

        const snap = await tx.get(state);

        if (
  snap.exists &&
  !["ready", "completed"].includes(
    snap.data().status
  )
) return false;

        
tx.set(state, {

  status: "running",

  automaticRetry: false,

  startedAt:
    admin.firestore.FieldValue
      .serverTimestamp(),

  completedAt: null,

  failedAt: null

}, { merge: true });


        return true;
      },

      { maxAttempts: 1 }
    );

  if (!claimed) {

  console.log(
    "[LegacyReview] Not authorized to run."
  );

  return;
}

  try {

    const batch = await firestore
      .collection(MIGRATION_COLLECTION)
      .where("status", "==", "pending_review")
      .limit(25)
      .get();

    const counts = {};

    for (const candidate of batch.docs) {

      const result =
        await firestore.runTransaction(
          async tx => {

            const current =
              await tx.get(candidate.ref);

            if (
              !current.exists ||
              current.data().status !== "pending_review"
            ) return "skipped";

            const data = current.data();

            const source = await tx.get(
              firestore
                .collection(COLLECTIONS.knowledge)
                .doc(data.legacyId)
            );

            const unchanged =
              source.exists &&
              source.updateTime.isEqual(
                data.sourceUpdatedAt
              );

            const route = classifyLegacyReview(
              source.exists ? source.data() : null,
              unchanged
            );
            const privacyReason =
              source.exists
                ? inspectLegacyPrivacy(source.data())
                : "source_missing";
            tx.update(candidate.ref, {

              status: "triaged",

              reviewRoute: route,
              privacyReason,
              triagedAt:
                admin.firestore.FieldValue
                  .serverTimestamp()
            });

            return route === "privacy_review_required"
  ? `${route}:${privacyReason}`
  : route;
          },

          { maxAttempts: 1 }
        );

      counts[result] =
        (counts[result] || 0) + 1;
    }

    
await state.set({

  status: "completed",

  counts,

  inspected: batch.size,

  totalInspected:
    admin.firestore.FieldValue
      .increment(batch.size),

  completedAt:
    admin.firestore.FieldValue
      .serverTimestamp(),

  automaticRetry: false

}, { merge: true });


    console.log(
      "[LegacyReview] Completed:",
      JSON.stringify(counts)
    );

    return true;

  } catch (error) {

    
await state.set({

  status: "held_after_failure",

  automaticRetry: false,

  failedAt:
    admin.firestore.FieldValue
      .serverTimestamp()

}, { merge: true });


    throw error;
  }
}


export async function runLegacyReviewBatch() {
  if (reviewRunning || reviewTimer !== null ||
      process.env.ATHENA_LEGACY_REVIEW !== "true") {
    return false;
  }

  reviewRunning = true;

  try {
    const success = await workerLifecycle.run(
      runLegacyReviewBatchInternal,
      false
    );

    if (success === true &&
        process.env.ATHENA_LEGACY_REVIEW === "true") {
      reviewTimer = setTimeout(() => {
        reviewTimer = null;
        void runLegacyReviewBatch().catch(() => {
          console.error("[LegacyReview] Scheduling stopped after failure.");
        });
      }, REVIEW_INTERVAL_MS);
      reviewTimer.unref();
    }

    return success;
  } finally {
    reviewRunning = false;
  }
}
