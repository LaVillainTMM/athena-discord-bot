
import {
  initializeFloor,
  clearFloor,
  markHumanSpeaking,
  markHumanSilent,
  getFloorStatus
} from "./conversationFloor.js";

const sessions = new Map();

export function attachDiscordConversationFloor({
  connection,
  guild,
  channelId
}) {
  if (!connection?.receiver?.speaking) {
    throw new Error("Voice receiver unavailable");
  }

  if (!guild?.id || !channelId) {
    throw new Error("Invalid conversation session");
  }

  const previous = sessions.get(guild.id);

  if (previous) {
    previous.dispose();
  }

  const receiver = connection.receiver;
  const floor = initializeFloor(
    guild.id,
    channelId
  );

  let disposed = false;

  function onStart(userId) {
    if (disposed) return;

    const member = guild.members.cache.get(userId);

    // Ignore known bots.
    if (member?.user?.bot) return;

    // Ignore known members of other channels.
    if (
      member?.voice &&
      member.voice.channelId !== channelId
    ) {
      return;
    }

    // Unknown speakers are treated conservatively.
    markHumanSpeaking(
      guild.id,
      userId,
      floor
    );
  }

  function onEnd(userId) {
    if (disposed) return;

    markHumanSilent(
      guild.id,
      userId,
      floor
    );
  }

  function onVoiceStateUpdate(oldState, newState) {
    if (disposed) return;

    if (oldState.guild.id !== guild.id) {
      return;
    }

    if (
      oldState.channelId === channelId &&
      newState.channelId !== channelId
    ) {
      onEnd(oldState.id);
    }
  }

  
  function onConnectionStateChange(oldState, newState) {
    if (disposed) return;

    if (newState.status === "destroyed") {
      dispose();
      return;
    }

    if (newState.status !== "ready") {
      clearFloor(guild.id, floor);
      return;
    }

    if (oldState.status !== "ready") {
      floor = initializeFloor(
        guild.id,
        channelId
      );

      session.floor = floor;

      for (const userId of receiver.speaking.users.keys()) {
        onStart(userId);
      }

      console.log(
        "[ConversationFloor] Restored after reconnection"
      );
    }
  }


  function dispose() {
    if (disposed) return;

    disposed = true;

    receiver.speaking.off("start", onStart);
    receiver.speaking.off("end", onEnd);

    connection.off(
      "stateChange",
      onConnectionStateChange
    );

    guild.client.off(
      "voiceStateUpdate",
      onVoiceStateUpdate
    );

    clearFloor(guild.id, floor);

    if (sessions.get(guild.id) === session) {
      sessions.delete(guild.id);
    }
  }

  const session = {
    channelId,
    connection,
    floor,
    dispose
  };

  sessions.set(guild.id, session);

  receiver.speaking.on("start", onStart);
  receiver.speaking.on("end", onEnd);

  connection.on(
    "stateChange",
    onConnectionStateChange
  );

  guild.client.on(
    "voiceStateUpdate",
    onVoiceStateUpdate
  );

  // Account for speakers already active.
  for (const userId of receiver.speaking.users.keys()) {
    onStart(userId);
  }

  return session;
}

export function detachDiscordConversationFloor(guildId) {
  sessions.get(guildId)?.dispose();
}

export function getDiscordConversationStatus(guildId) {
  return getFloorStatus(guildId);
}
