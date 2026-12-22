# Stage 2AH24 — adaptive local application projects

This is additive to 2AH21's single-inventory tasks and the existing Blender,
source repair, Frosty, mod staging, gaming, authenticated device, and voice
workflows. No Full System toggle is required. Use an authenticated registered
non-administrator Windows desktop session.

## Features

1. Fresh exact-window UI Automation inventory before each independently
   approved ordered view operation, including controls revealed by previous
   steps. Complete inventories and unique exact selectors are required.
2. Owner-editable recipe of 1–8 actions and 1–4 final assertions, optionally
   using an explicitly approved AI suggestion for initially visible controls.
   AI suggestions are not granted authority and are always reviewed.
3. Exact ID/name/type selection, or unique exact name/type among eligible
   controls when the owner intentionally specifies a future selector with
   null ID. Already-satisfied steps are observed without sending input.
4. Fresh final read-only verification of all specified final visible
   assertions; separate transient, owner-approved local foreground-client
   thumbnail preview. No raw screenshot files or cloud image uploads.
5. Detailed blockage reasons and explicit read-only reconciliation of an
   interrupted action on the original runtime control. No blind replay.
6. Private owner/device-bound encrypted checkpoint, verified prefix resume
   and final-check-only retry. No replay of already-accounted-for steps.
7. Owner-selected handoff to Blender studio character production, source
   candidate repair, Frosty audit, or ZIP mod staging with all existing
   workflow-specific approvals. Handoff does not automatically finish a project.
8. Dedicated regression tests for the recipes, checkpoint invariants,
   target identity, preview, and desktop routing.

## Usage

1. Start a non-sensitive local desktop application that exposes eligible
   Windows UI Automation view controls. Say or type
   **Athena, plan application project**. Select the running executable and
   approve the read-only inspection; switch to it within five seconds.
2. Review the inventory, enter the view goal, and choose local planning or
   optionally approve sending the exact goal/eligible control labels and
   states to the configured Athena chat service. The starter local draft is
   only an editable example; it is not automatically inferred from the goal.
3. Edit and approve an exact ordered recipe. Example only (actual names/IDs
   depend on the running application):
   ```json
   {
     "goal": "Show grid in the View workspace",
     "steps": [
       {"id":"ViewTab","name":"View","type":"ControlType.TabItem","desired":"selected"},
       {"id":null,"name":"Show grid","type":"ControlType.CheckBox","desired":"on"}
     ],
     "verify":[
       {"id":null,"name":"Show grid","type":"ControlType.CheckBox","desired":"on"}
     ]
   }
   ```
   The first selector must resolve in the initial complete inventory. Later
   selectors may target known controls revealed by earlier steps, but
   must resolve uniquely at runtime. A control not present or ambiguous is
   never guessed or clicked. Final assertions should be visible together
   at the end of the recipe.
4. Keep the same application foreground. Every step uses the existing exact
   Stage 21 UIA adapter and state checks. The bridge waits five seconds before
   each inspection/action call; several steps can take a minute or more.
   Unsupported controls, focus/process changes, incomplete inventories, and
   verification failures stop execution. Stop Control cancels the active task.
5. **Athena, application project status** reports the checkpoint. For blocked
   steps, correct the visible workspace only if appropriate, then say
   **Athena, resume application project** and approve the remaining scope.
   Previously accounted steps are not replayed. Final-check blockage resumes
   checks only. If a process/window identity changes, prepare a new recipe.
6. If an operation is in flight or uncertain, say **Athena, reconcile
   application project**. Athena only re-inspects the original control's
   ID, name, type and runtime ID. If its requested state is visible, Athena
   records an observation (not proof who caused it) and can offer resume on
   a separate command. Otherwise inspect and approve a new recipe, rather
   than replaying a potentially completed action.
7. **Athena, review application result** requests a separately approved,
   reduced thumbnail of the exact application. Switch back within 12 seconds.
   Use a fully visible client on the primary monitor, without private overlays.
   The preview is in memory, not saved or uploaded; it is a human visual
   review, not automatic semantic image evaluation.
8. When the recipe is complete, **Athena, application project handoff** lets
   the owner choose among the existing dedicated workflows. Each has its
   own approvals and result validation. **Athena, forget application project**
   forgets only the recipe checkpoint; it does not undo application changes.

## Limits

The eligible controls are still tabs, expand/collapse combo boxes, allowlisted
view-only checkbox/radio preferences, and bounded vertical scroll. Generic
button invocation, typing into arbitrary fields, form submission, browser and
account automation, elevation, destructive edits, installs, downloads, and
script execution are not supported by this recipe lane. It is not a universal
application agent or proof of file output. Some complex apps (including Blender
UI regions) expose few or no eligible UIA controls; use their dedicated
workflows instead. The preview does not initiate any action. The test suite
simulates UIA and DPAPI; actual Windows application behavior remains to be
verified on the owner's device.
