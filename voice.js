import {retainedCaptureAllowed,createVoiceDiagnostics} from "./core/voiceDiagnostics.js";
const voiceDiagnostics=createVoiceDiagnostics();
setInterval(()=>voiceDiagnostics.flush(),60000).unref();
const voiceDebug=process.env.ATHENA_VOICE_DEBUG==="true";
import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  VoiceConnectionDisconnectReason,
  StreamType,
  entersState,
  EndBehaviorType,
} from "@discordjs/voice";
import OpusScript from "opusscript";
import { unlink, writeFileSync } from "fs";
import { writeFile, mkdtemp, rm } from "fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import { execFile } from "child_process";
import { PassThrough } from "stream";
import { transcribeAudio, synthesizeSpeech, localTtsEnabled, boundedQueue, audioClipper, voiceCaptureAllowed } from "./core/serviceContinuity.js";
import ffmpegPath from "ffmpeg-static";
import { admin, firestore } from "./firebase.js";
import {
  attachDiscordConversationFloor
} from "./core/discordConversationFloor.js";

import {
  canAthenaSpeak,
  waitForConversationFloor
} from "./core/conversationFloor.js";

/* Map of guildId → { connection, player, channelId } */
const voiceConnections = new Map();
/* In-flight join tracker — guildId → Promise<state>. Prevents the
   guardian from firing a second joinChannel while the first is still
   handshaking (which creates parallel UDP attempts that knock each other
   out and explains why we saw two back-to-back failures 10s apart). */
const inFlightJoins = new Map();

/* ── Active-listen callback ──
   bot.js registers a function here at startup; voice.js calls it after every
   successful transcription so Athena can decide whether to speak back. */
let onTranscriptCallback = null;
export function setTranscriptHandler(fn) {
  onTranscriptCallback = typeof fn === "function" ? fn : null;
}

/* Channels Athena was kicked from (4014) — guardian honors this for 5min.
   Map<channelId, expiresAtMs>. Exported for bot.js guardian. */
export const recentEvictions = new Map();

/* Listener registry — populated by startListeningInChannel(). Used by the
   Destroyed-handler immediate recovery path so a freshly re-joined connection
   gets its receiver re-subscribed (otherwise transcription dies silently). */
const activeListeners = new Map(); /* channelId → { client, sessionId } */

export function hasActiveListener(channelId) {
  return activeListeners.has(channelId);
}

export function isChannelEvicted(channelId) {
  const exp = recentEvictions.get(channelId);
  if (!exp) return false;
  if (Date.now() > exp) {
    recentEvictions.delete(channelId);
    return false;
  }
  return true;
}

/* ── Azure TTS config (mirrors audioMessage.js) ── */
import {AZURE_VOICE,AZURE_OUTPUT_FORMAT,speechSSML} from "./core/voiceProfile.js";

/* ── Generate MP3 to a temp file via Azure TTS ── */
async function azureTtsToFile(text, filepath) {
  const key    = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION || "eastus";

  const ssml = speechSSML(text);

  const response = await fetch(
    `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
    {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type":              "application/ssml+xml",
        "X-Microsoft-OutputFormat":  AZURE_OUTPUT_FORMAT,
        "User-Agent":                "AthenaBot",
      },
      body: ssml,
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) {
    throw Object.assign(Error("Azure speech request failed"),{status:response.status});
  }

  const buffer = await response.arrayBuffer();
  await writeFile(filepath, Buffer.from(buffer));
}

/* ── Fallback: node-gtts stream (used when Azure key is absent) ── */

/* Split long text at sentence boundaries for Google TTS 190-char limit */
function splitText(text, maxLen = 190) {

  maxLen = Math.max(2, Math.floor(maxLen) || 190);

  let remaining = text.trim();

  const chunks = [];

  while (remaining.length > maxLen) {

    let end = remaining
      .slice(0, maxLen + 1)
      .search(/\s+\S*$/u);

    if (end <= 0) end = maxLen;

    // Do not split a UTF-16 surrogate pair.

    if (/[\uD800-\uDBFF]/.test(remaining[end - 1])) {
      end--;
    }

    const chunk = remaining.slice(0, end).trim();

    if (chunk) chunks.push(chunk);

    remaining = remaining.slice(end).trimStart();
  }

  if (remaining) chunks.push(remaining);

  return chunks;
}

async function gttsTtsStream(text) {
  const { default: gtts } = await import("node-gtts");
  const tts = new gtts("en");
  const pass = new PassThrough();
  tts.stream(text).pipe(pass);
  return pass;
}

/* ── Join a voice channel ── */
/* passive = true → selfMute so Athena can listen without appearing as a speaker */
export async function joinChannel(guild, voiceChannel, opts = {}) {
  /* ── De-dupe concurrent joins for the same guild ──
     If a join is already in flight (e.g. AutoJoin started one and the
     guardian fires 10s later), return the SAME promise instead of starting
     a parallel handshake. The previous behaviour was creating two parallel
     UDP attempts that knocked each other out — visible in the log as two
     back-to-back "First join attempt failed" lines ~10s apart. */
  const inFlight = inFlightJoins.get(guild.id);
  if (inFlight) {
    console.log(`[Voice] Join already in flight for guild ${guild.id} — awaiting existing attempt instead of starting parallel handshake.`);
    return inFlight;
  }
  const promise = _joinChannelImpl(guild, voiceChannel, opts).finally(() => {
    inFlightJoins.delete(guild.id);
  });
  inFlightJoins.set(guild.id, promise);
  return promise;
}

async function _joinChannelImpl(guild, voiceChannel, { passive = false } = {}) {
  const existing = voiceConnections.get(guild.id);
  if (existing) {
    /* Already in this exact channel — return only if the connection is healthy.
       If the underlying connection is in Disconnected/Destroyed/unknown state,
       force a fresh join instead of handing back a dead connection. */
    if (existing.channelId === voiceChannel.id) {
      const status = existing.connection.state.status;
      const healthy =
        status === VoiceConnectionStatus.Ready ||
        status === VoiceConnectionStatus.Signalling ||
        status === VoiceConnectionStatus.Connecting;
      if (healthy) return existing;
      console.warn(`[Voice] Existing connection for #${voiceChannel.name} is ${status} — destroying and re-establishing.`);
      intentionalLeaves.add(guild.id);
      try { existing.connection.destroy(); } catch {}
      voiceConnections.delete(guild.id);
    } else
    /* If existing connection is passive and the new request is explicit, allow upgrade.
       Mark these destroys as intentional so the Destroyed handler does NOT
       trigger immediate recovery (which would re-join the OLD channel and
       race the new join). */
    if (existing.passive && !passive) {
      intentionalLeaves.add(guild.id);
      existing.connection.destroy();
      voiceConnections.delete(guild.id);
    } else if (!existing.passive) {
      /* Explicit connection already exists — move to new channel */
      intentionalLeaves.add(guild.id);
      existing.connection.destroy();
      voiceConnections.delete(guild.id);
    } else if (voiceConnections.has(guild.id)) {
      /* Both passive, different channel — return existing rather than thrash. */
      return existing;
    }
  }

  /* ── Permission pre-check ── */
  const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
  if (me) {
    const perms = voiceChannel.permissionsFor(me);
    const missing = [];
    if (!perms.has("ViewChannel")) missing.push("View Channel");
    if (!perms.has("Connect"))     missing.push("Connect");
    if (!perms.has("Speak"))       missing.push("Speak");
    if (missing.length > 0) {
      throw new Error(
        `Missing permissions in **${voiceChannel.name}**: ${missing.join(", ")}. ` +
        `A server admin needs to grant these to the Athena bot role on that channel.`
      );
    }
  }

  /* ── Join with retry — Railway → Discord-voice UDP handshakes can take
        20-25s under load. Single 15s attempt was failing constantly with
        false "permissions" errors. Now: 30s first attempt, then one fresh
        retry at 25s if it stalls. Total worst-case 55s, but eliminates the
        "Athena never joins the call" bug we were seeing in production. */
  const attemptJoin = async (timeoutMs) => {
    const conn = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId:   guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false, /* always unmuted — Athena should appear active in every call she joins */
    });
    try {
      await entersState(conn, VoiceConnectionStatus.Ready, timeoutMs);
      return conn;
    } catch (err) {
      /* IMPORTANT: wrap destroy in try/catch — if the connection self-destroyed
         (e.g. WebSocket close), calling destroy() again throws "Cannot destroy
         VoiceConnection - it has already been destroyed", which then gets
         re-thrown up to the guardian and triggers exponential backoff for
         what is actually just a benign cleanup race. */
      try { conn.destroy(); } catch {}
      throw err;
    }
  };

  let connection;
  try {
    console.log(`[Voice] Joining #${voiceChannel.name} (attempt 1, 30s timeout)...`);
    connection = await attemptJoin(30_000);
  } catch (firstErr) {
    console.warn(`[Voice] First join attempt failed for #${voiceChannel.name}: ${firstErr.message} — retrying once with fresh handshake.`);
    /* Brief pause before retry — gives Discord voice gateway a moment to
       drop the stale session so the second handshake gets a clean slate. */
    await new Promise(r => setTimeout(r, 1500));
    try {
      connection = await attemptJoin(25_000);
    } catch (secondErr) {
      throw new Error(
        `Timed out connecting to **${voiceChannel.name}** after 2 attempts (~57s). ` +
        `If permissions are correct, this is usually a Railway → Discord voice UDP issue — ` +
        `the guardian will retry with backoff.`
      );
    }
  }

  /* ── Reconnect on transient disconnects using proper rejoin() strategy ──
     If the voice gateway is the one disconnecting (closeCode 4014 = moved/kicked,
     or transient ws drops), the standard pattern is to race Signalling vs Connecting:
     either means the connection is auto-recovering. Otherwise destroy cleanly so
     the guardian in bot.js can re-establish a fresh connection. */
  connection.on(VoiceConnectionStatus.Disconnected, async (_, newState) => {
    const reason    = newState.reason;
    const closeCode = newState.closeCode ?? "n/a";
    console.log(`[Voice] Disconnected from #${voiceChannel.name} — reason: ${reason}, closeCode: ${closeCode}`);

    /* ── Close code 4014: forcibly removed (kicked / moved by a mod). ── */
    if (
      reason === VoiceConnectionDisconnectReason.WebSocketClose &&
      closeCode === 4014
    ) {
      console.warn(`[Voice] 4014 close in #${voiceChannel.name} — honoring eviction for 5 min.`);
      recentEvictions.set(voiceChannel.id, Date.now() + 5 * 60 * 1000);
      try { connection.destroy(); } catch {}
      return;
    }

    /* ── Close codes that REQUIRE a fresh handshake (rejoin can't fix these): ──
        4006 — Session no longer valid (gateway nuked the session).
        4009 — Session timeout.
        4015 — Voice server crashed.
        Skip the rejoin race and go straight to destroy → guardian fresh-join. */
    if (
      reason === VoiceConnectionDisconnectReason.WebSocketClose &&
      (closeCode === 4006 || closeCode === 4009 || closeCode === 4015)
    ) {
      console.warn(`[Voice] Close ${closeCode} in #${voiceChannel.name} — session invalid, forcing fresh join.`);
      try { connection.destroy(); } catch {}
      return;
    }

    /* Race auto-recovery: if the voice manager moves to Signalling/Connecting
       within 3s, recovery is in progress. Otherwise rejoin manually. */
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 3_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 3_000),
      ]);
      console.log(`[Voice] Auto-recovery in progress for #${voiceChannel.name}...`);
      return;
    } catch {
      /* No auto-recovery — try a quick manual rejoin, then destroy fast. */
    }

    /* Fast-fail rejoin: 2 attempts at 2s and 4s. If both fail, destroy and let
       the immediate-recovery handler + guardian re-establish a fresh session.
       The old 5-attempt × 5s-each cascade meant up to 75s of dead air. */
    if (connection.rejoinAttempts < 2) {
      const delay = (connection.rejoinAttempts + 1) * 2_000;
      console.log(`[Voice] Manual rejoin attempt ${connection.rejoinAttempts + 1}/2 in ${delay / 1000}s...`);
      await new Promise(r => setTimeout(r, delay));
      try { connection.rejoin(); } catch (err) {
        console.warn(`[Voice] rejoin() threw: ${err.message} — destroying for guardian.`);
        try { connection.destroy(); } catch {}
      }
    } else {
      console.warn(`[Voice] Exhausted 2 rejoin attempts for #${voiceChannel.name} — destroying for fresh join.`);
      try { connection.destroy(); } catch {}
    }
  });

  connection.on(VoiceConnectionStatus.Signalling, () => {
    console.log(`[Voice] Re-signalling to #${voiceChannel.name}...`);
  });
  connection.on(VoiceConnectionStatus.Connecting, () => {
    console.log(`[Voice] Reconnecting UDP to #${voiceChannel.name}...`);
  });
  connection.on(VoiceConnectionStatus.Ready, () => {
    console.log(`[Voice] Connection ready in #${voiceChannel.name}`);
  });

  /* ── Clean up the map when the connection is fully destroyed ──
     If destruction was unexpected (no intentional leave, channel still has
     humans, not under eviction cooldown), trigger an immediate fresh-join
     attempt rather than waiting up to 30s for the bot.js guardian. */
  connection.on(VoiceConnectionStatus.Destroyed, () => {
    voiceConnections.delete(guild.id);
    console.log(`[Voice] Connection destroyed for guild ${guild.id} (#${voiceChannel.name})`);

    if (intentionalLeaves.has(guild.id)) {
      intentionalLeaves.delete(guild.id);
      return;
    }
    if (isChannelEvicted(voiceChannel.id)) return;

    /* Fire-and-forget immediate recovery — guardian remains the safety net. */
    setImmediate(async () => {
      try {
        const fresh = guild.channels.cache.get(voiceChannel.id);
        if (!fresh) return;
        const humans = [...fresh.members.values()].filter(m => !m.user.bot).length;
        if (humans === 0) return;
        if (voiceConnections.has(guild.id)) return; /* something already reconnected */
        console.log(`[Voice] Immediate recovery: rejoining #${fresh.name} (${humans} humans present)`);
        const freshState = await joinChannel(guild, fresh, { passive });

        /* CRITICAL: a fresh connection has a fresh receiver. The previous
           receiver.speaking listeners are gone with the destroyed connection,
           so transcription would silently stop. Re-subscribe using the params
           captured the first time startListeningInChannel was called for this
           channel. */
        const listenerCfg = activeListeners.get(voiceChannel.id);
        if (listenerCfg) {
          startListeningInChannel(
            freshState.connection,
            guild,
            listenerCfg.client,
            listenerCfg.sessionId
          );
          console.log(`[Voice] Immediate recovery: re-attached listener in #${fresh.name}`);
        } else {
          console.warn(`[Voice] Immediate recovery: no active listener config for #${fresh.name} — transcription will not resume until guardian re-joins.`);
        }
      } catch (err) {
        console.warn(`[Voice] Immediate recovery failed for #${voiceChannel.name}: ${err.message} — guardian will retry.`);
      }
    });
  });

  const player = createAudioPlayer();
  connection.subscribe(player);

  const state = { connection, player, channelId: voiceChannel.id, passive };
  voiceConnections.set(guild.id, state);
  console.log(`[Voice] Joined #${voiceChannel.name} in ${guild.name} (${passive ? "passive/silent" : "active"})`);

  /* ── State-change logger — surfaces every transition in Railway logs so
        silent drops are diagnosable. Keep it noisy on purpose. */
  connection.on("stateChange", (oldState, newState) => {
    if (oldState.status !== newState.status) {
      console.log(`[Voice:State] #${voiceChannel.name}: ${oldState.status} → ${newState.status}`);
    }
  });

  /* ── CRITICAL: auto re-attach the speaking listener whenever a fresh
        connection is created for a channel that previously had one. This
        fixes the "Athena stops responding after speaking once" bug —
        speak() can trigger an internal destroy + re-create, and without
        this re-attachment the new connection has no receiver subscription
        so user audio never gets transcribed and she stays silent forever. */
  const existingListenerCfg = activeListeners.get(voiceChannel.id);
  if (existingListenerCfg) {
    /* startListeningInChannel is idempotent via __athenaListenerAttached flag,
       so calling it on a brand-new connection is safe and necessary. */
    try {
      startListeningInChannel(
        connection,
        guild,
        existingListenerCfg.client,
        existingListenerCfg.sessionId
      );
      console.log(`[Voice] Auto-re-attached listener to fresh connection in #${voiceChannel.name}`);
    } catch (err) {
      console.warn(`[Voice] Listener re-attach failed in #${voiceChannel.name}: ${err.message}`);
    }
  }

  /* ── Heartbeat watchdog ──────────────────────────────
     Sample every 8s. Soft rejoin at 16s (tick 2). Hard destroy at 32s.
     The thresholds were softened from 5s/20s after we found the tighter
     loop was firing on transient blips that would have self-recovered,
     causing destroy→rejoin thrash. UDP-closed detection requires TWO
     consecutive samples before destroying to avoid false positives. */
  let lastReadyAt    = Date.now();
  let stuckTicks     = 0;
  let udpClosedTicks = 0;
  const heartbeat = setInterval(async () => {
    const status = connection.state.status;

    if (status === VoiceConnectionStatus.Ready) {
      /* Deep UDP-level health check — but require 2 consecutive samples
         showing networking.state.code === 6 (Closed) before destroying.
         A single sample can race library transitions and false-fire. */
      const netCode = connection.state.networking?.state?.code;
      if (netCode === 6) {
        udpClosedTicks++;
        console.warn(`[Voice:Heartbeat] #${voiceChannel.name} Ready but UDP=Closed (tick ${udpClosedTicks}/2)`);
        if (udpClosedTicks >= 2) {
          console.warn(`[Voice:Heartbeat] #${voiceChannel.name} UDP confirmed dead — destroying.`);
          try { connection.destroy(); } catch {}
          return;
        }
      } else {
        udpClosedTicks = 0;
      }
      lastReadyAt = Date.now();
      stuckTicks  = 0;
      return;
    }

    /* Mid-recovery states get a generous grace period via entersState. */
    if (
      status === VoiceConnectionStatus.Signalling ||
      status === VoiceConnectionStatus.Connecting
    ) {
      try {
        await entersState(connection, VoiceConnectionStatus.Ready, 10_000);
        lastReadyAt    = Date.now();
        stuckTicks     = 0;
        udpClosedTicks = 0;
        return;
      } catch { /* fall through into stuck handling */ }
    }

    stuckTicks++;
    const stuckSeconds = Math.round((Date.now() - lastReadyAt) / 1000);
    console.warn(`[Voice:Heartbeat] #${voiceChannel.name} status=${status} (stuck ${stuckSeconds}s, tick ${stuckTicks})`);

    /* Soft rejoin at tick 2 (~16s) — re-sends voice state, doesn't tear down. */
    if (stuckTicks === 2) {
      try {
        console.warn(`[Voice:Heartbeat] Attempting soft rejoin in #${voiceChannel.name}...`);
        connection.rejoin();
      } catch (err) {
        console.warn(`[Voice:Heartbeat] rejoin() threw: ${err.message}`);
      }
    }

    /* Hard destroy at ~32s stuck — Destroyed handler triggers immediate
       fresh-join recovery with a new session. */
    if (stuckSeconds >= 32 || stuckTicks >= 4) {
      console.warn(`[Voice:Heartbeat] Forcing destroy — connection stuck ${stuckSeconds}s in ${status}.`);
      try { connection.destroy(); } catch {}
    }
  }, 8_000);

  connection.on(VoiceConnectionStatus.Destroyed, () => {
    clearInterval(heartbeat);
  });

  return state;
}

/* Tracks guilds where leave was deliberately invoked, so the Destroyed
   handler doesn't trigger immediate-recovery for an intentional leave. */
const intentionalLeaves = new Set();

/* ── Leave the voice channel in a guild ── */
export function leaveChannel(guildId) {
  const state = voiceConnections.get(guildId);
  if (!state) return false;
  intentionalLeaves.add(guildId);
  /* Clear listener registry for this channel so it doesn't accumulate stale
     entries across the bot's lifetime. Auto-recovery won't fire here because
     the leave is marked intentional. */
  if (state.channelId) activeListeners.delete(state.channelId);
  state.connection.destroy();
  /* voiceConnections map is cleaned up by the Destroyed listener */
  console.log(`[Voice] Left voice channel in guild ${guildId}`);
  return true;
}

export function isInVoice(guildId) {
  const state = voiceConnections.get(guildId);
  if (!state) return false;
  const status = state.connection.state.status;
  return (
    status === VoiceConnectionStatus.Ready ||
    status === VoiceConnectionStatus.Signalling ||
    status === VoiceConnectionStatus.Connecting
  );
}

export function getVoiceChannelId(guildId) {
  return voiceConnections.get(guildId)?.channelId ?? null;
}

/* ── Helper: play a single audio resource and wait for it to finish ── */


function playAndWait(
  player,
  resource,
  isCurrent = () => true,
  reportOutcome = () => {}
) {
  return new Promise((resolve) => {
    let settled = false;
    let monitor = null;

    function finish(outcome) {
      if (settled) return;

      settled = true;

      if (monitor) {
        clearInterval(monitor);
      }

      player.removeListener(
        AudioPlayerStatus.Idle,
        onIdle
      );

      player.removeListener(
        "error",
        onError
      );

      reportOutcome(outcome);

      resolve(outcome === "completed");
    }

    function onIdle() {
      finish(
        isCurrent()
          ? "completed"
          : "interrupted"
      );
    }

    function onError(error) {
      console.error(
        "[Voice] Playback error:",
        error.message
      );

      finish("failed");
    }

    if (!isCurrent()) {
      finish("interrupted");
      return;
    }

    player.once(
      AudioPlayerStatus.Idle,
      onIdle
    );

    player.once(
      "error",
      onError
    );

    const deadline = Date.now() + 300000;

    monitor = setInterval(() => {

      const current = isCurrent();

      if (!current || Date.now() >= deadline) {

        finish(current ? "failed" : "interrupted");

        player.stop(true);

        if (current) {
          console.warn("[Voice] Playback watchdog expired");
        }
      }

    }, 100);

    try {
      player.play(resource);
    } catch (error) {
      onError(error);
    }
  });
}



async function waitForVoiceOpening(
  guild,
  voiceChannel,
  state,
  isCurrent
) {
  const deadline = Date.now() + 15000;
  const sessionIsCurrent = () =>
    Date.now() < deadline && isCurrent() &&
    voiceConnections.get(guild.id) === state &&
    state.channelId === voiceChannel.id &&
    state.connection.state.status ===
      VoiceConnectionStatus.Ready;

  console.log(
    "[ConversationFloor] Waiting for opening"
  );

  while (sessionIsCurrent()) {
    const available =
      await waitForConversationFloor({
        guildId: guild.id,
        channelId: voiceChannel.id,
        isCurrent: sessionIsCurrent
      });

    if (!available) return false;

    if (
      sessionIsCurrent() &&
      canAthenaSpeak(
        guild.id,
        voiceChannel.id
      )
    ) {
      console.log(
        "[ConversationFloor] Opening available"
      );

      return true;
    }
  }

  return false;
}

/* ── Speak text in a voice channel using Azure TTS (fallback: gtts) ── */

export async function speak(
  guild,
  voiceChannel,
  text,
  isCurrent = () => true,
  reportOutcome = () => {}
) {
  reportOutcome("failed");
  try {
    if (!isCurrent()) return false;

    const state = await joinChannel(
      guild,
      voiceChannel
    );

    if (!isCurrent() || state.speakingNow) {
      return false;
    }

    state.speakingNow = true;

    try {
      if (process.env.ATHENA_STRICT_VOICE==="true" || process.env.AZURE_SPEECH_KEY || localTtsEnabled()) {
        const filepath =
          `/tmp/voice_${Date.now()}.mp3`;

        try {
          await synthesizeSpeech(text.substring(0,5000),filepath,{
            cloud:process.env.AZURE_SPEECH_KEY?azureTtsToFile:undefined
          });

          
if (!isCurrent()) return false;

const opening = await waitForVoiceOpening(
  guild,
  voiceChannel,
  state,
  isCurrent
);

if (
  !opening ||
  !isCurrent() ||
  !canAthenaSpeak(
    guild.id,
    voiceChannel.id
  )
) {
  return false;
}

const resource = createAudioResource(
  filepath,

            {
              inputType: StreamType.Arbitrary
            }
          );

          console.log(
            "[VoiceConversation] Athena speaking"
          );

          
const completed = await playAndWait(
  state.player,
  resource,
  () =>
  isCurrent() &&
  voiceConnections.get(guild.id) === state &&
  state.channelId === voiceChannel.id &&
  state.connection.state.status ===
    VoiceConnectionStatus.Ready &&
  (
    process.env.ATHENA_RETAINED_VOICE_QUEUE !== "true" ||
    canAthenaSpeak(
      guild.id,
      voiceChannel.id
    )
  ),
  reportOutcome
);

if (!completed) {
  return false;
}

        } finally {
          unlink(filepath, () => {});
        }

      } else {
        const chunks = splitText(text);

        
for (const chunk of chunks) {
  if (!isCurrent()) return false;

  const opening = await waitForVoiceOpening(
    guild,
    voiceChannel,
    state,
    isCurrent
  );

  if (!opening || !isCurrent()) {
    return false;
  }

  const stream = await gttsTtsStream(chunk);


          
if (
  !isCurrent() ||
  voiceConnections.get(guild.id) !== state ||
  state.connection.state.status !==
    VoiceConnectionStatus.Ready ||
  !canAthenaSpeak(
    guild.id,
    voiceChannel.id
  )
) {
  stream.destroy();
  return false;
}


          const resource = createAudioResource(
            stream,
            {
              inputType: StreamType.Arbitrary
            }
          );

          console.log(
            "[VoiceConversation] Athena speaking"
          );

          
const completed = await playAndWait(
  state.player,
  resource,
  () =>
  isCurrent() &&
  voiceConnections.get(guild.id) === state &&
  state.channelId === voiceChannel.id &&
  state.connection.state.status ===
    VoiceConnectionStatus.Ready &&
  (
    process.env.ATHENA_RETAINED_VOICE_QUEUE !== "true" ||
    canAthenaSpeak(
      guild.id,
      voiceChannel.id
    )
  ),
  reportOutcome
);

if (!completed) {
  return false;
}

        }
      }

      return isCurrent();

    } finally {
      state.speakingNow = false;

      console.log(
        "[VoiceConversation] Playback finished"
      );
    }

  } catch (err) {
    console.error(
      "[Voice] speak() failed:",
      err.message
    );

    return false;
  }
}


/* ──────────────────────────────────────────────────────
   VOICE LISTENING — listen to users speaking in a voice
   channel, transcribe their audio, store voice logs and
   fingerprints in Firebase for identity confirmation.
────────────────────────────────────────────────────── */

/* Tracks users currently being recorded per guild — prevents duplicate subscriptions */
const activeRecordings = new Map(); /* guildId_userId → true */
const clipQueue=boundedQueue({limit:8,maxAge:25000});

/* Transcribe an MP3 file using OpenAI Whisper */
async function transcribeWithWhisper(mp3FilePath){

  const key=process.env.OPENAI_API_KEY;

  if(!key)
    throw Object.assign(
      Error('Cloud STT key missing'),
      {status:401}
    );

  const {readFile}=await import(
    'node:fs/promises'
  );

  const form=new FormData();

  form.set(
    'file',
    new Blob(
      [await readFile(mp3FilePath)],
      {type:'audio/mpeg'}
    ),
    'audio.mp3'
  );

  form.set(
    'model',
    process.env.ATHENA_TRANSCRIPTION_MODEL?.trim()||
    'gpt-4o-mini-transcribe'
  );

  form.set('language','en');

  form.set('response_format','json');

  const res=await fetch(

    'https://api.openai.com/v1/audio/transcriptions',

    {
      method:'POST',

      headers:{
        Authorization:`Bearer ${key}`
      },

      body:form,

      signal:AbortSignal.timeout(20000)
    }
  );

  if(!res.ok){

    const data=await res.json().catch(()=>({}));

    const exhausted=
      data?.error?.code==='insufficient_quota'||
      /no credits remaining|insufficient quota/i.test(
        data?.error?.message||''
      );

    throw Object.assign(
      Error('Cloud STT failed'),
      {
        status:res.status,
        code:exhausted?'insufficient_quota':undefined
      }
    );
  }

  return (await res.json()).text;
}

/* Convert raw PCM buffer → MP3 file via ffmpeg */
function pcmToMp3(pcmBuffer, outputPath) {
  return new Promise((resolve, reject) => {
    const inputPath = outputPath.replace(".mp3", ".pcm");
    writeFileSync(inputPath, pcmBuffer,{mode:0o600});

    execFile(
      process.env.ATHENA_FFMPEG || ffmpegPath,
      [
        "-y",
        "-f", "s16le",
        "-ar", "48000",
        "-ac", "2",
        "-i", inputPath,
        "-acodec", "libmp3lame",
        "-b:a", "64k",
        outputPath,
      ],
      (err) => {
        unlink(inputPath, () => {});
        if (err) reject(err);
        else resolve();
      }
    );
  });
}

/* Store a voice log entry + update voice fingerprint in Firebase */
async function storeVoiceLog(userId, user, guild, { durationMs, transcript, sampleSizeBytes, sessionId }) {
  try {
    const fingerprintRef = firestore
      .collection("voice_fingerprints")
      .doc(userId);

    const logEntry = {
      discordId: userId,
      username: user.username,
      displayName: user.globalName || user.username,
      guildId: guild.id,
      guildName: guild.name,
      timestamp: new Date().toISOString(),
      durationMs,
      sampleSizeBytes,
      transcript: transcript || null,
      sessionId: sessionId || null,
    };

    /* Add this sample to the audio_logs subcollection */
    await fingerprintRef
      .collection("audio_logs")
      .add(logEntry);

    /* Update (or create) the fingerprint document with latest metadata */
    await fingerprintRef.set(
      {
        discordId: userId,
        username: user.username,
        displayName: user.globalName || user.username,
        avatarUrl: user.displayAvatarURL?.({ size: 256 }) ?? null,
        lastSeen: new Date().toISOString(),
        sampleCount: admin.firestore.FieldValue.increment(1),
        totalDurationMs: admin.firestore.FieldValue.increment(durationMs),
        guilds: { [guild.id]: guild.name },
        lastTranscript: transcript || null,
      },
      { merge: true }
    );

    console.log(`[Firestore:voice_fingerprints] Stored audio_log for ${user.username} — "${transcript || "no transcript"}" (${durationMs}ms)`);
  } catch (err) {
    console.error("[Firestore:voice_fingerprints] storeVoiceLog FAILED:", err.message);
  }
}

/* Process a captured Opus audio chunk array for one user utterance */
async function processVoiceSample(
  userId,
  user,
  guild,
  opusChunks,
  durationMs,
  sessionId,
  isCurrent,
  acceptTurn
) {
  if(!opusChunks.length||!isCurrent()||!voiceCaptureAllowed())return;

  const dir=await mkdtemp(join(tmpdir(),'athena-stt-'));

  const mp3Path=join(dir,'clip.mp3');

  try {
    
/* Decode Discord Opus packets into raw PCM using OpusScript */
const pcmChunks = [];

const encoder = new OpusScript(
  48000,
  2,
  OpusScript.Application.AUDIO
);

let failedPackets = 0;

try {
  for (const packet of opusChunks) {
    try {
      const decoded = encoder.decode(Buffer.from(packet));

      if (decoded && decoded.length > 0) {
        pcmChunks.push(Buffer.from(decoded));
      }
    } catch (error) {
      failedPackets++;

      if (failedPackets === 1) {
        console.warn(
          "[VoiceListen] Opus decoding error:",
          error.message
        );
      }
    }
  }
} finally {
  encoder.delete();
}

if (pcmChunks.length === 0) {
  console.warn("[VoiceListen] No valid audio decoded");
  return;
}

if(voiceDebug)console.log(
  `[VoiceListen] Decoded ${pcmChunks.length}/${opusChunks.length} audio packets`
);

const pcmBuffer = Buffer.concat(pcmChunks);

/* Convert PCM → MP3 for Whisper */
await pcmToMp3(pcmBuffer, mp3Path);

    
const transcriptionStartedAt = Date.now();

if(voiceDebug)console.log("[VoiceTranscription] Starting");

const result = await transcribeAudio(mp3Path,{
  cloud:process.env.OPENAI_API_KEY?transcribeWithWhisper:undefined,
  current:isCurrent
});

const transcript=result.text;

voiceDiagnostics.record(result.status==="success"?"success_"+result.engine:result.status);
for(const failure of result.failures||[])if(["cooldown","busy","timeout"].includes(failure))voiceDiagnostics.record(failure);
if(voiceDebug)console.log(
  '[VoiceTranscription] outcome',
  result.status,
  result.engine||'',
  result.failures||[]
);

if(voiceDebug)console.log(
  `[VoiceTranscription] Completed | ` +
  `${Date.now() - transcriptionStartedAt}ms | ` +
  `Result: ${result.status}`
);

        // Background audio is processed temporarily.
    // Do not persist unrelated or empty transcripts.
    // Accepted conversations use Athena's normal
    // conversation memory pipeline.

    /* Active-listen — hand the transcript to bot.js so it can decide whether
       Athena should speak back. Fire-and-forget; failures must not block the
       voice loop. The callback receives everything it needs to reply in the
       same channel and to know who spoke. */
    if (transcript && (!isCurrent() || !onTranscriptCallback)) {
      console.log("[VoiceListen] Transcript not dispatched: stale session or missing handler");
    }

    if (
  isCurrent() &&
  onTranscriptCallback &&
  transcript &&
  transcript.trim()
) {
      const channelId = voiceConnections.get(guild.id)?.channelId;
      const channel   = channelId ? guild.channels.cache.get(channelId) : null;
      Promise.resolve()
        .then(() => {

          if(!isCurrent()||!channel?.members.has(userId)||!onTranscriptCallback)
            return;

          if(voiceDebug)console.log('[VoiceTranscription] dispatched',result.engine);

          return onTranscriptCallback({
            user,userId,guild,channel,
            transcript:transcript.trim(),
            sessionId:sessionId||null,
            durationMs,isCurrent,acceptTurn
          });
        })
        .catch(err => console.error("[VoiceListen] Active-listen handler error:", err.message));
    }
  } catch (err) {
    console.error(`[VoiceListen] processVoiceSample error for ${user.username}:`, err.message);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}

/* ──────────────────────────────────────────────────────
   START LISTENING IN CHANNEL
   Call after joinChannel() to subscribe to all speaking
   users, capture their audio, transcribe it, and store
   voice logs + fingerprints in Firebase.
────────────────────────────────────────────────────── */
export function startListeningInChannel(connection, guild, discordClient, sessionId = null) {
  /* Idempotency: never attach the speaking listener twice to the same
     connection — that would double-record audio and write duplicate
     fingerprints. We tag the connection object with a hidden flag once
     attached. */
  if (connection.__athenaListenerAttached) {
    console.log(`[VoiceListen] Listener already attached to this connection in ${guild.name} — skipping duplicate.`);
    return;
  }
  connection.__athenaListenerAttached = true;

  const { receiver } = connection;
  console.log(
  `[VoiceListen] Listening for voices in ${guild.name} ` +
  `(session ${sessionId || "unknown"})`
);

const listeningChannelId =
  voiceConnections.get(guild.id)?.channelId;

const listeningChannel =
  guild.channels.cache.get(listeningChannelId);

const humanParticipants = listeningChannel
  ? [...listeningChannel.members.values()]
      .filter(member => !member.user.bot)
  : [];

console.log(
  `[VoiceDetection] Humans present: ${humanParticipants.length}`
);

// Participant identities are not needed for operational health logs.
  /* Register this listener config so immediate-recovery can re-attach it
     if the connection is unexpectedly destroyed. Keyed by current channelId. */
  const stateForGuild = voiceConnections.get(guild.id);
  const channelId = stateForGuild?.channelId;
  if (channelId) {
    activeListeners.set(channelId, { client: discordClient, sessionId });
  }

  if (channelId) {
    attachDiscordConversationFloor({
      connection,
      guild,
      channelId
    });

    console.log(
      "[ConversationFloor] Human speech monitoring active"
    );
  }

  receiver.speaking.on("start", async (userId) => {
  if(!retainedCaptureAllowed(userId)){voiceDiagnostics.record("test_mode_denied");return;}
  if(!voiceCaptureAllowed()){voiceDiagnostics.record("capture_unavailable");return;}
  const key = `${guild.id}_${userId}`;

  if(voiceDebug)console.log("[VoiceDetection] Speaking event received");

  if (activeRecordings.has(key)) {
    if(voiceDebug)console.log("[VoiceDetection] Already recording");
    return;
  }

  activeRecordings.set(key, true);

  try {
    const member = guild.members.cache.get(userId);

    const user =
      member?.user ||
      discordClient.users.cache.get(userId) ||
      await discordClient.users.fetch(userId).catch(() => null);

    if (!user) {
      console.warn(
        `[VoiceDetection] Unable to resolve user: ${userId}`
      );

      activeRecordings.delete(key);
      return;
    }

    if (user.bot) {
      activeRecordings.delete(key);
      return;
    }

    if(voiceDebug)console.log("[VoiceDetection] Human speaker identified");

  const state = voiceConnections.get(guild.id);

  if (!state || state.connection !== connection) {
    activeRecordings.delete(key);
    return;
  }

  const isCurrent = () =>
  voiceConnections.get(guild.id) === state &&
  state.connection === connection &&
  connection.state.status === VoiceConnectionStatus.Ready;

const acceptTurn = () => {
  if (!isCurrent()) return null;

  const acceptedTurn = (state.turn || 0) + 1;

  state.turn = acceptedTurn;

  if (state.speakingNow) {
    state.player.stop(true);

    console.log(
      "[VoiceConversation] Validated interruption"
    );
  }

  return () =>
    isCurrent() &&
    state.turn === acceptedTurn;
};
  if(!voiceCaptureAllowed()){
    activeRecordings.delete(key);
    return;
  }
  if(voiceDebug)console.log("[VoiceListen] Recording");

  const opusStream = receiver.subscribe(userId, {
    end: {
      behavior: EndBehaviorType.AfterSilence,
      duration: 1200
    },
  });

      const clipper=audioClipper((opusChunks,durationMs)=>{

        if(voiceDebug)console.log(
          '[VoiceListen] Audio clip ready',
          opusChunks.length,
          durationMs
        );

        if(
          !isCurrent()||
          !guild.channels.cache.get(channelId)?.members.has(userId)
        )return;

        if(!voiceCaptureAllowed())return;

        if(opusChunks.length<20){

          console.log('[VoiceListen] Insufficient audio');

          return;
        }

        const current=()=>isCurrent()&&Boolean(
          guild.channels.cache.get(channelId)?.members.has(userId)
        );

        void clipQueue(

          ()=>processVoiceSample(
            userId,user,guild,
            opusChunks,durationMs,
            sessionId,current,acceptTurn
          ),

          current

        ).then(r=>{

          if(r.status!=='completed')

            console.warn(
              '[VoiceTranscription] clip not processed',
              r.status
            );
        });
      });

      opusStream.on("data",chunk=>{

        if(!isCurrent())return;

        if(!clipper.push(chunk))

          console.warn(
            '[VoiceListen] Invalid packet skipped'
          );
      });

      opusStream.on("end",()=>{

        activeRecordings.delete(key);

        if(isCurrent())clipper.flush();

        else clipper.discard();
      });

      opusStream.on("error",()=>{

        activeRecordings.delete(key);

        clipper.discard();

        console.warn('[VoiceListen] Audio stream error');
      });

    } catch (err) {
      activeRecordings.delete(`${guild.id}_${userId}`);
      console.error("[VoiceListen] speaking.start error:", err.message);
    }
  });
}
