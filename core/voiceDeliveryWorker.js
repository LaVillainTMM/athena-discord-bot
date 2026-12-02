
import {
  claimNextVoiceResponse,
  deferVoiceResponse,
  holdVoiceRequest,
  updateVoiceDeliveryProgress,
  completeVoiceResponse,
  getRemainingVoiceResponse,
  isVoiceRequestActive
} from "./retainedResponseQueue.js";

const activeDeliveries = new Map();

/* ======================================================
   ATHENA RESPONSE DELIVERY WORKER
====================================================== */

async function processDelivery({
  guildId,
  authorizeDelivery,
  deliverResponse
}) {
  const record = claimNextVoiceResponse(guildId);

  if (!record) {
    return "idle";
  }

  const responseId = record.responseId;

  const isActive = () =>
    isVoiceRequestActive(guildId, responseId);

  try {
    const authorization = await authorizeDelivery(
      record
    );

    if (!isActive()) {
      return "cancelled";
    }

    if (authorization?.allowed !== true) {
      holdVoiceRequest(
        guildId,
        responseId,
        authorization?.reason || "delivery_not_authorized"
      );

      return "held";
    }

    const mode = authorization.mode;

    if (!["voice", "dm"].includes(mode)) {
      holdVoiceRequest(
        guildId,
        responseId,
        "invalid_delivery_mode"
      );

      return "held";
    }

    const remaining = getRemainingVoiceResponse(
      guildId,
      responseId
    );

    if (remaining === null) {
      return "cancelled";
    }

    const result = await deliverResponse({
      record,
      remaining,
      mode,
      isActive
    });

    if (!isActive()) {
      return "cancelled";
    }

    const confirmed = result?.deliveredCharacters;

    if (
      !Number.isSafeInteger(confirmed) ||
      confirmed < 0 ||
      confirmed > remaining.length
    ) {
      holdVoiceRequest(
        guildId,
        responseId,
        "invalid_delivery_confirmation"
      );

      return "held";
    }

    const updated = updateVoiceDeliveryProgress(
      guildId,
      responseId,
      record.deliveredCharacters + confirmed
    );

    if (!updated) {
      return "cancelled";
    }

    if (
      result.completed === true &&
      confirmed === remaining.length
    ) {
      const completed = completeVoiceResponse(
        guildId,
        responseId,
        mode
      );

      if (completed) {
        console.log(
          "[VoiceDeliveryWorker] Response delivered"
        );

        return "delivered";
      }
    }

    
    const MAX_DELIVERY_ATTEMPTS = 1;

    if (
      record.deliveryAttempts >=
      MAX_DELIVERY_ATTEMPTS
    ) {
      holdVoiceRequest(
        guildId,
        responseId,
        "delivery_retry_limit"
      );

      console.warn(
        "[VoiceDeliveryWorker] Retry limit reached; response retained"
      );

      return "held";
    }

    deferVoiceResponse(
      guildId,
      responseId
    );

    console.log(
      "[VoiceDeliveryWorker] Remaining response retained"
    );

    return "deferred";


  } catch (error) {
    if (isActive()) {
      holdVoiceRequest(
        guildId,
        responseId,
        "delivery_failed"
      );
    }

    console.error(
      "[VoiceDeliveryWorker] Delivery failed"
    );

    return "held";
  }
}

/* ======================================================
   PREVENT CONCURRENT DELIVERY
====================================================== */

export function startVoiceDeliveryWorker({
  guildId,
  authorizeDelivery,
  deliverResponse
}) {
  if (
    !guildId ||
    typeof authorizeDelivery !== "function" ||
    typeof deliverResponse !== "function"
  ) {
    throw new Error(
      "Invalid delivery worker configuration"
    );
  }

  const existing = activeDeliveries.get(guildId);

  if (existing) return existing;

  const worker = Promise.resolve()
    .then(() =>
      processDelivery({
        guildId,
        authorizeDelivery,
        deliverResponse
      })
    )
    .finally(() => {
      if (activeDeliveries.get(guildId) === worker) {
        activeDeliveries.delete(guildId);
      }
    });

  activeDeliveries.set(guildId, worker);

  return worker;
}

export function isVoiceDeliveryWorkerRunning(
  guildId
) {
  return activeDeliveries.has(guildId);
}
