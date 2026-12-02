
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import {
  attachDiscordConversationFloor,
  getDiscordConversationStatus
} from "./discordConversationFloor.js";

const speaking = new EventEmitter();
speaking.users = new Map();

const connection = new EventEmitter();
connection.receiver = { speaking };

const guild = {
  id: "test-guild",
  client: new EventEmitter(),
  members: {
    cache: new Map([
      [
        "bot-user",
        { user: { bot: true } }
      ]
    ])
  }
};

const session = attachDiscordConversationFloor({
  connection,
  guild,
  channelId: "test-channel"
});

speaking.emit("start", "human-1");
speaking.emit("start", "human-2");

assert.equal(
  getDiscordConversationStatus(guild.id)
    .activeSpeakerCount,
  2
);

console.log("PASS: Multiple human speakers");

speaking.emit("start", "bot-user");

assert.equal(
  getDiscordConversationStatus(guild.id)
    .activeSpeakerCount,
  2
);

console.log("PASS: Bot speech ignored");

speaking.emit("end", "human-1");

assert.equal(
  getDiscordConversationStatus(guild.id)
    .activeSpeakerCount,
  1
);

console.log("PASS: Independent speaker tracking");

guild.client.emit(
  "voiceStateUpdate",
  {
    guild,
    id: "human-2",
    channelId: "test-channel"
  },
  {
    guild,
    id: "human-2",
    channelId: null
  }
);

assert.equal(
  getDiscordConversationStatus(guild.id)
    .activeSpeakerCount,
  0
);

console.log("PASS: Disconnected speaker removed");

session.dispose();

assert.equal(
  getDiscordConversationStatus(guild.id),
  null
);

assert.equal(
  speaking.listenerCount("start"),
  0
);

assert.equal(
  speaking.listenerCount("end"),
  0
);

console.log("PASS: Listener cleanup");

console.log(
  "ALL DISCORD FLOOR ADAPTER TESTS PASSED"
);
