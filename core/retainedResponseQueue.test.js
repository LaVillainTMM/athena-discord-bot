
import assert from "node:assert/strict";

import {
  enqueueVoiceRequest,
  claimNextVoiceRequest,
  retainVoiceResponse,
  claimNextVoiceResponse,
  deferVoiceResponse,
  updateVoiceDeliveryProgress,
  getRemainingVoiceResponse,
  completeVoiceResponse,
  getVoiceQueueStatus,
  getVoiceResponseRecord,
  retryVoiceRequest
} from "./retainedResponseQueue.js";

const guildId = "test-guild";

const first = enqueueVoiceRequest({
  guildId,
  channelId: "voice-channel",
  discordUserId: "user-1",
  sessionId: "session-1",
  text: "Explain black holes."
});

const second = enqueueVoiceRequest({
  guildId,
  channelId: "voice-channel",
  discordUserId: "user-2",
  sessionId: "session-1",
  text: "What is the weather?"
});

assert.equal(first.accepted, true);
assert.equal(second.accepted, true);
assert.equal(getVoiceQueueStatus(guildId).total, 2);

console.log("PASS: Multiple requests retained");

const request = claimNextVoiceRequest(guildId);

assert.equal(
  request.responseId,
  first.record.responseId
);

assert.equal(
  claimNextVoiceRequest(guildId),
  null
);

console.log("PASS: Ordered request processing");

const answer =
  "Black holes form through gravitational collapse.";

assert.equal(
  retainVoiceResponse(
    guildId,
    request.responseId,
    answer
  ),
  true
);

console.log("PASS: Generated response retained");

const delivery = claimNextVoiceResponse(guildId);

assert.equal(delivery.response, answer);

assert.equal(
  claimNextVoiceResponse(guildId),
  null
);

console.log("PASS: Concurrent delivery prevented");

assert.equal(
  deferVoiceResponse(
    guildId,
    delivery.responseId
  ),
  true
);

const retained = getVoiceResponseRecord(
  guildId,
  delivery.responseId
);

assert.equal(retained.response, answer);
assert.equal(retained.status, "awaiting_delivery");
assert.equal(retained.discordUserId, "user-1");

console.log("PASS: Interrupted response preserved");

claimNextVoiceResponse(guildId);

assert.equal(
  updateVoiceDeliveryProgress(
    guildId,
    delivery.responseId,
    12
  ),
  true
);

assert.equal(
  getRemainingVoiceResponse(
    guildId,
    delivery.responseId
  ),
  answer.slice(12)
);

console.log("PASS: Remaining response recoverable");

assert.equal(
  completeVoiceResponse(
    guildId,
    delivery.responseId,
    "voice"
  ),
  false
);

console.log("PASS: Premature completion prevented");

updateVoiceDeliveryProgress(
  guildId,
  delivery.responseId,
  answer.length
);

assert.equal(
  completeVoiceResponse(
    guildId,
    delivery.responseId,
    "voice"
  ),
  true
);

assert.equal(
  getVoiceQueueStatus(guildId).total,
  1
);

console.log("PASS: Completed response removed");

const next = claimNextVoiceRequest(guildId);

assert.equal(next.discordUserId, "user-2");

assert.equal(
  retryVoiceRequest(
    guildId,
    next.responseId
  ),
  true
);

assert.equal(
  getVoiceQueueStatus(guildId).queued,
  1
);

console.log("PASS: Failed generation can be retried");

console.log(
  "ALL RETAINED RESPONSE QUEUE TESTS PASSED"
);
