# Combined Athena source release 2AH30–2AH35

Baseline: repository archive athena-discord-bot-main(20261230-054315).zip.
The supplied 01:58:53–05:42:34 UTC Railway sample has 445 general searches
with no eligible candidates, 23 assessment cycles with no work and 111
universal index cycles. Existing workers, source rights, privacy, account
authentication, and distribution gates are preserved. This is not a live
Firestore migration or production acceptance result.

| Stage | Implemented scope |
| --- | --- |
| 2AH30 | Internal, explicitly enabled machine promotion of claims with completed authenticated evidence reviews, current revision and sufficient corroboration; distinct machine audit actor. No promotion from an AI score, unreviewed source, unresolved contradiction or missing privacy/rights review. Existing legacy and evidence preparation remain running. |
| 2AH31 | Machine verification of exact historical World Bank source fields (population, land area, life expectancy at birth), bounded refresh catalog, expiry, source revision comparison, source attribution and retrieval across existing structured fact routes. Separate from unrestricted general sharing. |
| 2AH32 | Bounded serialized requests to the existing private Ollama runtime; test-mode Discord authorization before audio capture and aggregate voice health diagnostics. No automatic change of authorized identities, provider billing, voice or local model configuration. |
| 2AH33 | Idempotent private device-command history, mobile/desktop/Discord game requests via the existing encrypted account ledger, exact registered-device matching, explicit approval, cancellation and progress receipts. |
| 2AH34 | Deterministic local application view-plan resolution against exact observed controls; existing approval, process checks and uncertain-state journals remain. Read-only Windows readiness diagnostic. Existing Blender/gameplay workflows preserved. |
| 2AH35 | Approved Android game sessions, match accounting and private cross-platform status. Actual original built-in take-token practice game with deterministic results and a local AI policy; external titles are owner-played tracking only until there is a documented publisher-permitted adapter. |

## Opt-in configuration after deployment

With existing acquisition/assessment/approval/promotion/completion flags
enabled, set the following in the Athena Railway service as desired:
- ATHENA_AUTO_PUBLIC_STATISTICS=true: three fixed indicators, 12 countries,
  historical 2023 initial sweep, at most 3 records per five-minute cycle.
  Exact supported country/indicator/year requests use the existing structured
  interactive routing and rate limits even when the background flag is off.
- ATHENA_AUTO_REVIEWED_PROMOTION=true: only current, already authenticated
  reviewed claims may be promoted (up to five per cycle). It does not fabricate
  evidence, approve arbitrary pending proposals, or enable shared retrieval.
  Sharing requires its existing separate authorized rights review.
- ATHENA_VOICE_DEBUG=false (default): aggregate voice health, not per-speaker
  normal trace. Existing retained test-mode allowlist remains enforced.
- Leave ATHENA_STRICT_VOICE=true to preserve preferred en-GB-SoniaNeural.
  An independently provisioned, reachable private Ollama runtime is still
  required for full local AI generation. Do not set local-only before the
  existing speechHealth --chat-probe succeeds. No service/model downloads
  or billing changes are included.

Examples (private Discord DM or authenticated client):
- Athena, what was the population of Japan in 2023?
- Athena, verify land area of Canada in 2023.
- Athena, verify life expectancy at birth of United States in 2023.
Values are exact World Bank WDI source fields, not independent causal proof.
Official API documentation: https://datahelpdesk.worldbank.org/knowledgebase/articles/898581-api-basic-call-structures
CC BY 4.0 indicator descriptions: https://data.worldbank.org/indicator/SP.POP.TOTL ,
https://data.worldbank.org/indicator/AG.LND.TOTL.K2 ,
https://data.worldbank.org/indicator/SP.DYN.LE00.IN?locations=US .
The response validates country, indicator, year, numeric value, bounded
response, receipt and expiry. It will not send arbitrary legacy text or
overwrite the legacy inventory. Cached rows with a changed source value
retain the preceding revision and explain the revision rather than claiming
independent corroboration. It uses a separate public-source record collection
and exact lookup, not a universal free-form general claim index.

## Android companion v4

Install the new, signature-verified APK with the existing signing key. The
existing device token is preserved by upgrading rather than uninstalling.
Start user-authorized background request monitoring. Use:
- Athena play 10 practice matches of Athena Practice on my phone
  (approve notification to run the built-in original token exercise; visible
  animated turns, up to 20 matches, pause on leaving, stop and status).
- Athena track 10 Pride Ranked Matches of Dragon Ball Legends on my mobile phone
  (approve notification, then Open game and explicitly report each completed
  match upon returning; no autonomous external gameplay).
- Athena game status
  (reports progress and W/L/D; distinguishes built-in practice receipts
  from owner-reported external results).
- Athena cancel device task <task ID>

Game approvals expire in 10 minutes; claimed sessions end after two hours.
Only the exact registered phone may claim, append or stop a game session.
The encrypted ledger limits counts, preserves immutable game/mode/count,
checks sequential reports and rejects duplicates/conflicts. The built-in
practice receipt also checks the deterministic rule result on the server.
It proves rule consistency, not device execution attestation. There is no
screen capture, input injection, credential bypass, game-data extraction,
or automation of ranked third-party games. No adapter for Dragon Ball Legends
or other third-party games is installed. Publisher conduct notices describe
sanctions for unauthorized macros and unfair tools:
https://legends.dbz.space/news/5240 and https://legends.dbz.space/news/5112 .
External match tracking is not real external gameplay. The game activity is
private and uses the existing Android authentication and approval mechanisms.
If the tracking activity is destroyed, consult task status/cancel before
retrying. No automatic replay of uncertain reports.

## Acceptance

Run Node and Python regression suites and Android policy fixtures; build
the Android APK on Windows with existing Java 17, Gradle 8.9 and SDK35 via
scripts/buildAndroidStage2AH30_35.ps1. A source test is not a real APK build
or device operation. Run node scripts/machineKnowledgeStatus.js inside
Railway and node scripts/speechHealth.js --chat-probe, then inspect worker
activity after 12 minutes. Check authenticated history and actual phone
notification, practice match progress, manual external tracking and cancellation.
Use python scripts/athena_system_readiness.py on Windows. Launch the actual
desktop app, test an observed view operation, Blender saved copy, and local
multiplayer with human controllers. No changes to personal projects, devices,
production credentials or cloud deployment are made by applying this patch.
