import {
  CACHE_SCHEMA_VERSION,
  CACHE_TTL_MS,
  createIntegrityHash,
  isCacheEligible
} from "./knowledgeSyncPolicy.js";

function validRecord(record) {

  return Boolean(

    record &&

    typeof record.knowledgeId === "string" &&

    /^[a-f0-9]{64}$/.test(record.knowledgeId) &&

    record.schemaVersion === CACHE_SCHEMA_VERSION &&

    isCacheEligible(record) &&

    Number.isSafeInteger(record.revision) &&

    record.revision >= 1 &&

    Number.isSafeInteger(record.evidenceRevision) &&

    record.evidenceRevision >= 1 &&

    Number.isSafeInteger(record.cachedAt) &&

    Number.isSafeInteger(record.expiresAt) &&

    record.expiresAt - record.cachedAt ===
      CACHE_TTL_MS &&

    typeof record.integrityHash === "string" &&

    record.integrityHash ===
      createIntegrityHash(record)
  );
}

function decision(allowed, reason) {

  return {
    allowed,
    reason
  };
}

export function evaluateCacheReplacement(
  current,
  incoming,
  now = Date.now()
) {

  if (
    !validRecord(incoming) ||
    incoming.cachedAt > now ||
    incoming.expiresAt <= now
  ) {

    return decision(
      false,
      "invalid_incoming_record"
    );
  }

  if (current == null) {

    return decision(
      true,
      "missing_cache"
    );
  }

  if (!validRecord(current)) {

    return decision(
      false,
      "invalid_existing_record"
    );
  }

  if (current.cachedAt > now) {

    return decision(
      false,
      "invalid_existing_timestamp"
    );
  }

  if (
    current.knowledgeId !==
    incoming.knowledgeId
  ) {

    return decision(
      false,
      "identity_conflict"
    );
  }

  if (

    incoming.revision < current.revision ||

    incoming.evidenceRevision <
      current.evidenceRevision

  ) {

    return decision(
      false,
      "revision_regression"
    );
  }

  const sameRevision =

    incoming.revision === current.revision &&

    incoming.evidenceRevision ===
      current.evidenceRevision;

  if (sameRevision) {

    if (
      current.integrityHash !==
      incoming.integrityHash
    ) {

      return decision(
        false,
        "integrity_conflict"
      );
    }

    if (incoming.cachedAt < current.cachedAt) {

      return decision(
        false,
        "outdated_cache_refresh"
      );
    }

    return decision(
      true,
      "cache_refresh"
    );
  }

  return decision(
    true,
    "revision_advance"
  );
}

export function classifySynchronizationState(
  authoritative,
  cached,
  authorized,
  now = Date.now()
) {

  if (authorized !== true || !authoritative) {

    return cached == null
      ? "not_distributed"
      : "invalidation_required";
  }

  const result = evaluateCacheReplacement(
    cached,
    authoritative,
    now
  );

  if (!result.allowed) {

    if (
      result.reason ===
      "outdated_cache_refresh"
    ) {
      return "cache_current";
    }

    return "review_required";
  }

  if (result.reason === "missing_cache") {

    return "synchronization_required";
  }

  if (result.reason === "revision_advance") {

    return "revision_update_required";
  }

  if (cached.expiresAt <= now) {

    return "refresh_required";
  }

  return "cache_current";
}
