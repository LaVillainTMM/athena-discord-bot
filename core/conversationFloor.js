
/* ======================================================
   ATHENA CONVERSATIONAL FLOOR CONTROLLER
   Human speech awareness and response scheduling
====================================================== */

const floors = new Map();

export const FLOOR_SETTINGS = Object.freeze({
  quietPeriodMs: 1800,
  pollingIntervalMs: 200
});

function getFloor(guildId) {
  return floors.get(guildId) || null;
}

/* ---------------- SESSION MANAGEMENT ---------------- */

export function initializeFloor(guildId, channelId) {
  const floor = {
    guildId,
    channelId,
    speakers: new Set(),
    lastActivityAt: Date.now(),
    revision: 0
  };

  floors.set(guildId, floor);

  return floor;
}

export function clearFloor(guildId, expectedFloor) {
  if (getFloor(guildId) !== expectedFloor) {
    return false;
  }

  floors.delete(guildId);

  return true;
}

/* ---------------- HUMAN SPEECH ---------------- */

export function markHumanSpeaking(
  guildId,
  userId,
  expectedFloor
) {
  const floor = getFloor(guildId);

  if (!floor || floor !== expectedFloor) {
    return false;
  }

  floor.speakers.add(userId);
  floor.lastActivityAt = Date.now();
  floor.revision++;

  return true;
}

export function markHumanSilent(
  guildId,
  userId,
  expectedFloor
) {
  const floor = getFloor(guildId);

  if (!floor || floor !== expectedFloor) {
    return false;
  }

  if (floor.speakers.delete(userId)) {
    floor.lastActivityAt = Date.now();
  }

  return true;
}

/* ---------------- FLOOR AVAILABILITY ---------------- */

export function canAthenaSpeak(
  guildId,
  channelId,
  quietPeriodMs = FLOOR_SETTINGS.quietPeriodMs
) {
  const floor = getFloor(guildId);

  if (!floor || floor.channelId !== channelId) {
    return false;
  }

  if (floor.speakers.size > 0) {
    return false;
  }

  return (
    Date.now() - floor.lastActivityAt >= quietPeriodMs
  );
}

/* ---------------- STATUS ---------------- */

export function getFloorStatus(guildId) {
  const floor = getFloor(guildId);

  if (!floor) return null;

  return {
    channelId: floor.channelId,
    activeSpeakerCount: floor.speakers.size,
    quietForMs: floor.speakers.size
      ? 0
      : Date.now() - floor.lastActivityAt,
    revision: floor.revision,
    available: canAthenaSpeak(
      guildId,
      floor.channelId
    )
  };
}

/* ---------------- WAIT FOR OPENING ---------------- */

export async function waitForConversationFloor({
  guildId,
  channelId,
  isCurrent = () => true,
  quietPeriodMs = FLOOR_SETTINGS.quietPeriodMs
}) {
  const expectedFloor = getFloor(guildId);

  if (
    !expectedFloor ||
    expectedFloor.channelId !== channelId
  ) {
    return false;
  }

  while (isCurrent()) {
    if (getFloor(guildId) !== expectedFloor) {
      return false;
    }

    if (
      canAthenaSpeak(
        guildId,
        channelId,
        quietPeriodMs
      )
    ) {
      return true;
    }

    await new Promise(resolve =>
      setTimeout(
        resolve,
        FLOOR_SETTINGS.pollingIntervalMs
      )
    );
  }

  return false;
}
