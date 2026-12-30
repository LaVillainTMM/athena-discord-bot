import {boundedBatch} from "./workerProgressPolicy.js";
import {randomUUID} from "node:crypto";
import {sweepLease,RETRY_MS} from "./managedSweepLease.js";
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

  const timestamp=()=>admin.firestore.FieldValue.serverTimestamp();
  const lease=sweepLease(firestore,state,timestamp);
  const id=randomUUID();
  const claimed=await lease.claim(id);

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
      .limit(boundedBatch(process.env.ATHENA_LEGACY_REVIEW_BATCH_SIZE,25,100))
      .get();

    const counts = {};

    for (const candidate of batch.docs) {

      await lease.renew(id);
      const result =
        await firestore.runTransaction(
          async tx => {

            await lease.fence(tx,id);
            const current =
              await tx.get(candidate.ref);

            if (
              !current.exists ||
              current.data().status !== "pending_review"
            ) return "skipped";

            const data = current.data();

            if(data.migrationId!==candidate.id||data.sourceCollection!==COLLECTIONS.knowledge||typeof data.legacyId!=="string"||!data.legacyId||data.legacyId.length>1500||data.legacyId.includes("/")){
              tx.update(candidate.ref,{status:"triaged",reviewRoute:"source_missing",
                privacyReason:"invalid_source_id",triagedAt:timestamp()});
              return "invalid_source_id";
            }
            const source = await tx.get(
              firestore
                .collection(COLLECTIONS.knowledge)
                .doc(data.legacyId)
            );

            const unchanged =
              source.exists &&
              data.sourceUpdatedAt && typeof data.sourceUpdatedAt.isEqual==="function" && source.updateTime?.isEqual(data.sourceUpdatedAt);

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

    
await lease.finish(id,{

  status: "completed",

  counts,

  inspected: batch.size,

  totalInspected:
    admin.firestore.FieldValue
      .increment(batch.size),

  completedAt:
    admin.firestore.FieldValue
      .serverTimestamp(),

  nextRunAt: Date.now()+REVIEW_INTERVAL_MS

});


    console.log(
      "[LegacyReview] Completed:",
      JSON.stringify(counts)
    );

    return true;

  } catch (error) {

    
await lease.finish(id,{
  status:"held_after_failure",failedAt:timestamp(),nextRunAt:Date.now()+RETRY_MS
}).catch(()=>console.warn("[LegacyReview] Lease expired; another worker may resume."));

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

    return success;
  } finally {
    reviewRunning = false;
    if (process.env.ATHENA_LEGACY_REVIEW === "true") {
      reviewTimer = setTimeout(() => {
        reviewTimer = null;
        void runLegacyReviewBatch().catch(() => {
          console.error("[LegacyReview] Batch failed; scheduler will retry.");
        });
      }, REVIEW_INTERVAL_MS);
      reviewTimer.unref();
    }


}
}
