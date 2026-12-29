
import {
  admin,
  firestore
} from "../firebase.js";

const RECOVERABLE_WORKERS = new Set([

  "knowledge_inventory",

  "legacy_review_v1",

  "universal_index",

  "category_sync_v1",

"knowledge_sync",
"worker_status_sync"
]);

async function recoverWorker() {

  const workerId = process.argv[2];

  const confirmation = process.argv[3];

  if (
    !RECOVERABLE_WORKERS.has(workerId) ||
    confirmation !== "--confirm-stopped"
  ) {

    throw new Error(
      "A valid worker and --confirm-stopped are required"
    );
  }

  const workerRef = firestore
    .collection("athena_worker_status")
    .doc(workerId);

  const auditRef = firestore
    .collection("athena_worker_recovery_audit")
    .doc();

  const result =
    await firestore.runTransaction(

      async tx => {

        const snapshot =
          await tx.get(workerRef);

        if (!snapshot.exists) {

          throw new Error(
            "Worker state does not exist"
          );
        }

        const state = snapshot.data();

        if (
          ![
            "running",
            "held_after_failure"
          ].includes(state.status)
        ) {

          throw new Error(
            "Worker does not require recovery"
          );
        }

        if(state.leaseVersion===1&&state.status==="running"&&state.leaseUntil>Date.now())throw Error("Managed lease is still active; wait for expiry.");

        const timestamp =
          admin.firestore.FieldValue
            .serverTimestamp();

        tx.create(auditRef, {

          workerId,

          previousStatus: state.status,

          previousTotalInspected:
            state.totalInspected || 0,

          recoveryType:
            "manual_operator_authorization",

          recoveredAt: timestamp,

          automaticRetry: false,

          schemaVersion: 1
        });

        tx.update(workerRef, {

          status: "ready",

          recoveredAt: timestamp,

          recoveryAuditId: auditRef.id,

          automaticRetry: false
        });

        return {

          workerId,

          status: "ready",

          preservedTotalInspected:
            state.totalInspected || 0
        };
      },

      { maxAttempts: 1 }
    );

  console.log(
    "[WorkerRecovery] Completed:",
    JSON.stringify(result)
  );
}

recoverWorker().catch(error => {

  console.error(
    "[WorkerRecovery] Failed:",
    error.code || error.message
  );

  process.exitCode = 1;
});
