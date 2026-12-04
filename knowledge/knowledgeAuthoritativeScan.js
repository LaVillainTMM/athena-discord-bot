const MAX_BATCH_SIZE = 5;
const validId = value =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function scanError(code, knowledgeId = null) {
  return Object.assign(new Error("Authoritative scan held"), {
    code, knowledgeId, automaticRetry: false
  });
}

export async function scanAuthoritativeBatch({
  records,
  batchSize = MAX_BATCH_SIZE,
  verify,
  readCache,
  synchronize
} = {}) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 ||
      batchSize > MAX_BATCH_SIZE || !Array.isArray(records) ||
      records.length > batchSize) {
    throw scanError("invalid_scan_batch");
  }

  if ([verify, readCache, synchronize].some(fn => typeof fn !== "function")) {
    throw scanError("invalid_scan_dependencies");
  }

  const seen = new Set();
  for (const entry of records) {
    if (!entry || typeof entry.id !== "string" ||
        !entry.id || seen.has(entry.id)) {
      throw scanError("invalid_scan_record");
    }
    seen.add(entry.id);
  }

  const statistics = {
    inspected: 0, authorized: 0, existing: 0,
    restored: 0, skipped: 0
  };

  for (const { id: knowledgeId } of records) {
    statistics.inspected++;
    if (!validId(knowledgeId)) {
      statistics.skipped++;
      continue;
    }

    let authorization;
    try {
      authorization = await verify(knowledgeId);
    } catch {
      throw scanError("scan_authorization_failed", knowledgeId);
    }

    if (authorization?.authorized !== true) {
      if (authorization?.authorized === false &&
          ["knowledge_missing", "sharing_not_authorized"].includes(authorization.reason)) {
        statistics.skipped++;
        continue;
      }
      throw scanError(authorization?.reason || "scan_authorization_unconfirmed", knowledgeId);
    }

    if (authorization.record?.knowledgeId !== knowledgeId) {
      throw scanError("scan_identity_mismatch", knowledgeId);
    }
    if (authorization.record.cacheEligible !== true) {
      statistics.skipped++;
      continue;
    }
    statistics.authorized++;

    let cached;
    try {
      cached = await readCache(knowledgeId);
    } catch {
      throw scanError("scan_cache_read_failed", knowledgeId);
    }
    if (cached === undefined) {
      throw scanError("scan_cache_read_unconfirmed", knowledgeId);
    }
    if (cached !== null) {
      statistics.existing++;
      continue;
    }

    let result;
    try {
      result = await synchronize(knowledgeId, { restoreOnly: true });
    } catch {
      throw scanError("scan_restoration_failed", knowledgeId);
    }
    if (result?.knowledgeId !== undefined && result.knowledgeId !== knowledgeId) {
      throw scanError("scan_identity_mismatch", knowledgeId);
    }
    if (result?.status === "cache_already_exists") {
      statistics.existing++;
      continue;
    }
    if (result?.status !== "synced") {
      throw scanError("scan_restoration_unconfirmed", knowledgeId);
    }
    statistics.restored++;
  }

  return {
    statistics,
    nextCursor: records.length === batchSize ? records.at(-1).id : null,
    automaticRetry: false
  };
}
