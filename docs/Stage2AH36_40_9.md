# Stages 2AH36–2AH40.9: corrective release

Baseline: source archive athena-discord-bot-main(20261230-081543).zip.
The package is one source patch, not a claim that installed Windows, Railway
and Android applications already work.

## 2AH36: Conversation reliability
- The existing bounded Ollama fallback has a separate optional Dockerfile,
  private Railway config and allowlisted model bootstrap. No model is
  downloaded by the source installer. Current provider status and actual
  model presence can be inspected with `Athena conversation health`.
- Deployment: create a **separate** Railway service named athena-ollama in
  the same project/environment; choose the same repo/branch and select
  railway.ollama.toml as the config file. Do not modify the bot service's
  config. Do not expose a public domain/port. Mount a persistent volume at
  /root/.ollama. Review the image and hosting/storage charges before creating
  the service; pin the reviewed Ollama image digest for reproducibility.
- With approval, set ATHENA_LOCAL_CHAT_MODEL=qwen2.5:1.5b and
  ATHENA_OLLAMA_BOOTSTRAP=true on that separate service; after first pull,
  set bootstrap false. In the existing bot service set
  ATHENA_LOCAL_CHAT_HOST=athena-ollama.railway.internal,
  ATHENA_LOCAL_CHAT_MODEL=qwen2.5:1.5b, ATHENA_CHAT_MODE=cloud-first.
  Adjust hostname to assigned private DNS if different. The local model
  is smaller and may make errors; never granting tool permissions.
- Run `node scripts/speechHealth.js --chat-probe` inside the bot service.
  A non-exact synthetic response is not an exact probe pass. DNS, service,
  model download, compute capacity and provider generation remain runtime
  validation. No cloud billing fix is implied.

## 2AH37: Knowledge workers
- Bounded optional legacy review and universal index throughput controls.
- Official source acquisition preserves the next unattempted row during
  rate limit/cooldown rather than advancing across unattempted rows.
- 'Athena show verified profile of Japan in 2023' retrieves available
  current exact World Bank population, area and life expectancy receipts.
  Density is derived only when exact same-year source values exist.
  This is not open-domain claim approval. Preserve provenance/permissions
  and operator review requirements; never equate a stale record with truth.
- Check live `node scripts/knowledgeRecovery.js status` after deployment.
  Counts must demonstrate actual evidence acquisition and indexing;
  no automatic bulk approval of legacy records.

## 2AH38: Communication
- Failed model replies stored privately with unavailable status, excluded
  from conversational recall; explicit owner-bound DM import uses only
  exact reply references from one 25-message page. It does not infer pairs
  across pages or ambiguously adjacent messages; credentials and attachments
  are excluded. Storage failures/partial import are reported.
- Desktop commands: Import Discord DM history; Import older Discord DM history.
  User approves import, not a retroactive blanket data-sharing authorization.
- Guided Blender production offers spoken feedback using existing configured
  Discord voice; mic off unless separately enabled. Voice status reports
  playback/provider errors. No new voice substituted.

## 2AH39: Desktop Blender continuation
- Explicit selected folder can resolve saved original PNG/JPEG/WebP by hash,
  regardless of filename. Bound project and images are rechecked before editing.
- Existing animated local rig is handled via a separate copy-only adapter.
  Preserve active action, NLA track and original action signatures, append
  four separately named head/body clips and reopen to verify evaluated
  mesh movement. Reject unsupported driven rigs, NLA tweak mode, unsupported
  action layers, invalid bindings and invalid mesh motion.
- User may visibly open the saved copy. Source unchanged. Appended clips
  are not automatically active; choose them in Blender's Action Editor.
  This is not lip-sync, full-body movement, appearance reconstruction or
  full desktop GLB activation.
- Synthetic Blender check:
  `python scripts/stage2AH39_blender_smoke.py --blender "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"`
  No user assets loaded or changed.

## 2AH40 through 2AH40.9: Device task routing and validation
- Recognize the exact screenshot Steam offline tournament Player 1,
  max participants / Very Hard request even during model outages. Route
  to unique authorized Windows desktop, immutable preparation task.
  Approve via 'Receive device task'. Require discovery of exact installed
  Steam game; report launch_requested rather than pretend tournament played.
- Recognize singular casual match and compound open-and-play requests.
  For third-party mobile games, explicitly report unsupported autonomous
  play; optionally request owner-played match tracking via notification.
  Built-in Athena Practice remains independent. No publisher-specific
  menu/combat automation installed. Android package includes parser guard
  against incorrectly treating compound play requests as simple local app
  launch. Android task consent, target and package checks remain intact.
- No Full System mode requirement added. Authenticated device + relevant
  scope/consent still required.
- Test source with node --test and python -m unittest discover -s scripts
  -p "test_*.py". Optional Android build script reuses previously validated
  SDK 35, Build-Tools 34.0.0, Gradle 8.9, JDK17, signature check.
  A debug APK is not proof of a live device launch or match.
- Stage 2AH40.9: release tests, verified patch application, desktop
  synthetic Blender smoke. Live Railway, Windows, Android, voice and
  third-party game execution must be validated separately.
