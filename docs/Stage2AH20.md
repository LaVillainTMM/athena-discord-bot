# Stage 2AH20 — managed local gaming

This is an additional workflow. Existing character, Blender, Frosty, account,
desktop, controller practice and combat workflows remain available. It works
in an authenticated non-elevated Windows Athena desktop session, including
Assistant mode. Voice uses the existing desktop voice-command route.

## First live test (offline, permitted local play only)

1. Start a supported game in windowed or borderless mode on the primary display.
   Connect one to three human controllers. Select the desired local play mode.
2. Say or type **Athena, detect local game**; approve the read-only inspection,
   then switch back to the game in five seconds. The report shows the exact
   executable, connected XInput slots, next candidate slot and whether the
   existing vgamepad Python package is detectable. It does not prove the driver
   works or identify physical hardware or in-game player numbers.
3. Say **Athena, configure adaptive local game**. Confirm the detected game,
   versus/co-op mode, and intended XInput slot. If the exact calibration does
   not exist, select two to six distinct visual states plus halt, two to three
   game-client screenshots per state, HUD/cue crop percentages, and actual
   game-specific controller bindings. Use only screenshots of the game client
   (no desktop overlays or private information). Keep aspect ratio consistent.
   For a local Naruto match, approach/attack/defend are example labels; use
   visually distinguishable states from the actual assigned character/slot.
   The example button syntax is not a verified control mapping.
4. Optionally enter desired transitions to other calibrated states (for example
   approach -> attack), or leave them blank. These measure visual labels only.
5. Say **Athena, observe local game** and verify the five reported live labels
   against the game. Recalibrate if labels are unknown or incorrect. This
   command does not create a virtual controller or send inputs.
6. Say **Athena, play adaptive local game** or **Athena, join the game**.
   Approve the exact path, mode, slot, bindings and time limit.
7. Switch to the same game's permitted local join screen. Press
   Ctrl+Alt+Shift+F9 once, then release it. Athena attempts one verified A pulse.
   Check the game's actual player assignment. If the assignment is wrong,
   do not confirm or continue. Enter the calibrated local arena and press
   Ctrl+Alt+Shift+F9 again. Each gate has a 25-second deadline.
8. Recognized states trigger only previously approved controller actions.
   The next pulse requires fresh observations. A stale, unknown or halt state
   stops a sequence. Sessions are limited to 15–90 seconds and 48 decisions.
   Ctrl+Alt+Shift+F10 or Athena Stop Control cancels at the next worker check.
   Do not resume automatically; verify that the virtual controller disappeared.
9. Review the session. Explicitly approve saving aggregate transition evidence
   and optional helpful/unhelpful ratings. Use **Athena, gameplay learning
   report** to inspect counts or **Athena, forget gameplay learning** to remove
   the current calibration's separate learning record. Changing calibration
   produces a new learning identity; old records are not transferred.

## Limits and prerequisites

- Only existing compatible vgamepad and Windows XInput support are used.
  No driver or package installation occurs.
- XInput slot 2, 3 or 4 is a candidate, not an assertion about player identity.
  Games can assign players differently, or support fewer local players.
- Per-game and per-slot calibration is necessary. A small, calibrated visual
  classifier is not a general trained game-playing model. Recognition may
  fail with moving cameras, overlays, unfamiliar characters or display modes.
- The foreground executable and exact process/window identity must remain
  unchanged; controller topology changes stop the session. Other players'
  controllers are never driven by Athena.
- No game memory access, hooks, anti-cheat bypass, online multiplayer, game
  asset changes, or automatic driver installation. The owner must verify
  permitted offline mode before both confirmation gates.
- Local transition counts do not measure match wins, damage or actual objective
  completion. Input receipts prove observed virtual controller states, not game
  acceptance. Windows/game compatibility requires live testing.
