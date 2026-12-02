import { evaluateCacheReplacement } from "./knowledgeRevisionPolicy.js";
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

let synchronizationRunning = false;

export async function synchronizeKnowledgeRecord(
  knowledgeId
) {

  validateKnowledgeId(knowledgeId);

  const firestoreRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const cacheRef = rtdb.ref(
    `${KNOWLEDGE_CACHE_PATH}/${knowledgeId}`
  );

  const snapshot = await firestoreRef.get();

    if (!snapshot.exists) {

    await invalidateKnowledgeCache(
      knowledgeId
    );

    return {
      knowledgeId,
      status: "missing"
    };
  }

  const record = snapshot.data();

  if (!isCacheEligible(record)) {

    await invalidateKnowledgeCache(
      knowledgeId
    );

    return {
      knowledgeId,
      status: "not_eligible"
    };
  }
  const payload = buildCacheRecord(
    knowledgeId,
    record
  );

  let replacementDecision = null;

  const result = await cacheRef.transaction(
    current => {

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

  if (!result.committed) {

    const error = new Error(
      "Knowledge synchronization rejected"
    );

    error.code =
      replacementDecision?.reason ||
      "cache_transaction_rejected";

    throw error;
  }

  const confirmed =
    await firestore.runTransaction(async tx => {

      const latest = await tx.get(firestoreRef);

      if (!latest.exists) return false;

      const current = latest.data();

            if (
        !isCacheEligible(current) ||
        current.revision !== record.revision ||
          current.evidenceRevision !== record.evidenceRevision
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
        syncedEvidenceRevision: record.evidenceRevision,

        syncedAt:
          admin.firestore.FieldValue
            .serverTimestamp()
      });

      return true;
    }, { maxAttempts: 1 });

  if (!confirmed) {

    await cacheRef.transaction(current => {

            if (
        current?.revision === payload.revision &&
          current?.evidenceRevision === payload.evidenceRevision &&
        current?.integrityHash ===
          payload.integrityHash &&
        current?.cachedAt === payload.cachedAt
      ) {
        return null;
      }

      return;
    });

    return {
      knowledgeId,
      status: "changed_during_sync"
    };
  }

  console.log(
    `[KnowledgeSync] Synchronized ${knowledgeId} ` +
    `revision ${record.revision}`
  );

  return {
    knowledgeId,
    revision: record.revision,
    status: "synced"
  };
}

export async function getSynchronizedKnowledge(
  knowledgeId
) {

  validateKnowledgeId(knowledgeId);

  // Firestore remains authoritative during
  // the initial synchronization phase.

  const snapshot = await firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId)
    .get();

  if (!snapshot.exists) return null;

  const authoritative = snapshot.data();

  if (!isCacheEligible(authoritative)) {
    return null;
  }

  try {

    const cachedSnapshot = await rtdb
      .ref(`${KNOWLEDGE_CACHE_PATH}/${knowledgeId}`)
      .once("value");

    const cached = cachedSnapshot.val();

    const expected = buildCacheRecord(
      knowledgeId,
      authoritative
    );

    if (
      validateCacheRecord(cached) &&
      cached.revision === authoritative.revision &&
        cached.evidenceRevision === authoritative.evidenceRevision &&
      cached.integrityHash ===
        expected.integrityHash
    ) {

      return {
        ...authoritative,
        retrievalSource: "realtime_database"
      };
    }

  } catch (error) {

    console.warn(
      "[KnowledgeSync] Cache unavailable:",
      error.message
    );
  }

  return {
    ...authoritative,
    knowledgeId,
    retrievalSource: "firestore"
  };
}

export async function synchronizePendingKnowledge(
  limit = 5
) {

  if (synchronizationRunning) {
    return {
      status: "busy",
      processed: 0
    };
  }

  synchronizationRunning = true;

  let processed = 0;
  let synchronized = 0;
  let failed = 0;

  try {

    const safeLimit = Math.max(
      1,
      Math.min(
        20,
        Math.floor(Number(limit) || 5)
      )
    );

    const snapshot = await firestore
      .collection(COLLECTIONS.knowledge)
      .where("syncStatus", "==", "pending")
      .limit(safeLimit)
      .get();

    for (const doc of snapshot.docs) {

      try {

        const result =
          await synchronizeKnowledgeRecord(doc.id);

        processed++;

        if (result.status === "synced") {
          synchronized++;
        }

      } catch (error) {

        failed++;

        console.error(
          "[KnowledgeSync] Failed:",
          doc.id,
          error.message
        );
      }
    }

    return {
      status: "finished",
      processed,
      synchronized,
      failed
    };

  } finally {

    synchronizationRunning = false;
  }
}
export async function invalidateKnowledgeCache(
  knowledgeId
) {

  validateKnowledgeId(knowledgeId);

  const firestoreRef = firestore
    .collection(COLLECTIONS.knowledge)
    .doc(knowledgeId);

  const cacheRef = rtdb.ref(
    `${KNOWLEDGE_CACHE_PATH}/${knowledgeId}`
  );

  const cachedSnapshot =
    await cacheRef.once("value");

  const cached = cachedSnapshot.val();

  if (!cached) {
    return {
      knowledgeId,
      status: "already_absent"
    };
  }

  const snapshot = await firestoreRef.get();

  if (
    snapshot.exists &&
    isCacheEligible(snapshot.data())
  ) {

    const expected = buildCacheRecord(
      knowledgeId,
      snapshot.data()
    );

    if (
      validateCacheRecord(cached) &&
      cached.revision === expected.revision &&
        cached.evidenceRevision === expected.evidenceRevision &&
      cached.integrityHash ===
        expected.integrityHash
    ) {
      return {
        knowledgeId,
        status: "cache_current"
      };
    }
  }

  const result = await cacheRef.transaction(
    current => {

      if (
        current &&
        current.revision === cached.revision &&
          current.evidenceRevision === cached.evidenceRevision &&
        current.integrityHash ===
          cached.integrityHash &&
        current.cachedAt === cached.cachedAt
      ) {
        return null;
      }

      return;
    }
  );

  return {
    knowledgeId,
    status: result.committed
      ? "invalidated"
      : "cache_changed"
  };
}
