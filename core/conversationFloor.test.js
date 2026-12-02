
import assert from "node:assert/strict";

import {
  initializeFloor,
  clearFloor,
  markHumanSpeaking,
  markHumanSilent,
  canAthenaSpeak,
  getFloorStatus,
  waitForConversationFloor
} from "./conversationFloor.js";

const guildId = "test-guild";
const channelId = "test-channel";

const floor = initializeFloor(
  guildId,
  channelId
);

assert.equal(
  canAthenaSpeak(guildId, channelId),
  false
);

console.log("PASS: Initial silence required");

markHumanSpeaking(guildId, "user-1", floor);
markHumanSpeaking(guildId, "user-2", floor);

assert.equal(
  getFloorStatus(guildId).activeSpeakerCount,
  2
);

console.log("PASS: Multiple speakers tracked");

markHumanSilent(guildId, "user-1", floor);

assert.equal(
  canAthenaSpeak(guildId, channelId, 0),
  false
);

console.log("PASS: Remaining speaker protected");

markHumanSilent(guildId, "user-2", floor);

assert.equal(
  canAthenaSpeak(guildId, channelId, 1800),
  false
);

console.log("PASS: Quiet period enforced");

const available = await waitForConversationFloor({
  guildId,
  channelId,
  quietPeriodMs: 100
});

assert.equal(available, true);

console.log("PASS: Waiting response released");

assert.equal(
  canAthenaSpeak(guildId, "wrong-channel", 0),
  false
);

console.log("PASS: Channel isolation");

const cancelled = await waitForConversationFloor({
  guildId,
  channelId,
  isCurrent: () => false
});

assert.equal(cancelled, false);

console.log("PASS: Cancellation respected");

const replacement = initializeFloor(
  guildId,
  "new-channel"
);

assert.equal(
  markHumanSpeaking(guildId, "user-1", floor),
  false
);

assert.equal(
  clearFloor(guildId, floor),
  false
);

console.log("PASS: Stale session rejected");

assert.equal(
  clearFloor(guildId, replacement),
  true
);

assert.equal(getFloorStatus(guildId), null);

console.log("PASS: Session cleanup");

console.log(
  "\nALL CONVERSATIONAL FLOOR TESTS PASSED"
);
