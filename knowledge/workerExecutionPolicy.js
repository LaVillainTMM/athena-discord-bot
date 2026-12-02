
export const WORKER_STATES = Object.freeze({

  READY: "ready",

  RUNNING: "running",

  COMPLETED: "completed",

  HELD: "held_after_failure",

  DISABLED: "disabled"
});

export const WORKER_LIMITS = Object.freeze({

  MAX_ATTEMPTS: 1,

  MAX_CONCURRENT_EXECUTIONS: 1,

  INVENTORY_BATCH_SIZE: 25,

  REVIEW_BATCH_SIZE: 25,

  SYNC_BATCH_SIZE: 5,

  INDEX_BATCH_SIZE: 5,

  INTERVAL_MS: 120000
});

export function canClaimWorker(
  state,
  options = {}
) {

  if (!state) return true;

  if (
    state.status === WORKER_STATES.READY
  ) return true;

  if (
    state.status === WORKER_STATES.COMPLETED &&
    options.continuous === true &&
    state.endOfCollection !== true
  ) return true;

  return false;
}

export function requiresWorkerRecovery(
  state
) {

  return Boolean(

    state &&

    [

      WORKER_STATES.RUNNING,

      WORKER_STATES.HELD

    ].includes(state.status)
  );
}
