# Stage 2AH21: Verified application tasks and source repair

This stage adds two owner-authorized Windows desktop workflows without requiring Full System mode. Existing Blender, gaming, chat, device registration, voice, and application workflows remain available.

## Application workspace

1. Open a supported Windows application normally. In Athena, type `inspect application workspace` to inspect its eligible UI Automation controls, or `plan application task` to create a task.
2. Select the running application's actual `.exe` and approve read-only inspection. Switch to that application within five seconds.
3. Review the available controls. Enter an exact local JSON plan or optionally approve sending your goal and the displayed control labels/states to the configured Athena chat service to suggest a plan. Review and edit the suggested plan.
4. Approve the exact state changes, then switch back to the selected application. Keep it foreground. Each operation rechecks authorization, window/process identity, control identity and original state; it verifies the resulting state. The bridge allows time to switch focus before each operation.
5. `application task status` shows the local journal. `resume application task` resumes a verified prefix only when the journal is ready and the same process remains running. An uncertain, blocked or interrupted in-flight operation is never blindly replayed. Inspect and approve a new plan instead. `forget application task` removes the journal after confirmation; it does not undo application changes.

The task supports one to six distinct observed controls: tabs, expanding/collapsing combo boxes, a small allowlist of view-only checkboxes/radio buttons, and vertical scrolling. It cannot type into fields, invoke arbitrary controls, make purchases, submit forms, install software, manage credentials, or operate Windows system tools or known browsers/account applications. Unsupported, ambiguous, stale or oversized inventories are rejected. A control that appears only after an earlier step needs a new inspection and plan. Receipts establish observed UI state only, not overall application output. Journal data is encrypted locally using Windows DPAPI and scoped to the authenticated owner and device.

## Source repair

1. Type `repair application source` in Athena, select the project folder, and select one to six local UTF-8 Python, JSON or JavaScript source files. Approve static inspection.
2. Review syntax diagnostics. Enter exact unique string replacements or explicitly approve an optional AI repair suggestion from a reviewed source excerpt and goal. A plan may have one to twelve replacements. JavaScript `.js` and `.mjs` are checked as modules, `.cjs` as CommonJS, using an already-installed Node executable.
3. Review the full candidate diff. Syntax checks do not execute the selected source. Invalid candidates are not published.
4. Choose an output parent outside the source project; approve publication. Athena creates a new directory with `candidate/` changed-file copies, `Review.diff` for review and `RepairReceipt.json` containing hashes and validation status. It does not alter the original project. Review and test the candidate in an appropriate isolated development environment before applying it.

This is a bounded source-repair workflow, not universal binary repair, whole-project testing, Frosty mod activation, or guaranteed functional correction. Only changed candidates receive syntax verification. Do not approve sending confidential sources or credentials to the AI service. Long inputs require selecting an excerpt or using a local plan. Existing workflows remain separate.

## Validation

Run `python -m unittest discover -s scripts -p 'test_stage2AH*.py'` and `node --test` on the backend test files in `knowledge/`. On Windows, parse `scripts/appTaskBridge.ps1` before running Athena; test a non-sensitive supported application first. Python tests simulate the bridge and DPAPI: a successful suite does not establish live Windows UI Automation behavior.
