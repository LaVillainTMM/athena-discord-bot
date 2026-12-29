import { workerLifecycle } from "./workerLifecycle.js";
import {
  registerLegacyRecord
} from "./legacyMigrationRepository.js";

import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  classifyInventoryRecord
} from "./knowledgeInventoryPolicy.js";

const BATCH_SIZE = 25;

const stateRef = firestore
  .collection("athena_worker_status")
  .doc("knowledge_inventory");


let running = false;

const INTERVAL_MS = 600_000;

let nextTimer = null;

function continuousEnabled() {

  return process.env
    .ATHENA_INVENTORY_CONTINUOUS === "true";
}


async function startKnowledgeInventoryWorkerInternal() {

  if (
    process.env.ATHENA_INVENTORY_WORKER !== "true"
  ) {
    console.log(
      "[KnowledgeInventoryWorker] Disabled."
    );

    return;
  }

  if (
    running ||
    nextTimer
  ) return;

  running = true;

  let claimed = false;
  let continueAfterSuccess = false;
  let nextDelay = INTERVAL_MS;
  
  try {

    const state = await firestore.runTransaction(
      async tx => {

        const snapshot =
          await tx.get(stateRef);

        const previous = snapshot.exists
          ? snapshot.data()
          : {};

        
        
        if (
          snapshot.exists &&
          previous.status !== "ready" &&
          !(
            continuousEnabled() &&
            previous.status === "completed"
          )
        ) {


          console.log(
            "[KnowledgeInventoryWorker] Existing state:",
            JSON.stringify({
              status: previous.status || "unknown",

              inspected: previous.inspected ?? 0,

              totalInspected:
                previous.totalInspected ?? 0,

              counts: previous.counts ?? {},

              endOfCollection:
                previous.endOfCollection ?? null
            })
          );

          return null;
        }


        tx.set(
          stateRef,
          {
            status: "running",

            automaticRetry: false,

            startedAt:
              admin.firestore.FieldValue
                .serverTimestamp()
          },
          { merge: true }
        );

        return previous;
      },
      { maxAttempts: 1 }
    );

    if (!state) {
      console.log(
        "[KnowledgeInventoryWorker] Batch not authorized."
      );

      return;
    }

    claimed = true;

    let query = firestore
      .collection(COLLECTIONS.knowledge)
      .orderBy(
        admin.firestore.FieldPath.documentId()
      )
      .limit(BATCH_SIZE);

    // A completed sweep can safely wrap, but a running or failed state
    // is never reset here. This catches records added behind the cursor.
    const previousCursor=state.endOfCollection===true?null:state.cursor;
    if (previousCursor) {
      query = query.startAfter(previousCursor);
    }

    const snapshot = await query.get();

    const counts = {
      invalid_record: 0,
      restricted: 0,
      legacy_identifier: 0,
      identity_mismatch: 0,
      scope_review_required: 0,
      verification_required: 0,
      sharing_review_required: 0,
      audit_review_required: 0
    };
    const migrationCounts = {};
    let cursor = previousCursor || null;

    for (const doc of snapshot.docs) {

      const category =
        classifyInventoryRecord(
          doc.id,
          doc.data()
        );

      counts[category]++;
      
      if (
        category === "legacy_identifier" &&
        process.env.ATHENA_LEGACY_MIGRATION === "true"
      ) {

        const migrationStatus =
          await registerLegacyRecord(doc.id);

        migrationCounts[migrationStatus] =
          (migrationCounts[migrationStatus] || 0) + 1;
      }

      cursor = doc.id;
    }

    const totals = {};

    for (const key of Object.keys(counts)) {
      totals[key] =
        (state.totals?.[key] || 0) +
        counts[key];
    }
    console.log(
      "[LegacyMigration] Batch results:",
      JSON.stringify(migrationCounts)
    );
    await stateRef.set({
      status: "completed",

      cursor,

      inspected: snapshot.size,

      totalInspected:
        (state.totalInspected || 0) +
        snapshot.size,

      counts,

      totals,

      endOfCollection:
        snapshot.size < BATCH_SIZE,
      completedSweeps:(state.completedSweeps||0)+(snapshot.size<BATCH_SIZE?1:0),

      automaticRetry: false,

      completedAt:
        admin.firestore.FieldValue
          .serverTimestamp()
    }, {
      merge: true
    });

    console.log(
      "[KnowledgeInventoryWorker] Batch completed:",
      JSON.stringify({
        inspected: snapshot.size,
        counts
      })
    );
    continueAfterSuccess = true;
    // After reaching the end, avoid immediate repeated scanning.
    if(snapshot.size<BATCH_SIZE)nextDelay=3600000;
  } catch (error) {

    console.error(
      "[KnowledgeInventoryWorker] Failed:",
      error.code || "inventory_failed"
    );

    if (claimed) {
      try {

        await stateRef.set({
          status: "held_after_failure",

          automaticRetry: false,

          failedAt:
            admin.firestore.FieldValue
              .serverTimestamp()
        }, {
          merge: true
        });

      } catch {
        console.error(
          "[KnowledgeInventoryWorker] Failure status unavailable."
        );
      }
    }

  
  } finally {

    running = false;

    if (
      continueAfterSuccess &&
      continuousEnabled() &&
      process.env.ATHENA_INVENTORY_WORKER === "true"
    ) {

      nextTimer = setTimeout(() => {

        nextTimer = null;

        void startKnowledgeInventoryWorker().catch(() => {
          console.error("[KnowledgeInventoryWorker] Scheduling failed.");
        });

      }, nextDelay);
      nextTimer.unref();
    }
  }
}


export function startKnowledgeInventoryWorker() {
    return workerLifecycle.run(
        startKnowledgeInventoryWorkerInternal,
        false
    );
}
