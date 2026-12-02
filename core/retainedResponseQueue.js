
import { randomUUID } from "node:crypto";

/* ======================================================
   ATHENA RETAINED RESPONSE QUEUE
====================================================== */

const queues = new Map();

const MAX_PENDING_PER_GUILD = 50;

function getQueue(guildId) {
  if (!queues.has(guildId)) {
    queues.set(guildId, new Map());
  }

  return queues.get(guildId);
}

function getRecord(guildId, responseId) {
  return queues.get(guildId)?.get(responseId);
}

function snapshot(record) {
  return record ? { ...record } : null;
}

/* ======================================================
   REGISTER ACCEPTED REQUEST
====================================================== */

export function enqueueVoiceRequest({
  guildId,
  channelId,
  discordUserId,
  sessionId,
  text
}) {
  if (
    !guildId ||
    !channelId ||
    !discordUserId ||
    !sessionId ||
    typeof text !== "string" ||
    !text.trim()
  ) {
    throw new Error("Invalid voice request");
  }

  const queue = getQueue(guildId);

  if (queue.size >= MAX_PENDING_PER_GUILD) {
    return {
      accepted: false,
      reason: "queue_full"
    };
  }

  const now = Date.now();

  const record = {
    responseId: randomUUID(),
    guildId,
    channelId,
    discordUserId,
    sessionId,

    request: text.trim(),
    response: null,

    status: "queued",

    // Private until audience access is evaluated.
    visibility: "private",

    deliveryMode: null,
    deliveryAttempts: 0,
    deliveredCharacters: 0,

    createdAt: now,
    updatedAt: now
  };

  queue.set(record.responseId, record);

  return {
    accepted: true,
    record: snapshot(record)
  };
}

/* ======================================================
   CLAIM NEXT REQUEST FOR PROCESSING
====================================================== */

export function claimNextVoiceRequest(guildId) {
  const queue = queues.get(guildId);

  if (!queue) return null;

  // Only one generation operation per guild.
  for (const record of queue.values()) {
    if (record.status === "processing") {
      return null;
    }
  }

  for (const record of queue.values()) {
    if (record.status !== "queued") continue;

    record.status = "processing";
    record.updatedAt = Date.now();

    return snapshot(record);
  }

  return null;
}

/* ======================================================
   RETAIN GENERATED RESPONSE
====================================================== */

export function retainVoiceResponse(
  guildId,
  responseId,
  response
) {
  const record = getRecord(guildId, responseId);

  if (
    !record ||
    record.status !== "processing" ||
    typeof response !== "string" ||
    !response.trim()
  ) {
    return false;
  }

  record.response = response.trim();
  record.status = "awaiting_delivery";
  record.updatedAt = Date.now();

  return true;
}

/* ======================================================
   RETRY FAILED GENERATION
====================================================== */

export function retryVoiceRequest(
  guildId,
  responseId
) {
  const record = getRecord(guildId, responseId);

  if (!record || record.status !== "processing") {
    return false;
  }

  record.status = "queued";
  record.updatedAt = Date.now();

  return true;
}

/* ======================================================
   CLAIM RESPONSE FOR DELIVERY
====================================================== */

export function claimNextVoiceResponse(guildId) {
  const queue = queues.get(guildId);

  if (!queue) return null;

  for (const record of queue.values()) {
    if (record.status === "delivering") {
      return null;
    }
  }

  for (const record of queue.values()) {
    if (record.status !== "awaiting_delivery") {
      continue;
    }

    record.status = "delivering";
    record.deliveryAttempts += 1;
    record.updatedAt = Date.now();

    return snapshot(record);
  }

  return null;
}

/* ======================================================
   PRESERVE RESPONSE WHEN DELIVERY IS INTERRUPTED
====================================================== */

export function deferVoiceResponse(
  guildId,
  responseId
) {
  const record = getRecord(guildId, responseId);

  if (!record || record.status !== "delivering") {
    return false;
  }

  record.status = "awaiting_delivery";
  record.updatedAt = Date.now();

  return true;
}

/* ======================================================
   RECORD CONFIRMED DELIVERY PROGRESS
====================================================== */

export function updateVoiceDeliveryProgress(
  guildId,
  responseId,
  deliveredCharacters
) {
  const record = getRecord(guildId, responseId);

  if (
    !record ||
    record.status !== "delivering" ||
    !Number.isSafeInteger(deliveredCharacters) ||
    deliveredCharacters < record.deliveredCharacters ||
    deliveredCharacters > record.response.length
  ) {
    return false;
  }

  record.deliveredCharacters = deliveredCharacters;
  record.updatedAt = Date.now();

  return true;
}

/* ======================================================
   RETRIEVE REMAINING RESPONSE
====================================================== */

export function getRemainingVoiceResponse(
  guildId,
  responseId
) {
  const record = getRecord(guildId, responseId);

  if (!record || !record.response) {
    return null;
  }

  return record.response.slice(
    record.deliveredCharacters
  );
}

/* ======================================================
   CONFIRM COMPLETED DELIVERY
====================================================== */

export function completeVoiceResponse(
  guildId,
  responseId,
  deliveryMode
) {
  const queue = queues.get(guildId);
  const record = queue?.get(responseId);

  if (
    !record ||
    record.status !== "delivering" ||
    !["voice", "dm"].includes(deliveryMode) ||
    record.deliveredCharacters !== record.response.length
  ) {
    return false;
  }

  record.status = "delivered";
  record.deliveryMode = deliveryMode;
  record.updatedAt = Date.now();

  queue.delete(responseId);

  if (queue.size === 0) {
    queues.delete(guildId);
  }

  return true;
}

/* ======================================================
   QUEUE STATUS
====================================================== */

export function getVoiceQueueStatus(guildId) {
  const records = [
    ...(queues.get(guildId)?.values() ?? [])
  ];

  return {
    total: records.length,

    queued: records.filter(
      r => r.status === "queued"
    ).length,

    processing: records.filter(
      r => r.status === "processing"
    ).length,

    awaitingDelivery: records.filter(
      r => r.status === "awaiting_delivery"
    ).length,

    delivering: records.filter(
      r => r.status === "delivering"
    ).length
  };
}

export function getVoiceResponseRecord(
  guildId,
  responseId
) {
  return snapshot(
    getRecord(guildId, responseId)
  );
}

/* ======================================================
   REQUEST OWNERSHIP AND CANCELLATION
====================================================== */

export function cancelUserVoiceRequests({
  guildId,
  discordUserId
}) {
  const queue = queues.get(guildId);

  if (!queue) return 0;

  let cancelled = 0;

  for (const [responseId, record] of queue) {
    if (record.discordUserId !== discordUserId) {
      continue;
    }

    queue.delete(responseId);
    cancelled++;
  }

  if (queue.size === 0) {
    queues.delete(guildId);
  }

  return cancelled;
}

export function isVoiceRequestActive(
  guildId,
  responseId
) {
  return Boolean(
    getRecord(guildId, responseId)
  );
}

/* ======================================================
   FAILED RESPONSE RETENTION
====================================================== */

export function holdVoiceRequest(
  guildId,
  responseId,
  reason = "processing_failed"
) {
  const record = getRecord(guildId, responseId);

  if (!record) return false;

  record.status = "held";
  record.holdReason = reason;
  record.updatedAt = Date.now();

  return true;
}

export function releaseHeldVoiceRequest(
  guildId,
  responseId
) {
  const record = getRecord(guildId, responseId);

  if (!record || record.status !== "held") {
    return false;
  }

  record.status = record.response
    ? "awaiting_delivery"
    : "queued";

  record.holdReason = null;
  record.updatedAt = Date.now();

  return true;
}

export function listHeldVoiceRequests(guildId) {
  const queue = queues.get(guildId);

  if (!queue) return [];

  return [...queue.values()]
    .filter(record => record.status === "held")
    .map(record => ({
      responseId: record.responseId,
      discordUserId: record.discordUserId,
      reason: record.holdReason,
      updatedAt: record.updatedAt
    }));
}
