
import {
  claimNextVoiceRequest,
  retainVoiceResponse,
  holdVoiceRequest,
  isVoiceRequestActive
} from "./retainedResponseQueue.js";

/* ======================================================
   ATHENA VOICE RESPONSE PROCESSING WORKER
====================================================== */

const activeWorkers = new Map();

async function processRequests(
  guildId,
  generateResponse
) {
  while (true) {
    const request = claimNextVoiceRequest(guildId);

    if (!request) break;

    const isActive = () =>
      isVoiceRequestActive(
        guildId,
        request.responseId
      );

    try {
      const response = await generateResponse(
        request,
        isActive
      );

      if (!isActive()) {
        continue;
      }

      if (
        typeof response !== "string" ||
        !response.trim()
      ) {
        holdVoiceRequest(
          guildId,
          request.responseId,
          "empty_response"
        );

        continue;
      }

      const retained = retainVoiceResponse(
        guildId,
        request.responseId,
        response
      );

      if (retained) {
        console.log(
          "[VoiceResponseWorker] Response retained"
        );
      }

    } catch (error) {
      if (isActive()) {
        holdVoiceRequest(
          guildId,
          request.responseId,
          "generation_failed"
        );
      }

      console.error(
        "[VoiceResponseWorker] Generation failed"
      );
    }
  }
}

export function startVoiceResponseWorker({
  guildId,
  generateResponse
}) {
  if (
    !guildId ||
    typeof generateResponse !== "function"
  ) {
    throw new Error(
      "Invalid voice response worker configuration"
    );
  }

  const existing = activeWorkers.get(guildId);

  if (existing) return existing;

  const worker = Promise.resolve()
    .then(() =>
      processRequests(
        guildId,
        generateResponse
      )
    )
    .finally(() => {
      if (activeWorkers.get(guildId) === worker) {
        activeWorkers.delete(guildId);
      }
    });

  activeWorkers.set(guildId, worker);

  return worker;
}

export function isVoiceResponseWorkerRunning(
  guildId
) {
  return activeWorkers.has(guildId);
}
