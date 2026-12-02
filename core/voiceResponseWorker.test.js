
import assert from "node:assert/strict";

import {
  enqueueVoiceRequest,
  getVoiceResponseRecord,
  getVoiceQueueStatus,
  cancelUserVoiceRequests,
  listHeldVoiceRequests
} from "./retainedResponseQueue.js";

import {
  startVoiceResponseWorker,
  isVoiceResponseWorkerRunning
} from "./voiceResponseWorker.js";

const guildId = "worker-test";

function addRequest(userId, text) {
  return enqueueVoiceRequest({
    guildId,
    channelId: "channel-1",
    sessionId: "session-1",
    discordUserId: userId,
    text
  }).record;
}

const first = addRequest(
  "user-1",
  "Explain gravity."
);

const second = addRequest(
  "user-2",
  "Explain light."
);

const third = addRequest(
  "user-3",
  "Simulate failure."
);

let generationCount = 0;

const generateResponse = async request => {
  generationCount++;

  if (request.discordUserId === "user-3") {
    throw new Error("Simulated failure");
  }

  return `Answer: ${request.request}`;
};

const worker = startVoiceResponseWorker({
  guildId,
  generateResponse
});

const duplicateWorker = startVoiceResponseWorker({
  guildId,
  generateResponse
});

assert.equal(worker, duplicateWorker);

console.log("PASS: Duplicate worker prevented");

await worker;

assert.equal(generationCount, 3);

assert.equal(
  getVoiceQueueStatus(guildId).awaitingDelivery,
  2
);

console.log("PASS: Multiple answers generated");

assert.equal(
  getVoiceResponseRecord(
    guildId,
    first.responseId
  ).response,
  "Answer: Explain gravity."
);

assert.equal(
  getVoiceResponseRecord(
    guildId,
    second.responseId
  ).response,
  "Answer: Explain light."
);

console.log("PASS: Separate answers retained");

assert.equal(
  getVoiceResponseRecord(
    guildId,
    third.responseId
  ).status,
  "held"
);

assert.equal(
  listHeldVoiceRequests(guildId).length,
  1
);

console.log("PASS: Failed request retained");

assert.equal(
  isVoiceResponseWorkerRunning(guildId),
  false
);

console.log("PASS: Worker stopped when finished");

assert.equal(
  cancelUserVoiceRequests({
    guildId,
    discordUserId: "user-1"
  }),
  1
);

assert.equal(
  getVoiceResponseRecord(
    guildId,
    first.responseId
  ),
  null
);

assert.ok(
  getVoiceResponseRecord(
    guildId,
    second.responseId
  )
);

console.log("PASS: User cancellation isolated");

console.log(
  "ALL VOICE RESPONSE WORKER TESTS PASSED"
);
