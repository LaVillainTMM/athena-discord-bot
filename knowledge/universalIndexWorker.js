import { randomUUID } from "node:crypto";
import { workerLifecycle } from "./workerLifecycle.js";
import { admin, firestore } from "../firebase.js";
import { COLLECTIONS } from "./knowledgeRepository.js";
import { indexKnowledgeRecord } from "./universalIndexRepository.js";
import { initializeCategoryDirectory } from "./universalCategoryRepository.js";
import { canClaimWorker, WORKER_LIMITS } from "./workerExecutionPolicy.js";

const BATCH_SIZE = WORKER_LIMITS.INDEX_BATCH_SIZE;

const stateRef = firestore
  .collection("athena_worker_status")
  .doc("universal_index");

const timestamp = () =>
  admin.firestore.FieldValue.serverTimestamp();

let running = false;
let nextTimer = null;

async function finish(executionId, fields) {
  await firestore.runTransaction(async tx => {
    const snapshot = await tx.get(stateRef);
    const state = snapshot.data();

    if (
      !snapshot.exists ||
      state.status !== "running" ||
      state.executionId !== executionId
    ) {
      throw new Error("Index worker ownership lost");
    }

    tx.update(stateRef, {
      ...fields,
      finishedAt: timestamp(),
      automaticRetry: false
    });
  }, { maxAttempts: 1 });
}

async function runBatch() {
  if (process.env.ATHENA_INDEX_WORKER !== "true") {
    console.log("[UniversalIndexWorker] Disabled.");
    return false;
  }

  if (running) return false;

  running = true;

  const executionId = randomUUID();

  let claimed = false;
  let knowledgeId = null;

  try {
    const state = await firestore.runTransaction(async tx => {
      const snapshot = await tx.get(stateRef);

      const previous = snapshot.exists
        ? snapshot.data()
        : null;

      if (!canClaimWorker(previous, { continuous: true })) {
        return null;
      }

      tx.set(stateRef, {
        status: "running",
        executionId,
        startedAt: timestamp(),
        automaticRetry: false
      }, { merge: true });

      return previous || {};
    }, { maxAttempts: 1 });

    if (!state) {
      console.log(
        "[UniversalIndexWorker] Batch blocked or scan completed."
      );

      return false;
    }

    claimed = true;

    let categories = state.categories;

    if (state.directoryInitialized !== true) {
      const directory =
        await initializeCategoryDirectory();

      categories = directory.categories;
    }

    let query = firestore
      .collection(COLLECTIONS.knowledge)
      .orderBy(admin.firestore.FieldPath.documentId())
      .limit(BATCH_SIZE);

    if (state.cursor) {
      query = query.startAfter(state.cursor);
    }

    const snapshot = await query.get();

    let indexed = 0;
    let skipped = 0;

    let cursor = state.cursor || null;

    for (const doc of snapshot.docs) {
      knowledgeId = doc.id;

      const result =
        await indexKnowledgeRecord(knowledgeId);

      if (result.status === "indexed") {
        indexed++;
      } else if ([
        "unsupported_id",
        "missing",
        "not_authorized",
        "audit_not_authorized"
      ].includes(result.status)) {
        skipped++;
      } else {
        throw Object.assign(
          new Error("Unexpected index result"),
          { code: "index_result_unconfirmed" }
        );
      }

      cursor = knowledgeId;
    }

    knowledgeId = null;

    const endOfCollection =
      snapshot.size < BATCH_SIZE;

    const previousTotal =
      state.totalInspected ?? state.inspected ?? 0;

    await finish(executionId, {
      status: "completed",
      cursor,
      inspected: snapshot.size,
      totalInspected: previousTotal + snapshot.size,
      indexed,
      skipped,
      endOfCollection,
      directoryInitialized: true,
      categories:
        Number.isSafeInteger(categories)
          ? categories
          : null,
      completedAt: timestamp(),
      lastFailure: null
    });

    console.log(
      "[UniversalIndexWorker] Batch completed:",
      JSON.stringify({
        inspected: snapshot.size,
        indexed,
        skipped,
        endOfCollection
      })
    );

    return !endOfCollection;

  } catch (error) {
    console.error(
      "[UniversalIndexWorker] Failed:",
      error.code || "index_failed"
    );

    if (claimed) {
      try {
        await finish(executionId, {
          status: "held_after_failure",
          failedAt: timestamp(),

          lastFailure: {
            executionId,

            code:
              typeof error.code === "string"
                ? error.code.slice(0, 100)
                : "index_failed",

            knowledgeId:
              typeof knowledgeId === "string" &&
              /^[a-f0-9]{64}$/.test(knowledgeId)
                ? knowledgeId
                : null,

            automaticRetry: false,

            recordedAt: timestamp()
          }
        });
      } catch {
        console.error(
          "[UniversalIndexWorker] Recovery required."
        );
      }
    }

    return false;

  } finally {
    running = false;
  }
}

export async function startUniversalIndexWorker() {
  if (nextTimer !== null || running) {
    return false;
  }

  const more =
    await workerLifecycle.run(runBatch, false);

  if (more === true && nextTimer === null) {
    nextTimer = setTimeout(() => {
      nextTimer = null;

      void startUniversalIndexWorker().catch(() => {
        console.error(
          "[UniversalIndexWorker] Scheduling failed."
        );
      });

    }, WORKER_LIMITS.INTERVAL_MS);

    nextTimer.unref();
  }

  return more;
}
