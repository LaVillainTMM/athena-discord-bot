import { workerLifecycle } from "./workerLifecycle.js";
import {
  createWorkerController
} from "./workerExecutionController.js";

import {
  admin,
  firestore,
  rtdb
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  KNOWLEDGE_CACHE_PATH,
  isCacheEligible,
  validateCacheRecord,
  buildCacheRecord
} from "./knowledgeSyncPolicy.js";

import {
  synchronizeKnowledgeRecord,
  invalidateKnowledgeCache
} from "./knowledgeSync.js";

const INTERVAL_MS = 120000;
const controller = createWorkerController(
  firestore,
  () => admin.firestore.FieldValue.serverTimestamp()
);

const WORKER_ID = "knowledge_sync";
const BATCH_SIZE = 5;

const STATUS_PATH =
  "athena/knowledge/synchronization/status";

let timer = null;
let enabled = false;
let running = false;
let consecutiveFailures = 0;

let pendingCursor = null;
let cacheCursor = null;

const statistics = {
  cycles: 0,
  inspected: 0,
  synchronized: 0,
  refreshed: 0,
  invalidated: 0,
  failures: 0,
  lastSuccessfulCycle: null
};



async function publishStatus(status) {
  try {
    await rtdb.ref(STATUS_PATH).set({
      status,
      enabled,
      running,
      consecutiveFailures,
      ...statistics,
      updatedAt:
        admin.database.ServerValue.TIMESTAMP
    });
  } catch (error) {
    console.warn(
      "[KnowledgeSyncWorker] Status update failed:",
      error.message
    );
  }
}

async function processPendingRecords() {
  let query = firestore
    .collection(COLLECTIONS.knowledge)
    .where("syncStatus", "==", "pending")
    .orderBy(
      admin.firestore.FieldPath.documentId()
    )
    .limit(BATCH_SIZE);

  if (pendingCursor) {
    query = query.startAfter(pendingCursor);
  }

  const snapshot = await query.get();

  if (snapshot.empty) {
    pendingCursor = null;
    return;
  }

  for (const doc of snapshot.docs) {
    statistics.inspected++;

    if (!isCacheEligible(doc.data())) {
      continue;
    }

    const result =
      await synchronizeKnowledgeRecord(doc.id);

    if (result.status === "synced") {
      statistics.synchronized++;
    }
  }

  pendingCursor =
    snapshot.size < BATCH_SIZE
      ? null
      : snapshot.docs[
          snapshot.docs.length - 1
        ].id;
}

async function inspectCachedRecords() {
  let query = rtdb
    .ref(KNOWLEDGE_CACHE_PATH)
    .orderByKey();

  if (cacheCursor) {
    query = query.startAfter(cacheCursor);
  }

  const snapshot = await query
    .limitToFirst(BATCH_SIZE)
    .once("value");

  const records = [];

  snapshot.forEach(child => {
    records.push({
      knowledgeId: child.key,
      cached: child.val()
    });
  });

  if (records.length === 0) {
    cacheCursor = null;
    return;
  }

  for (const entry of records) {
    const { knowledgeId, cached } = entry;

    if (!/^[a-f0-9]{64}$/.test(knowledgeId)) {
      continue;
    }

    statistics.inspected++;

    const authoritative = await firestore
      .collection(COLLECTIONS.knowledge)
      .doc(knowledgeId)
      .get();

    if (
      !authoritative.exists ||
      !isCacheEligible(authoritative.data())
    ) {
      const result =
        await invalidateKnowledgeCache(
          knowledgeId
        );

      if (result.status === "invalidated") {
        statistics.invalidated++;
      }

      continue;
    }

    const expected = buildCacheRecord(
      knowledgeId,
      authoritative.data()
    );

    const needsRefresh =
      !validateCacheRecord(cached) ||
      cached.revision !== expected.revision ||
      cached.integrityHash !==
        expected.integrityHash;

    if (needsRefresh) {
      const result =
        await synchronizeKnowledgeRecord(
          knowledgeId
        );

      if (result.status === "synced") {
        statistics.refreshed++;
      }
    }
  }

  cacheCursor =
    records.length < BATCH_SIZE
      ? null
      : records[records.length - 1]
          .knowledgeId;
}


async function runKnowledgeSyncCycleInternal() {

  if (
    process.env.ATHENA_KNOWLEDGE_SYNC !== "true"
  ) {

    return { status: "disabled" };
  }

  if (running) {

    return { status: "busy" };
  }

  running = true;

  let executionId = null;

  try {

    executionId =
      await controller.claim(WORKER_ID);

    if (!executionId) {

      enabled = false;

      return { status: "blocked" };
    }

    const checkpoint =
      await controller.loadCheckpoint(
        WORKER_ID,
        executionId
      );

    if (checkpoint) {
      pendingCursor =
        typeof checkpoint.pendingCursor === "string"
          ? checkpoint.pendingCursor
          : null;

      cacheCursor =
        typeof checkpoint.cacheCursor === "string"
          ? checkpoint.cacheCursor
          : null;

      for (const key of [
        "cycles",
        "inspected",
        "synchronized",
        "refreshed",
        "invalidated",
        "failures"
      ]) {
        const value =
          checkpoint.statistics?.[key];

        statistics[key] =
          Number.isSafeInteger(value) &&
          value >= 0
            ? value
            : 0;
      }

      statistics.lastSuccessfulCycle =
        Number.isSafeInteger(
          checkpoint.statistics?.lastSuccessfulCycle
        )
          ? checkpoint.statistics.lastSuccessfulCycle
          : null;
    }

    statistics.cycles++;

    await processPendingRecords();

    await inspectCachedRecords();

    
    statistics.lastSuccessfulCycle =
      Date.now();

    await controller.finish(
      WORKER_ID,
      executionId,
      true,
      {
        pendingCursor,
        cacheCursor,
        statistics: { ...statistics }
      }
    );


    console.log(
      "[KnowledgeSyncWorker] Cycle completed"
    );

    return {

      status: "completed",

      ...statistics
    };

  } catch (error) {

    enabled = false;

    consecutiveFailures++;

    statistics.failures++;

    if (executionId) {

      try {

        await controller.finish(
          WORKER_ID,
          executionId,
          false
        );

      } catch {

        console.error(
          "[KnowledgeSyncWorker] Recovery required"
        );
      }
    }

    console.error(
      "[KnowledgeSyncWorker] Cycle failed:",
      error.code || "sync_failed"
    );

    return {

      status: "failed",

      automaticRetry: false
    };

  } finally {

    running = false;

    await publishStatus(

      consecutiveFailures
        ? "held_after_failure"
        : enabled
          ? "idle"
          : "stopped"
    );
  }
}


function scheduleNextCycle(delay) {
  if (!enabled) return;

  timer = setTimeout(async () => {
    timer = null;

    try {
      const result =
        await runKnowledgeSyncCycle();

      if (result.status === "failed") {
        enabled = false;

        console.warn(
          "[KnowledgeSyncWorker] Paused after first failure."
        );

        return;
      }

      if (enabled) {
        scheduleNextCycle(INTERVAL_MS);
      }

    } catch (error) {
      enabled = false;

      console.error(
        "[KnowledgeSyncWorker] Stopped:",
        error.message
      );
    }

  }, delay);
}


export function startKnowledgeSyncWorker() {
  if (
    process.env.ATHENA_KNOWLEDGE_SYNC !== "true"
  ) {
    console.log(
      "[KnowledgeSyncWorker] Disabled."
    );

    return false;
  }

  if (enabled) return false;

  enabled = true;

  console.log(
    "[KnowledgeSyncWorker] Started."
  );

  scheduleNextCycle(INTERVAL_MS);

  return true;
}

export function stopKnowledgeSyncWorker() {
  enabled = false;

  if (timer) {
    clearTimeout(timer);
    timer = null;
  }

  console.log(
    "[KnowledgeSyncWorker] Stopped."
  );
}

export function getKnowledgeSyncStatus() {
  return {
    enabled,
    running,
    consecutiveFailures,
    ...statistics
  };
}


export function runKnowledgeSyncCycle() {
    return workerLifecycle.run(
        runKnowledgeSyncCycleInternal,
        { status: "stopping" }
    );
}
