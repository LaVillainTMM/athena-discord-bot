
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

  return {

    async claim(id) {

      const executionId = randomUUID();

      return db.runTransaction(

        async tx => {

          const doc =
            await tx.get(ref(id));

          const state =
            doc.exists
              ? doc.data()
              : null;

          if (
            !canClaimWorker(state, {
              continuous: true
            })
          ) {

            return null;
          }

          tx.set(ref(id), {

            status: "running",

            executionId,

            startedAt: timestamp(),

            automaticRetry: false

          }, { merge: true });

          return executionId;
        },

        { maxAttempts: 1 }
      );
    },

    async finish(
      id,
      executionId,
      success
    ) {

      return db.runTransaction(

        async tx => {

          const doc =
            await tx.get(ref(id));

          if (
            !doc.exists ||
            doc.data().status !== "running" ||
            doc.data().executionId !== executionId
          ) {

            throw new Error(
              "Worker ownership lost"
            );
          }

          tx.update(ref(id), {

            status: success
              ? "completed"
              : "held_after_failure",

            finishedAt: timestamp(),

            automaticRetry: false
          });
        },

        { maxAttempts: 1 }
      );
    }
  };
}
