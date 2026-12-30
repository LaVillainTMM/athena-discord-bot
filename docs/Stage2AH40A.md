# 2AH40A: live-failure corrective release

Baseline: athena-discord-bot-main(20261230-201831).zip.
Deployment logs from December 30 demonstrate configured but unavailable local
inference, 402 Gemini billing, actual shared cloud synthesis on four occasions,
and 2889 retained test-mode denied events. No cloud configuration changed.

## Corrections
- Steam offline tournament parser recognizes explicit laptop/desktop, punctuation
  between clauses, and CPU difficulty; still only prepares an authenticated
  installed game launch. No verified tournament navigation/combat adapter.
- Mobile game parser accepts written counts and omitted mode for play requests.
  Explicitly unsupported third-party game play is not silently launched. Mode
  must be specified for an owner-played tracker. No game automation added.
- Yazar compound request matches before model fallback. Requests launch of the
  exact installed application on the uniquely matched authenticated Android
  device with the existing approval flow. It does not access app-internal data
  or review manuscript contents. User must export the draft and supply it for
  private review. No source claims about the story are inferred.
- Shared speech diagnostics distinguish render/size failures in bounded logs.
  Desktop speaks short verification summary rather than transmitting the long
  project/receipt paths for narration. Existing preferred voice unchanged.
- Local model diagnostics distinguish DNS, connection, timeout and HTTP errors.
  A synthetic speech generation probe and owner test-mode admission check
  are now also available with no private content.
- Android source parser avoids mistaking Yazar/compound game requests for
  direct local launches. Build using scripts/buildAndroidStage2AH40A.ps1.
  Physical device and APK tests remain required.

## Live acceptance
From the existing Railway bot (not Ollama), run:
  node scripts/speechHealth.js --chat-probe --speech-probe --voice-admission
Check the separate Ollama service's private DNS and model installation, and
ensure the bot and model are in the same project and environment.
A configured host does not prove a running model.
Check owner membership in ADMIN_DISCORD_IDS rather than disabling retained
voice test mode indiscriminately. Voice capture requires separate policy consent.

Firestore code 9 on scoped memory queries is consistent with a missing or
not-ready composite index. In Firebase console, review/create collection
messages index with fields athena_user_id ASC, discord_user_id ASC,
conversation_scope ASC, createdAt DESC. Wait for index readiness and verify
the query. Preserve existing indexes and security rules.
Then run the existing Import Discord DM history desktop command. It only
imports explicitly linked pairs; the bounded scan cannot prove all history.

Knowledge backlog: logs show 105 universal-index batches with 525 inspected
unsupported IDs, zero indexed, and 306 no-verified-context reports. Legacy
review is executing but repeatedly needs privacy classification; source
verification is not equivalent to general claim promotion. No sharing or
approval safeguards are weakened by this release.

Test source with node --test and python -B -m unittest discover -s scripts
-p "test_*.py". Validate optional Android build and real device paths.
