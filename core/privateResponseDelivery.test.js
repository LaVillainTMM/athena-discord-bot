
import assert from "node:assert/strict";

import {
  splitPrivateResponse,
  deliverPrivateResponse
} from "./privateResponseDelivery.js";

const record = {
  discordUserId: "authorized-user",
  visibility: "private"
};

const answer = "Athena's response. ".repeat(300);

const chunks = splitPrivateResponse(answer);

assert.equal(chunks.join(""), answer);

assert.ok(
  chunks.every(chunk => chunk.length <= 1800)
);

console.log(
  "PASS: Complete response preserved"
);

const unicode = "a".repeat(1799) + "😀";

assert.equal(
  splitPrivateResponse(unicode).join(""),
  unicode
);

console.log(
  "PASS: Unicode content preserved"
);

const sent = [];

const result = await deliverPrivateResponse({
  record,
  remaining: answer,
  isActive: () => true,
  authorizeRecipient: async () => true,

  sendMessage: async message => {
    assert.equal(
      message.recipientId,
      record.discordUserId
    );

    assert.deepEqual(
      message.allowedMentions.parse,
      []
    );

    sent.push(message.content);
    return true;
  }
});

assert.equal(result.completed, true);

assert.equal(
  result.deliveredCharacters,
  answer.length
);

assert.equal(sent.join(""), answer);

console.log(
  "PASS: Authorized recipient delivery"
);

const denied = await deliverPrivateResponse({
  record,
  remaining: answer,
  isActive: () => true,
  authorizeRecipient: async () => false,

  sendMessage: async () => {
    assert.fail("Unauthorized disclosure");
  }
});

assert.equal(denied.completed, false);
assert.equal(denied.deliveredCharacters, 0);

console.log(
  "PASS: Unauthorized disclosure prevented"
);

let attempts = 0;

const interrupted = await deliverPrivateResponse({
  record,
  remaining: answer,
  isActive: () => true,
  authorizeRecipient: async () => true,

  sendMessage: async () => {
    attempts++;

    if (attempts > 1) {
      throw new Error("Simulated failure");
    }

    return true;
  }
});

assert.equal(interrupted.completed, false);

assert.equal(
  interrupted.deliveredCharacters,
  chunks[0].length
);

console.log(
  "PASS: Partial delivery progress retained"
);

const cancelled = await deliverPrivateResponse({
  record,
  remaining: answer,
  isActive: () => false,
  authorizeRecipient: async () => true,

  sendMessage: async () => {
    assert.fail("Cancelled delivery");
  }
});

assert.equal(cancelled.deliveredCharacters, 0);

console.log(
  "PASS: Cancelled response not delivered"
);

console.log(
  "ALL PRIVATE RESPONSE DELIVERY TESTS PASSED"
);
