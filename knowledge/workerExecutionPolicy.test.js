
import assert from "node:assert/strict";

import {

  canClaimWorker,

  requiresWorkerRecovery,

  WORKER_LIMITS

} from "./workerExecutionPolicy.js";

assert.equal(
  canClaimWorker(null),
  true
);

assert.equal(
  canClaimWorker({ status: "ready" }),
  true
);

assert.equal(
  canClaimWorker({ status: "running" }),
  false
);

assert.equal(
  canClaimWorker({
    status: "held_after_failure"
  }),
  false
);

assert.equal(
  canClaimWorker({
    status: "completed"
  }),
  false
);

assert.equal(
  canClaimWorker({
    status: "completed"
  }, {
    continuous: true
  }),
  true
);

assert.equal(
  canClaimWorker({
    status: "completed",
    endOfCollection: true
  }, {
    continuous: true
  }),
  false
);

assert.equal(
  requiresWorkerRecovery({
    status: "running"
  }),
  true
);

assert.equal(
  requiresWorkerRecovery({
    status: "held_after_failure"
  }),
  true
);

assert.equal(
  requiresWorkerRecovery({
    status: "completed"
  }),
  false
);

assert.equal(
  WORKER_LIMITS.MAX_ATTEMPTS,
  1
);

assert.equal(
  WORKER_LIMITS.MAX_CONCURRENT_EXECUTIONS,
  1
);

console.log(
  "PASS: 12 worker execution policy checks"
);
