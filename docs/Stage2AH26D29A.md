# Athena combined reliability release (2AH26D–2AH29A)

Baseline: supplied 2026-12-29 22:38:50 repository snapshot. This is a source
release, not a live deployment or assertion that all facts or device actions
have been verified.

- Legacy review and universal index use renewable 5-minute transaction-fenced
  leases, bounded retries and recurring sweeps. A previous unleased running/held
  state is deliberately NOT stolen. After the old deployment is stopped,
  inspect `node scripts/machineKnowledgeStatus.js` and recover only the relevant
  unleased worker using `node scripts/recoverKnowledgeWorker.js legacy_review_v1 --confirm-stopped`
  or `universal_index --confirm-stopped`. Active managed leases cannot be reset.
  Both workers poll again without a restart after recovery. Flags:
  ATHENA_LEGACY_REVIEW=true, ATHENA_INDEX_WORKER=true. Separate priority cursor
  checks up to 5 explicitly shared candidates; every write/retrieval rechecks
  authoritative rights, privacy, evidence and audit. Full scans use a separate
  cursor and one-hour inter-sweep interval. Watch Firestore reads/costs.
- Fresh exact Crossref DOI leads from recognized non-user-associated autonomous
  metadata may be acquired, machine approved, exactly matched and indexed.
  Flags: ATHENA_AUTO_PUBLIC_METADATA_APPROVAL, ATHENA_KNOWLEDGE_COMPLETION,
  ATHENA_SOURCE_DISCOVERY, ATHENA_KNOWLEDGE_ACQUISITION = true. No raw personal
  content transmitted; maximum 3 newly fetched DOI records per 5-minute cycle.
  Exact NHTSA campaign and DOI lookup now reach shared registry lookup from
  text/voice and authenticated clients. Registry fields are **not** proof of
  article conclusions, vehicle applicability or event causation.
- General assessment uses corroboration checks at promotion as well as
  assessment. The workbench ready_claims lane provides exact revision/status
  for human review. Arbitrary legacy records cannot be certified truthful
  by a model score or changed to shared. Pending evidence, contradictions,
  copied sources and rights/privacy gaps remain held. The existing approved
  acquisition, evidence, claim and sharing steps remain necessary.
- Universal index now supplies bounded discovery candidates to the general
  search path. Hints are not content; matching current revision/evidence and
  sharing audit must be revalidated before returning authoritative knowledge.
- Independent Ollama client checks its exact model on localhost or
  *.railway.internal. Use the existing private-runtime service if present;
  otherwise provision it separately, with approval for resource/storage/model
  download costs. Set ATHENA_LOCAL_CHAT_HOST to its private hostname,
  ATHENA_LOCAL_CHAT_MODEL=qwen2.5:1.5b (or existing supported model), optionally
  ATHENA_CHAT_MODE=local-only. No public inference endpoint or new cloud account
  is required. `node scripts/speechHealth.js --chat-probe` checks generation,
  not merely configuration. Limited deterministic acknowledgements are not AI.
- One preferred voice: en-GB-SoniaNeural (existing Discord profile).
  ATHENA_STRICT_VOICE=true disallows alternate TTS voices across Discord and
  shared speech; requires a working Azure Speech configuration. If unavailable,
  text remains available; no substitute voice is mislabeled. Voice-style history
  uses exact account private conversation pairs and text-only observed metrics,
  not voiceprint authentication or inferred personality.
- New Android build version 3: chat retains drafts on failure; request polling
  has an independent executor. Private account and direct Discord DM history
  require explicit consent and verified registered owner-chat identity.
  Remote task phrases use the existing task queue and each target must approve.
  Background monitoring distinguishes task-service failure from rejected
  enrollment. Exact installed package is checked before claim and launch;
  unresolved launcher requests are not offered an approval action.
  Android acceptance of an intent is not proof an application loaded.
- Windows local gameplay uses actual next free candidate XInput slot 2–4, even
  if an intermediate slot is free, provided slot 1 is occupied; strict local
  session still waits for owner confirmation of in-game assignment, adapter
  neutrality and safe release. No automatic driver installation or online play.
  Invalid gameplay frames stop bounded decisions. Application operation reports
  verified step progress; interrupted/uncertain journals never auto-replay.
- Build the Android APK using the provided PowerShell script and existing
  JDK17/Gradle8.9/SDK35/Build-Tools34: scripts/buildAndroidStage2AH26D29A.ps1.
  Do not report APK success until compiled/signature-verified on Windows.
  Upgrade using the same signing key. Existing user data/Blender files,
  authentication, approvals, voice protections and provider cooldowns preserved.

Live acceptance: inspect worker progress twice at least 12 minutes apart;
test an exact public DOI, a recall campaign, authorized shared claim retrieval,
a contradictory claim, local model generation, Discord response and voice,
Android message and history, Android notification approval and real app open,
Windows operation with verified result, and local multiplayer with 2 humans.
Do not interpret a passing source test as live success.
