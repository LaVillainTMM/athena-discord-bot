import {
  classifySynchronizationState
} from "./knowledgeRevisionPolicy.js";

export const RECONCILIATION_ACTIONS =
  Object.freeze({

    SYNCHRONIZE: "synchronize",

    REFRESH: "refresh",

    INVALIDATE: "invalidate",

    PRESERVE: "preserve",

    HOLD: "hold"

  });

export function planReconciliation({

  knowledgeId,

  authoritative = null,

  cached = null,

  authorized = false,

  now = Date.now()

} = {}) {

  if (
    typeof knowledgeId !== "string" ||
    !/^[a-f0-9]{64}$/.test(knowledgeId)
  ) {

    throw new Error(
      "Invalid reconciliation knowledge ID"
    );
  }

  function result(
    classification,
    action,
    reason
  ) {

    return Object.freeze({

      knowledgeId,

      classification,

      action,

      reason,

      automaticRetry: false

    });
  }

  const A = RECONCILIATION_ACTIONS;

  if (

    (authoritative &&
      authoritative.knowledgeId !== knowledgeId) ||

    (cached &&
      cached.knowledgeId !== knowledgeId)

  ) {

    return result(
      "identity_conflict",
      A.HOLD,
      "knowledge_identity_mismatch"
    );
  }

  const classification =
    classifySynchronizationState(

      authoritative,

      cached,

      authorized,

      now

    );

  switch (classification) {

    case "synchronization_required":

    case "revision_update_required":

      return result(
        classification,
        A.SYNCHRONIZE,
        "approved_knowledge_update"
      );

    case "refresh_required":

      return result(
        classification,
        A.REFRESH,
        "cache_expired"
      );

    case "invalidation_required":

      return result(
        classification,
        A.INVALIDATE,
        "authorization_or_source_missing"
      );

    case "cache_current":

    case "not_distributed":

      return result(
        classification,
        A.PRESERVE,
        "no_change_required"
      );

    case "review_required":

      return result(
        classification,
        A.HOLD,
        "integrity_or_revision_conflict"
      );

    default:

      return result(
        "unknown_classification",
        A.HOLD,
        "unsupported_reconciliation_state"
      );
  }
}
