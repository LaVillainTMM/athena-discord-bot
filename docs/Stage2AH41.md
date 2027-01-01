# Stage 2AH41 — knowledge continuity and evidence integrity

The prior pipeline rejected non-canonical IDs at the general index. An old ID
is not proof of invalid information, and must not be renamed into a verified
claim. Stage 41 adds a separate reconciliation route.

- Inventory uses the existing fenced sweep lease and persisted retry schedule.
  Old unfenced running/held states remain operator-controlled.
- The broad universal index registers eligible non-canonical records in the
  existing deterministic legacy migration collection rather than indexing them
  or falsely authorizing sharing. New and changed untouched records are queued
  for review. Existing classifications, preparation proposals and approvals
  are not overwritten.
- Legacy triage recognizes narrowly scoped public research leads as leads only.
  Completion checks migration identity and source revision. Failed records
  don't stop a completion batch.
- A separate fresh registry pass creates only current exact public metadata
  receipts; external source cooldowns do not block this local pass. Legacy
  reference links record the precise registry revision and never authorize
  the original body. Stale links are held when examined again.
- Stale existing assessment tasks with newer evidence can be requeued after
  revalidating each evidence record with the existing authenticated
  provenance reader. No audits, claims, evidence or reviewer identities
  are invented. Promotion remains gated by the current reviewed-evidence
  policy; general sharing remains a separate authorization.
- Repair eligible canonical search terms and the universal index; stale public
  metadata receipts in the first bounded result window won't block the next.
- Production read-only health: `node scripts/stage2AH41Health.js`. Optional
  explicit bounded local maintenance: `node scripts/stage2AH41Health.js
  --run-local-maintenance`. No external source requests are issued by these
  explicit maintenance jobs. Existing workers retain their normal schedules,
  provider cooldowns, flag gates and permissions.

Keep existing flags enabled as authorized. No new secrets or flags required.
No bulk approval, raw source transfer, deletion or privacy scope expansion.
Counts of links/receipts/flags are not proof that general claims are verified or
shared. The health probe samples live exact registry recall and independently
authorized general retrieval; empty samples remain unverified. New worker jobs
are bounded and scheduled; processing the historical backlog will take time.
