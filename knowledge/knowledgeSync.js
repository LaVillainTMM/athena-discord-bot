import {
  admin,
  firestore,
  rtdb
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  validateKnowledgeId
} from "./knowledgeRelationships.js";

import {
  KNOWLEDGE_CACHE_PATH,
  isCacheEligible,
  buildCacheRecord,
  validateCacheRecord
} from "./knowledgeSyncPolicy.js";

import {
  evaluateCacheReplacement
} from "./knowledgeRevisionPolicy.js";

import {
  verifyKnowledgeDistribution,
  verifyDistributionInTransaction
} from "./knowledgeDistributionGateRepository.js";

let synchronizationRunning = false;

function synchronizationError(
  knowledgeId,
  code
) {
  const error = new Error(
    "Knowledge synchronization held"
  );

  error.code = code;
  error.knowledgeId = knowledgeId;
  error.automaticRetry = false;

  return error;
}

function confirmedAbsence(authorization) {
  return (
    authorization.reason === "knowledge_missing" ||
    authorization.reason === "sharing_not_authorized"
  );
}

function sameCacheVersion(current, expected) {
  return Boolean(
    current &&
    expected &&
    current.knowledgeId === expected.knowledgeId &&
    current.revision === expected.revision &&
    current.evidenceRevision === expected.evidenceRevision &&
    current.integrityHash === expected.integrityHash &&
    current.cachedAt === expected.cachedAt
  );
}

function matchesAuthoritative(
  cached,
  expected
) {
  return Boolean(
    validateCacheRecord(cached) &&
    cached.knowledgeId === expected.knowledgeId &&
    cached.revision === expected.revision &&
    cached.evidenceRevision === expected.evidenceRevision &&
    cached.integrityHash === expected.integrityHash
  );
}

async function readAuthorization(knowledgeId) {
  try {
    return await verifyKnowledgeDistribution(
      knowledgeId
    );
  } catch {
    throw synchronizationError(
      knowledgeId,
      "distribution_verification_failed"
    );
  }
}

async function removeMatchingCache(
  cacheRef,
  expected
) {
  return cacheRef.transaction(current => {
    if (sameCacheVersion(current, expected)) {
      return null;
    }

    return;
  });
}


// ==================================================
// 1. AUTHORIZED KNOWLEDGE SYNCHRONIZATION
// ==================================================

export async function synchronizeKnowledgeRecord(
  knowledgeId,
  { restoreOnly = false } = {}
) {
  validateKnowledgeId(knowledgeId);

  const firestoreRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const cacheRef = rtdb.ref(
    `${KNOWLEDGE_CACHE_PATH}/${knowledgeId}`
  );

  const authorization =
    await readAuthorization(knowledgeId);

  if (!authorization.authorized) {
    if (confirmedAbsence(authorization)) {
      await invalidateKnowledgeCache(knowledgeId);

      return {
        knowledgeId,
        status:
          authorization.reason === "knowledge_missing"
            ? "missing"
            : "not_eligible",
        automaticRetry: false
      };
    }

    throw synchronizationError(
      knowledgeId,
      authorization.reason ||
        "distribution_not_authorized"
    );
  }

  const record = authorization.record;

  if (!isCacheEligible(record)) {
    await invalidateKnowledgeCache(knowledgeId);

    return {
      knowledgeId,
      status: "not_eligible",
      automaticRetry: false
    };
  }

  const payload = buildCacheRecord(
    knowledgeId,
    record
  );

  let replacementDecision = null;
  let writeResult;

  try {
    writeResult = await cacheRef.transaction(
      current => {
        if (restoreOnly && current !== null) {
          replacementDecision = {
            allowed: false,
            reason: "cache_already_exists"
          };

          return;
        }

        replacementDecision =
          evaluateCacheReplacement(
            current,
            payload
          );

        if (!replacementDecision.allowed) {
          return;
        }

        return payload;
      }
    );
  } catch {
    throw synchronizationError(
      knowledgeId,
      "cache_write_unconfirmed"
    );
  }

  if (!writeResult.committed) {
    if (
      restoreOnly &&
      replacementDecision?.reason ===
        "cache_already_exists"
    ) {
      return {
        knowledgeId,
        status: "cache_already_exists",
        automaticRetry: false
      };
    }

    throw synchronizationError(
      knowledgeId,
      replacementDecision?.reason ||
        "cache_transaction_rejected"
    );
  }

  let confirmed = false;
  let confirmationFailed = false;

  try {
    confirmed = await firestore.runTransaction(
      async tx => {
        const confirmation =
          await verifyDistributionInTransaction(
            tx,
            knowledgeId
          );

        if (!confirmation.authorized) {
          return false;
        }

        const current = confirmation.record;

        if (
          !isCacheEligible(current) ||
          current.revision !== record.revision ||
          current.evidenceRevision !==
            record.evidenceRevision
        ) {
          return false;
        }

        const latestPayload = buildCacheRecord(
          knowledgeId,
          current
        );

        if (
          latestPayload.integrityHash !==
          payload.integrityHash
        ) {
          return false;
        }

        tx.update(firestoreRef, {
          syncStatus: "synced",
          syncedRevision: record.revision,
          syncedEvidenceRevision:
            record.evidenceRevision,
          syncedAt:
            admin.firestore.FieldValue
              .serverTimestamp()
        });

        return true;
      },
      { maxAttempts: 1 }
    );
  } catch {
    confirmationFailed = true;
  }

  if (!confirmed) {
    try {
      await removeMatchingCache(
        cacheRef,
        payload
      );
    } catch {
      throw synchronizationError(
        knowledgeId,
        "unconfirmed_cache_cleanup_failed"
      );
    }

    if (confirmationFailed) {
      throw synchronizationError(
        knowledgeId,
        "sync_confirmation_failed"
      );
    }

    return {
      knowledgeId,
      status: "changed_during_sync",
      automaticRetry: false
    };
  }

  console.log(
    `[KnowledgeSync] Synchronized ${knowledgeId} ` +
    `revision ${record.revision}`
  );

  return {
    knowledgeId,
    revision: record.revision,
    evidenceRevision: record.evidenceRevision,
    status: "synced",
    automaticRetry: false
  };
}


// ==================================================
// 2. AUTHORIZED KNOWLEDGE RETRIEVAL
// ==================================================

export async function getSynchronizedKnowledge(
  knowledgeId
) {
  validateKnowledgeId(knowledgeId);

  const authorization =
    await readAuthorization(knowledgeId);

  if (!authorization.authorized) {
    return null;
  }

  const authoritative = authorization.record;

  if (!isCacheEligible(authoritative)) {
    return null;
  }

  let cacheValidated = false;

  try {
    const snapshot = await rtdb
      .ref(`${KNOWLEDGE_CACHE_PATH}/${knowledgeId}`)
      .once("value");

    const cached = snapshot.val();

    const expected = buildCacheRecord(
      knowledgeId,
      authoritative
    );

    cacheValidated = matchesAuthoritative(
      cached,
      expected
    );
  } catch {
    console.warn(
      "[KnowledgeSync] Cache validation unavailable"
    );
  }

  // Firestore remains authoritative.
  // Never return unverified cached content.

  return {
    ...authoritative,
    knowledgeId,
    retrievalSource: "firestore",
    cacheValidated
  };
}


// ==================================================
// 3. BOUNDED PENDING SYNCHRONIZATION
// ==================================================

export async function synchronizePendingKnowledge(
  limit = 5
) {
  if (
    process.env.ATHENA_KNOWLEDGE_SYNC !== "true"
  ) {
    return {
      status: "disabled",
      processed: 0,
      automaticRetry: false
    };
  }

  if (synchronizationRunning) {
    return {
      status: "busy",
      processed: 0,
      automaticRetry: false
    };
  }

  synchronizationRunning = true;

  let processed = 0;
  let synchronized = 0;
  let skipped = 0;

  try {
    const safeLimit = Math.max(
      1,
      Math.min(
        5,
        Math.floor(Number(limit) || 5)
      )
    );

    const snapshot = await firestore
      .collection(COLLECTIONS.knowledge)
      .where("syncStatus", "==", "pending")
      .limit(safeLimit)
      .get();

    for (const doc of snapshot.docs) {
      processed++;

      if (!isCacheEligible(doc.data())) {
        skipped++;
        continue;
      }

      const result =
        await synchronizeKnowledgeRecord(doc.id);

      if (result.status !== "synced") {
        throw synchronizationError(
          doc.id,
          "pending_sync_not_confirmed"
        );
      }

      synchronized++;
    }

    return {
      status: "finished",
      processed,
      synchronized,
      skipped,
      failed: 0,
      automaticRetry: false
    };
  } finally {
    synchronizationRunning = false;
  }
}


// ==================================================
// 4. CONDITIONAL CACHE INVALIDATION
// ==================================================

export async function invalidateKnowledgeCache(
  knowledgeId
) {
  validateKnowledgeId(knowledgeId);

  const cacheRef = rtdb.ref(
    `${KNOWLEDGE_CACHE_PATH}/${knowledgeId}`
  );

  const snapshot = await cacheRef.once("value");

  const cached = snapshot.val();

  if (cached === null) {
    return {
      knowledgeId,
      status: "already_absent",
      automaticRetry: false
    };
  }

  const authorization =
    await readAuthorization(knowledgeId);

  if (
    !authorization.authorized &&
    !confirmedAbsence(authorization)
  ) {
    throw synchronizationError(
      knowledgeId,
      authorization.reason ||
        "distribution_not_authorized"
    );
  }

  if (
    authorization.authorized &&
    isCacheEligible(authorization.record)
  ) {
    const expected = buildCacheRecord(
      knowledgeId,
      authorization.record
    );

    if (matchesAuthoritative(cached, expected)) {
      return {
        knowledgeId,
        status: "cache_current",
        automaticRetry: false
      };
    }

    // Authorized knowledge must be reconciled
    // rather than deleted as an obsolete record.

    return {
      knowledgeId,
      status: "reconciliation_required",
      automaticRetry: false
    };
  }

  if (
    !cached ||
    cached.knowledgeId !== knowledgeId
  ) {
    throw synchronizationError(
      knowledgeId,
      "cache_identity_conflict"
    );
  }

  const result = await removeMatchingCache(
    cacheRef,
    cached
  );

  return {
    knowledgeId,
    status: result.committed
      ? "invalidated"
      : "cache_changed",
    automaticRetry: false
  };
}
