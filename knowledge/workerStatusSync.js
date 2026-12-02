
import {
  admin,
  firestore,
  rtdb
} from "../firebase.js";

const WORKERS = {

  inventory: "knowledge_inventory",

  legacy_review: "legacy_review_v1",

  universal_index: "universal_index",

  category_sync: "category_sync_v1"
};

const ALLOWED_STATES = new Set([

  "ready",

  "running",

  "completed",

  "held_after_failure"
]);

let started = false;

let running = false;

let held = false;


function safeCount(value) {

  return Number.isSafeInteger(value) &&
    value >= 0
      ? value
      : 0;
}


export async function syncWorkerStatuses() {

  if (
    process.env.ATHENA_WORKER_SYNC !== "true" ||
    running ||
    held
  ) return false;

  running = true;

  try {

    const entries = Object.entries(WORKERS);

    const refs = entries.map(
      ([, documentId]) =>
        firestore
          .collection("athena_worker_status")
          .doc(documentId)
    );

    const snapshots =
      await firestore.getAll(...refs);

    const directory = {};

    for (
      let i = 0;
      i < entries.length;
      i++
    ) {

      const [workerName] = entries[i];

      const snapshot = snapshots[i];

      const data =
        snapshot.exists
          ? snapshot.data()
          : {};

      directory[workerName] = {

        status: !snapshot.exists
          ? "not_initialized"
          : ALLOWED_STATES.has(data.status)
            ? data.status
            : "unknown",

        inspected: safeCount(
          data.inspected
        ),

        totalInspected: safeCount(
          data.totalInspected
        ),

        indexed: safeCount(
          data.indexed
        ),

        skipped: safeCount(
          data.skipped
        ),

        categories: safeCount(
          data.categories
        ),

        automaticRetry: false,

        synchronizedAt:
          admin.database.ServerValue.TIMESTAMP
      };
    }

    await rtdb
      .ref("athena/workers/organization")
      .update(directory);

    console.log(
      "[WorkerSync] Synchronized:",
      entries.length
    );

    return true;

  } catch (error) {

    held = true;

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
  ) return;

  started = true;

  const run = async () => {

    const success =
      await syncWorkerStatuses();

    if (!success) return;

    const timer = setTimeout(
      run,
      120_000
    );

    timer.unref();
  };

  void run();
}
