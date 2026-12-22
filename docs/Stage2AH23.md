# Stage 2AH23 — live local gameplay calibration and tactical adaptation

This additive upgrade uses Stage 2AH20's authenticated Windows desktop route,
including Assistant mode. The existing screenshot calibration, combat practice,
Blender production and other Athena functions remain available.

## 2AH23.1–2AH23.6

1. Guided live game-client calibration: capture reduced HUD/cue feature vectors
   for 2–6 game-specific states plus halt. No saved raw screenshots or inputs.
2. Distinct-frame, aspect-ratio and held-out cross-state validation. Existing
   owner/device/game/mode/slot profile is only replaced after explicit approval.
3. Twelve-sample read-only recognition audit with per-sample normalized HUD and
   cue errors, ambiguity, capture latency, and targeted recalibration guidance.
4. Session-local tactical switching: after two fully executed instances of the
   same action leave the same state unchanged despite a configured transition
   goal, prefer an eligible alternative if one exists. No new controls are
   generated. Existing negative owner feedback vetoes remain authoritative.
5. Verified session summaries include recognized tactical state coverage and
   same-state action switches (not a claim of game success).
6. Text and existing voice routing, dynamic next available XInput slot, exact
   executable/window/controller inventory, dual confirmation gates, emergency
   stop, encrypted approved learning and controller release are retained.

## First real local test

Start the intended offline local game in windowed/borderless mode on the
primary display. Verify the game permits the intended local controller use.
Use one to three existing controllers in contiguous XInput slots starting at 1
when Athena joins. Existing vgamepad and a functioning compatible driver are
required for actual input. No driver installation occurs.

1. Say or type **Athena, detect local game**. Approve read-only discovery and
   switch to the game within five seconds.
2. If no adequate calibration exists, say **Athena, calibrate live local game**.
   Select versus or coop and the XInput slot to calibrate. Capture the intended
   in-game player HUD and cue region. Enter real game-specific button mappings
   and 2–6 recognizable state labels. Use a human-controlled local session to
   put the intended player into those states if needed.
3. For every state including halt, follow the on-screen dialog, switch back to
   the same game within 12 seconds, and press Ctrl+Alt+Shift+F9 for two or three
   distinct samples, releasing the chord each time. Each fresh press has a
   25-second deadline. Keep focus and controller inventory unchanged throughout
   each capture. Athena does not create or drive any controller during this
   process. A failed or canceled capture does not modify the existing profile.
   Review calibration and explicitly authorize saving it, then optionally
   specify desired visual transitions. Changes to calibration create a new
   learning identity; no old learning is merged into the new one.
4. Say **Athena, diagnose gameplay recognition** and choose the same mode and
   profile slot. Switch to the running game to record 12 reduced observations.
   Check the reported state labels, HUD/cue error, ambiguity and latency.
   Adjust crops or sample views if labels are wrong or unknown. Numeric errors
   are normalized RGB differences, not model confidence probabilities.
5. Say **Athena, join the game**, **Athena, play tactical local game**, or
   **Athena, play as player 2**. The managed workflow detects the next available
   candidate XInput slot (2, 3 or 4); the words “player 2” do not override
   existing controllers. A matching calibration is required. Disconnect a
   temporary human calibration controller if necessary BEFORE discovery.
6. Review and approve the exact local game session. Switch to its local join
   screen. Press Ctrl+Alt+Shift+F9 to permit ONE A pulse and release the chord.
   Verify the actual in-game player assignment does not conflict with a human.
   Enter the calibrated local arena and press the chord again. If the game does
   not support the candidate player, do not confirm or continue.
7. Athena runs only approved actions for 15–90 seconds, up to 48 decisions.
   Fresh stable visual observations are still required between pulses. Unknown
   or halt ends tactical input. Ctrl+Alt+Shift+F10 or Stop Control cancels at the
   next worker check. Inspect the controller release and review optional local
   feedback. No automatic retry.

## Scope

This is a calibrated screen-feature controller policy, not a general game AI
trained to locate all players, read health/move data, or win matches. Actual
in-game placement, frame recognition and compatibility must be verified by
the owner. XInput slots are not in-game player identities. No online play,
game memory, game hooks, anti-cheat bypass, game modification, driver installs,
or screenshot upload. The first actual Naruto Storm Connections match remains
a local hardware test. Existing prior profiles are not automatically rewritten.
