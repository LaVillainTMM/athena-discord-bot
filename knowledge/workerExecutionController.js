
import { randomUUID } from "node:crypto";

import {
  canClaimWorker
} from "./workerExecutionPolicy.js";

export function createWorkerController(
  db,
  timestamp
) {
  const ref = id => db
    .collection("athena_worker_status")
    .doc(id);

  function assertOwnership(doc, executionId) {
    if (
      !doc.exists ||
      doc.data().status !== "running" ||
      doc.data().executionId !== executionId
    ) {
      throw new Error("Worker ownership lost");
    }
  }

  return {

    async claim(id) {
      const executionId = randomUUID();

      return db.runTransaction(async tx => {
        const doc = await tx.get(ref(id));

        const state = doc.exists
          ? doc.data()
          : null;

        if (!canClaimWorker(state, {
          continuous: true
        })) {
          return null;
        }

        tx.set(ref(id), {
          status: "running",
          executionId,
          startedAt: timestamp(),
          automaticRetry: false
        }, { merge: true });

        return executionId;

      }, { maxAttempts: 1 });
    },

    async loadCheckpoint(id, executionId) {
      const doc = await ref(id).get();

      assertOwnership(doc, executionId);

      return doc.data().checkpoint || null;
    },

    async finish(
      id,
      executionId,
      success,
      checkpoint = null,
      failure = null
    ) {
      return db.runTransaction(async tx => {
        const doc = await tx.get(ref(id));

        assertOwnership(doc, executionId);

        const update = {
          status: success
            ? "completed"
            : "held_after_failure",

          finishedAt: timestamp(),

          automaticRetry: false
        };

        if (success && checkpoint !== null) {
          update.checkpoint = checkpoint;
        }

        if (success) {
          update.lastFailure = null;
        } else {
          update.lastFailure = {
            executionId,

            code:
              typeof failure?.code === "string"
                ? failure.code.slice(0, 100)
                : "worker_execution_failed",

            knowledgeId:
              typeof failure?.knowledgeId === "string" &&
              /^[a-f0-9]{64}$/.test(failure.knowledgeId)
                ? failure.knowledgeId
                : null,

            automaticRetry: false,

            recordedAt: timestamp()
          };
        }

        tx.update(ref(id), update);

      }, { maxAttempts: 1 });
    }
  };
}
