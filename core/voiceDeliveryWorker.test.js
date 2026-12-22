
import assert from "node:assert/strict";

import {
  enqueueVoiceRequest,
  claimNextVoiceRequest,
  retainVoiceResponse,
  getRemainingVoiceResponse,
  getVoiceResponseRecord
} from "./retainedResponseQueue.js";

import {
  startVoiceDeliveryWorker
} from "./voiceDeliveryWorker.js";

const guildId = "delivery-test";

const answer =
  "This is Athena's retained response.";

function prepareResponse(userId) {
  const result = enqueueVoiceRequest({
    guildId,
    channelId: "channel-1",
    discordUserId: userId,
    sessionId: "session-1",
    text: "Test question"
  });

  assert.equal(result.accepted, true);

  const request = claimNextVoiceRequest(guildId);

  assert.equal(
    retainVoiceResponse(
      guildId,
      request.responseId,
      answer
    ),
    true
  );

  return request.responseId;
}

const responseId = prepareResponse("user-1");

const authorizeDelivery = async () => ({
  allowed: true,
  mode: "voice"
});

const firstDelivery = startVoiceDeliveryWorker({
  guildId,
  authorizeDelivery,
  deliverResponse: async () => ({
    completed: false,
    outcome: "interrupted",
    deliveredCharacters: 8
  })
});

const duplicateDelivery = startVoiceDeliveryWorker({
  guildId,
  authorizeDelivery,
  deliverResponse: async () => {
    throw new Error("Duplicate delivery");
  }
});

assert.equal(firstDelivery, duplicateDelivery);

console.log("PASS: Concurrent delivery prevented");

assert.equal(await firstDelivery, "deferred");

assert.equal(
  getRemainingVoiceResponse(guildId, responseId),
  answer.slice(8)
);

console.log("PASS: Interrupted response retained");

const resumed = await startVoiceDeliveryWorker({
  guildId,
  authorizeDelivery,
  deliverResponse: async ({ remaining }) => ({
    completed: true,
    deliveredCharacters: remaining.length
  })
});

assert.equal(resumed, "delivered");

assert.equal(
  getVoiceResponseRecord(guildId, responseId),
  null
);

console.log("PASS: Remaining response delivered");

const privateResponseId =
  prepareResponse("user-2");

const denied = await startVoiceDeliveryWorker({
  guildId,
  authorizeDelivery: async () => ({
    allowed: false,
    reason: "private_response"
  }),
  deliverResponse: async () => {
    throw new Error("Unauthorized delivery");
  }
});

assert.equal(denied, "held");

assert.equal(
  getVoiceResponseRecord(
    guildId,
    privateResponseId
  ).status,
  "held"
);

console.log("PASS: Unauthorized delivery prevented");

console.log(
  "ALL VOICE DELIVERY WORKER TESTS PASSED"
);

const retryResponseId =
  prepareResponse("user-3");

const failed = await startVoiceDeliveryWorker({
  guildId,
  authorizeDelivery: async () => ({allowed:true,mode:"dm"}),
  deliverResponse: async () => ({
    completed:false,
    deliveredCharacters:0,
    outcome:"failed"
  })
});

assert.equal(failed,"held");

const heldResponse=getVoiceResponseRecord(guildId,retryResponseId);

assert.equal(
  heldResponse.holdReason,
  "delivery_failed_single_attempt"
);

assert.equal(heldResponse.deliveryAttempts,1);

assert.equal(
  getRemainingVoiceResponse(guildId,retryResponseId),
  answer
);

const interrupted = prepareResponse("user-4");

for(let attempt=1;attempt<=4;attempt++){
  assert.equal(await startVoiceDeliveryWorker({
    guildId,authorizeDelivery,
    deliverResponse:async()=>({
      completed:false,
      deliveredCharacters:0,
      outcome:"interrupted"
    })
  }), attempt<4?"deferred":"held");
}

assert.equal(
  getVoiceResponseRecord(guildId,interrupted).holdReason,
  "interruption_limit"
);

assert.equal(
  getRemainingVoiceResponse(guildId,interrupted),
  answer
);

console.log("PASS: Actual failures held; conversational deferrals bounded");
