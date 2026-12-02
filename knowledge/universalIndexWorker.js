import { workerLifecycle } from "./workerLifecycle.js";

import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  indexKnowledgeRecord
} from "./universalIndexRepository.js";

import {
  initializeCategoryDirectory
} from "./universalCategoryRepository.js";

const BATCH_SIZE = 5;

const stateRef = firestore
  .collection("athena_worker_status")
  .doc("universal_index");

let running = false;

async function startUniversalIndexWorkerInternal() {

  if (
    process.env.ATHENA_INDEX_WORKER !== "true"
  ) {
    console.log(
      "[UniversalIndexWorker] Disabled."
    );

    return;
  }

  if (running) return;

  running = true;

  let claimed = false;

  try {

    const state = await firestore.runTransaction(
      async tx => {

        const snapshot =
          await tx.get(stateRef);

        const previous = snapshot.exists
          ? snapshot.data()
          : {};

        if (
          previous.status === "running" ||
          previous.status === "held_after_failure" ||
          previous.status === "completed"
        ) {
          return null;
        }

        tx.set(
          stateRef,
          {
            status: "running",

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
        "[UniversalIndexWorker] Batch already claimed, completed or held."
      );

      return;
    }

    claimed = true;

    const directory =
      await initializeCategoryDirectory();

    console.log(
      "[UniversalIndexWorker] Categories:",
      directory.categories
    );

    let query = firestore
      .collection(COLLECTIONS.knowledge)
      .orderBy(
        admin.firestore.FieldPath.documentId()
      )
      .limit(BATCH_SIZE);

    if (state.cursor) {
      query = query.startAfter(
        state.cursor
      );
    }

    const snapshot = await query.get();

    let indexed = 0;
    let skipped = 0;

    let cursor = state.cursor || null;

    for (const doc of snapshot.docs) {

      const result =
        await indexKnowledgeRecord(doc.id);

      if (result.status === "indexed") {
        indexed++;
      } else {
        skipped++;
      }

      cursor = doc.id;
    }

    await stateRef.set({
      status: "completed",

      cursor,

      inspected: snapshot.size,

      indexed,

      skipped,

      endOfCollection:
        snapshot.size < BATCH_SIZE,

      automaticRetry: false,

      completedAt:
        admin.firestore.FieldValue
          .serverTimestamp()
    }, {
      merge: true
    });

    console.log(
      "[UniversalIndexWorker] Batch completed:",
      JSON.stringify({
        inspected: snapshot.size,
        indexed,
        skipped
      })
    );

  } catch (error) {

    console.error(
      "[UniversalIndexWorker] Failed:",
      error.message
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
          "[UniversalIndexWorker] Unable to publish failure status."
        );
      }
    }

  } finally {
    running = false;
  }
}


export function startUniversalIndexWorker() {
    return workerLifecycle.run(
        startUniversalIndexWorkerInternal,
        false
    );
}
