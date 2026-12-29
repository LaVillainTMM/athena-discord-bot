# Stage 2AH26B / 2AH27A
Use the trusted HTTPS Athena service domain followed by /api/admin/knowledge/workbench.
The reviewer must be enabled, have a verified email, be allowlisted via
ATHENA_KNOWLEDGE_ADMIN_UIDS, and have the athenaKnowledgeAdmin custom claim.
Use an existing Firebase Auth ID token or the Firebase Web API key and an
existing verified email/password account. Never enter service account credentials.

Review up to five exact proposals, optionally discover up to two now. Inspect
source leads, register permitted source content, inspect snapshot bytes, approve
processing, extract, inspect candidate, approve privacy, register, review each
evidence item, wait for assessment, inspect claim, promote, and separately share.
All gates remain in force. Use exact IDs/revisions/hashes returned by the API.
Source type values include primary_research, peer_reviewed_research,
government_record, official_documentation, academic_publication, direct_observation,
historical_record, secondary_source, news_report, user_statement.
Evidence decisions: approved, rejected, requires_investigation.
See the existing knowledge policy files for other rules.
Held or running means inspect before any retry, not verified completion.
The legacy lane exposes only metadata, not private source content.

The completion worker scans 50 migration records per due cycle by default plus
10 priority records, bounded at 10–100 normal records. Adjust only with knowledge
of Firestore costs. This does not replace evidence review or authorize sharing.

Voice admission skips samples with no eligible transcription engine. Separate
process diagnostics: node scripts/speechHealth.js; optional --probe loads the
local model and releases it (additional memory). The speech Dockerfile is
optional; deploy it explicitly if approved. Preferred TTS uses the existing
Sonia Neural profile when available; offline fallback sounds different.
No provider billing or account permissions are changed.
