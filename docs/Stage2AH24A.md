# Stage 2AH24A - System reliability corrections

- Voice delivery receives actual playback outcomes.
- One actual delivery failure holds the response.
- Conversational interruptions have a four-attempt bound.
- Only completely delivered segments are counted; partial speech may repeat within a segment.
- Assistant-mode local task status remains available while busy.
- No concurrent desktop actions or automatic approvals.
- Voice profile centralized on existing SoniaNeural.
- Configured fallback status does not certify provider availability.
- Bounded second knowledge candidate page when first page is full and fewer than five records qualify.
- Raw and eligible knowledge retrieval diagnostics.
- No unauthorized promotion or modification of legacy knowledge.
- Bounded account history scan: 100 raw rows, up to 25 displayable.
- Account-filtered active memory.
- No inference of private scope or automatic historical migration.
- Invalid device command detection and queue capacity visibility.
- Existing 32-record queue and idempotency retained for compatibility.
- Authenticated platform metadata for client chat.
- Separate bounded evidence and chat admission.
- Private history write failure no longer discards an already generated reply.
- Existing provider circuit limits retained.
- Optional configuration documented without automatically enabling services.
- Existing credentials and Blender assets unchanged.

Live checks:
1. Athena task status while Blender is busy.
2. Athena service status.
3. Compare spoken Discord and desktop replies.
4. Chat history, Older history, and Discord DM history.
5. Athena device tasks in private Discord DM.
6. Android chat after backend deployment.
7. Review KnowledgeSearch raw and eligible candidate counts.

Use scripts/knowledgeBacklogStatus.js only from an authorized Firebase operator environment.

This upgrade does not repair provider billing, migrate every historical message, or prove successful phone launches.

Proceed to Stage 2AH25 after operational verification.
