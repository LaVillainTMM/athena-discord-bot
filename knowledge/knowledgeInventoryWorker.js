import {randomUUID} from "node:crypto";
import {sweepLease,RETRY_MS,SWEEP_PAUSE_MS} from "./managedSweepLease.js";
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
const stamp=()=>admin.firestore.FieldValue.serverTimestamp();
const lease=sweepLease(firestore,stateRef,stamp);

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

  const executionId=randomUUID();
  let claimed=false, schedule=continuousEnabled(), nextDelay=INTERVAL_MS;
  try {
    const state=await lease.claim(executionId,current=>
      !current||current.status!=="completed"||continuousEnabled());
    if(!state){
      console.log("[KnowledgeInventoryWorker] Batch not due or lease unavailable.");
      return;
    }
    claimed=true;

    let query = firestore
      .collection(COLLECTIONS.knowledge)
      .orderBy(
        admin.firestore.FieldPath.documentId()
      )
      .limit(BATCH_SIZE);

    // A completed sweep can wrap; only properly fenced interrupted leases
    // may be resumed automatically.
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
      await lease.renew(executionId);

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
          await registerLegacyRecord(doc.id,tx=>lease.fence(tx,executionId));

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
    const endOfCollection=snapshot.size<BATCH_SIZE;
    nextDelay=endOfCollection?SWEEP_PAUSE_MS:INTERVAL_MS;
    await lease.finish(executionId,{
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

      migrationCounts,
      nextRunAt:Date.now()+nextDelay,
      completedAt:
        admin.firestore.FieldValue
          .serverTimestamp()
    });

    console.log(
      "[KnowledgeInventoryWorker] Batch completed:",
      JSON.stringify({
        inspected: snapshot.size,
        counts
      })
    );

  } catch (error) {

    console.error(
      "[KnowledgeInventoryWorker] Failed:",
      error.code || "inventory_failed"
    );

    nextDelay=RETRY_MS;
    if(claimed){
      try{await lease.finish(executionId,{status:"held_after_failure",failedAt:stamp(),
        nextRunAt:Date.now()+RETRY_MS});}
      catch{console.error("[KnowledgeInventoryWorker] Failure status unavailable.");}
    }
  } finally {

    running = false;

    if (
      schedule &&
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
