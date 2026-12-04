import { workerLifecycle } from "./workerLifecycle.js";

import {
  admin,
  firestore,
  rtdb
} from "../firebase.js";

import {
  createWorkerController
} from "./workerExecutionController.js";

import {
  WORKER_LIMITS
} from "./workerExecutionPolicy.js";

const WORKER_ID = "worker_status_sync";

const controller = createWorkerController(
  firestore,
  () => admin.firestore.FieldValue.serverTimestamp()
);

const WORKERS = {
  inventory: "knowledge_inventory",
  legacy_review: "legacy_review_v1",
  universal_index: "universal_index",
  category_sync: "category_sync_v1",
  knowledge_sync: "knowledge_sync"
};

const ALLOWED_STATES = new Set([
  "ready",
  "running",
  "completed",
  "held_after_failure",
  "disabled"
]);

let started = false;
let running = false;
let held = false;

function safeCount(value) {
  return Number.isSafeInteger(value) &&
    value >= 0
      ? value
      : null;
}

async function syncWorkerStatusesInternal() {
  if (
    process.env.ATHENA_WORKER_SYNC !== "true" ||
    running ||
    held
  ) {
    return false;
  }

  running = true;

  let executionId = null;

  try {
    executionId = await controller.claim(
      WORKER_ID
    );

    if (!executionId) {
      held = true;

      console.log(
        "[WorkerSync] Persistent execution blocked."
      );

      return false;
    }

    const entries = Object.entries(WORKERS);

    const refs = entries.map(
      ([, documentId]) => firestore
        .collection("athena_worker_status")
        .doc(documentId)
    );

    const snapshots =
      await firestore.getAll(...refs);

    const directory = {};

    for (let i = 0; i < entries.length; i++) {
      const [workerName] = entries[i];

      const snapshot = snapshots[i];

      const data = snapshot.exists
        ? snapshot.data()
        : {};

      directory[workerName] = {
        status: !snapshot.exists
          ? "not_initialized"
          : ALLOWED_STATES.has(data.status)
            ? data.status
            : "unknown",

        inspected: safeCount(
          data.checkpoint?.statistics?.inspected ??
          data.inspected
        ),

        cycles: safeCount(
          data.checkpoint?.statistics?.cycles
        ),

        synchronized: safeCount(
          data.checkpoint?.statistics?.synchronized
        ),

        refreshed: safeCount(
          data.checkpoint?.statistics?.refreshed
        ),

        restored: safeCount(
          data.checkpoint?.statistics?.restored
        ),

        invalidated: safeCount(
          data.checkpoint?.statistics?.invalidated
        ),

        failures: safeCount(
          data.checkpoint?.statistics?.failures
        ),

        lastSuccessfulCycle: safeCount(
          data.checkpoint?.statistics?.lastSuccessfulCycle
        ),

        recoveryRequired:
          data.status === "held_after_failure",

        statisticsSource:
          data.checkpoint?.statistics
            ? "last_successful_checkpoint"
            : "worker_state",

        totalInspected: safeCount(
          data.totalInspected
        ),

        indexed: safeCount(data.indexed),

        skipped: safeCount(data.skipped),

        categories: safeCount(data.categories),

        automaticRetry: false,

        synchronizedAt:
          admin.database.ServerValue.TIMESTAMP
      };
    }

    await rtdb
      .ref("athena/workers/organization")
      .update(directory);

    await controller.finish(
      WORKER_ID,
      executionId,
      true
    );

    console.log(
      "[WorkerSync] Synchronized:",
      entries.length
    );

    return true;

  } catch (error) {
    held = true;

    if (executionId) {
      try {
        await controller.finish(
          WORKER_ID,
          executionId,
          false
        );
      } catch {
        console.error(
          "[WorkerSync] Recovery required."
        );
      }
    }

    console.error(
      "[WorkerSync] Held:",
      error.code || "sync_failed"
    );

    return false;

  } finally {
    running = false;
  }
}

export function startWorkerStatusSync() {
  if (
    started ||
    process.env.ATHENA_WORKER_SYNC !== "true"
  ) {
    return;
  }

  started = true;

  const run = async () => {
    const success =
      await syncWorkerStatuses();

    if (!success) return;

    const timer = setTimeout(
      run,
      WORKER_LIMITS.INTERVAL_MS
    );

    timer.unref();
  };

  void run();
}


export function syncWorkerStatuses() {
    return workerLifecycle.run(
        syncWorkerStatusesInternal,
        false
    );
}
