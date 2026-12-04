import {
  verifyKnowledgeDistribution
} from "./knowledgeDistributionGateRepository.js";

import { scanAuthoritativeBatch } from "./knowledgeAuthoritativeScan.js";
import { planReconciliation } from "./knowledgeReconciliationPolicy.js";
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
let authoritativeCursor = null;

const statistics = {
  cycles: 0,
  inspected: 0,
  synchronized: 0,
  refreshed: 0,
  restored: 0,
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

    let result;

    try {

      result =
        await synchronizeKnowledgeRecord(doc.id);

    } catch (error) {

      throw reconciliationError(
        error.code || "pending_sync_failed",
        doc.id
      );
    }

    if (result.status !== "synced") {

      throw reconciliationError(
        "pending_sync_not_confirmed",
        doc.id
      );
    }

    statistics.synchronized++;
  }

  pendingCursor =
    snapshot.size < BATCH_SIZE
      ? null
      : snapshot.docs[
          snapshot.docs.length - 1
        ].id;
}

function reconciliationError(code, knowledgeId) {

  const error = new Error(
    "Knowledge reconciliation held"
  );

  error.code = code;

  error.knowledgeId = knowledgeId;

  return error;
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

    statistics.inspected++;

    if (!/^[a-f0-9]{64}$/.test(knowledgeId)) {

      throw reconciliationError(
        "invalid_cache_identifier",
        null
      );
    }

    let authorization;

    try {

      authorization =
        await verifyKnowledgeDistribution(
          knowledgeId
        );

    } catch {

      throw reconciliationError(
        "distribution_verification_failed",
        knowledgeId
      );
    }

    if (
      !authorization.authorized &&
      authorization.reason !== "knowledge_missing" &&
      authorization.reason !== "sharing_not_authorized"
    ) {

      throw reconciliationError(
        authorization.reason ||
          "distribution_not_authorized",
        knowledgeId
      );
    }

    const authorized =
      authorization.authorized &&
      isCacheEligible(authorization.record);

    const expected = authorized
      ? buildCacheRecord(
          knowledgeId,
          authorization.record
        )
      : null;

    const plan = planReconciliation({
      knowledgeId,
      authoritative: expected,
      cached,
      authorized
    });

    switch (plan.action) {

      case "preserve":
        break;

      case "hold":

        throw reconciliationError(
          plan.reason,
          knowledgeId
        );

      case "invalidate": {

        const result =
          await invalidateKnowledgeCache(
            knowledgeId
          );

        if (result.status === "invalidated") {

          statistics.invalidated++;

        } else if (
          result.status !== "already_absent" &&
          result.status !== "cache_current"
        ) {

          throw reconciliationError(
            "invalidation_not_confirmed",
            knowledgeId
          );
        }

        break;
      }

      case "refresh":
      case "synchronize": {

        let result;

        try {

          result =
            await synchronizeKnowledgeRecord(
              knowledgeId
            );

        } catch (error) {

          throw reconciliationError(
            error.code || "synchronization_failed",
            knowledgeId
          );
        }

        if (result.status !== "synced") {

          throw reconciliationError(
            "synchronization_not_confirmed",
            knowledgeId
          );
        }

        if (plan.action === "refresh") {

          statistics.refreshed++;

        } else {

          statistics.synchronized++;
        }

        break;
      }

      default:

        throw reconciliationError(
          "unsupported_reconciliation_action",
          knowledgeId
        );
    }
  }

  cacheCursor =
    records.length < BATCH_SIZE
      ? null
      : records[records.length - 1]
          .knowledgeId;
}

async function inspectAuthoritativeRecords() {
  const batchSize = 1;
  let query = firestore
    .collection(COLLECTIONS.knowledge)
    .where("syncStatus", "==", "synced")
    .orderBy(admin.firestore.FieldPath.documentId())
    .limit(batchSize);

  if (authoritativeCursor !== null) {
    query = query.startAfter(authoritativeCursor);
  }

  const snapshot = await query.get();
  const result = await scanAuthoritativeBatch({
    records: snapshot.docs.map(doc => ({ id: doc.id })),
    batchSize,
    verify: verifyKnowledgeDistribution,
    readCache: async id => {
      const cached = await rtdb
        .ref(`${KNOWLEDGE_CACHE_PATH}/${id}`)
        .once("value");
      return cached.val();
    },
    synchronize: (id, options) =>
      synchronizeKnowledgeRecord(id, options)
  });

  statistics.inspected += result.statistics.inspected;
  statistics.restored += result.statistics.restored;
  statistics.synchronized += result.statistics.restored;
  authoritativeCursor = result.nextCursor;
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
      (await controller.loadCheckpoint(
        WORKER_ID,
        executionId
      )) || {};

    if (checkpoint) {
      pendingCursor =
        typeof checkpoint.pendingCursor === "string"
          ? checkpoint.pendingCursor
          : null;

      authoritativeCursor =
        typeof checkpoint.authoritativeCursor === "string"
          ? checkpoint.authoritativeCursor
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
        "restored",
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

    await inspectAuthoritativeRecords();

    
    statistics.lastSuccessfulCycle =
      Date.now();

    await controller.finish(
      WORKER_ID,
      executionId,
      true,
      {
        pendingCursor,
        cacheCursor,
        authoritativeCursor,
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
          false,
          null,
          {
            code: error.code || "sync_failed",
            knowledgeId: error.knowledgeId || null
          }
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

    // A blocked contender must not overwrite the owner's status.
    if (executionId) {
      await publishStatus(
        consecutiveFailures
          ? "held_after_failure"
          : enabled
            ? "idle"
            : "stopped"
      );
    }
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
