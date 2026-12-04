import { randomUUID } from "node:crypto";
import { buildResearchProposal } from "./researchIntakePolicy.js";
import { buildAcquisitionTask } from "./knowledgeAcquisitionPolicy.js";
import { buildSourceCandidate, deduplicateSources } from "./sourceDiscoveryPolicy.js";
import { requireReviewNotes } from "./knowledgeAuthorizationPolicy.js";

export const DISCOVERY_ACTION = "discover_research_sources";

const validId = id =>
  typeof id === "string" && /^[a-f0-9]{64}$/.test(id);

const validAudit = id =>
  typeof id === "string" && /^[A-Za-z0-9]{20}$/.test(id);

export function createApprovedDiscovery({
  firestore, authorize, enabled, discover, timestamp
}) {
  return async function discoverApprovedTask(taskId, idToken) {

    if (!enabled() || !validId(taskId)) {
      throw new Error("Discovery disabled or invalid ID");
    }

    const reviewer = await authorize(idToken, DISCOVERY_ACTION);

    if (!reviewer?.uid || reviewer.action !== DISCOVERY_ACTION) {
      throw new Error("Unauthorized reviewer");
    }

    const taskRef = firestore
      .collection("athena_acquisition_queue")
      .doc(taskId);

    const executionId = randomUUID();

    async function readApproved(tx, status) {

      const snap = await tx.get(taskRef);
      const t = snap.data();

      if (!snap.exists ||
          t.status !== status ||
          t.taskId !== taskId ||
          t.requestedBy !== reviewer.uid ||
          !validId(t.proposalId) ||
          !validAudit(t.proposalApprovalAuditId) ||
          t.cacheEligible !== false ||
          (status === "discovery_running" &&
           t.discoveryExecutionId !== executionId)) {
        throw new Error("Task not eligible or ownership lost");
      }

      const p = (await tx.get(
        firestore.collection("athena_research_proposals")
          .doc(t.proposalId)
      )).data();

      const a = (await tx.get(
        firestore.collection("athena_knowledge_review_audit")
          .doc(t.proposalApprovalAuditId)
      )).data();

      if (!p || !a) {
        throw new Error("Approval records missing");
      }

      const proposal = buildResearchProposal(p);

      if (proposal.proposalId !== t.proposalId ||
          Object.keys(proposal).some(
            k => k !== "status" && p[k] !== proposal[k]
          ) ||
          p.status !== "approved_for_acquisition" ||
          p.taskId !== taskId ||
          p.approvedBy !== reviewer.uid ||
          p.approvalAuditId !== t.proposalApprovalAuditId ||
          a.action !== "approve_research_proposal" ||
          a.proposalId !== t.proposalId ||
          a.taskId !== taskId ||
          a.reviewerUID !== reviewer.uid ||
          a.topic !== p.topic ||
          a.generalResearchApproved !== true ||
          a.externalQueryApproved !== true ||
          a.schemaVersion !== 1) {
        throw new Error("Approval mismatch");
      }

      requireReviewNotes(a.reviewNotes);

      const expected = buildAcquisitionTask({
        topic: p.topic,
        subject: "Unclassified",
        objective: `Find attributable public sources for proposal ${t.proposalId}.`,
        origin: "authorized_manual",
        requestedBy: reviewer.uid,
        knowledgeScope: "general"
      });

      if (Object.keys(expected).some(
          k => !["status", "attempts"].includes(k) &&
               t[k] !== expected[k]
        ) ||
        t.attempts !== (status === "pending" ? 0 : 1)) {
        throw new Error("Task changed");
      }

      return t;
    }

    // Claim execution before contacting research providers.

    const task = await firestore.runTransaction(async tx => {

      const t = await readApproved(tx, "pending");

      tx.update(taskRef, {
        status: "discovery_running",
        discoveryExecutionId: executionId,
        attempts: 1,
        automaticRetry: false,
        discoveryStartedAt: timestamp(),
        updatedAt: timestamp()
      });

      return t;

    }, { maxAttempts: 1 });

    let sources = [];
    let status = "discovery_held";

    try {

      if (!enabled()) {
        throw new Error("Discovery disabled");
      }

      const current = await authorize(idToken, DISCOVERY_ACTION);

      if (current.uid !== reviewer.uid ||
          current.action !== DISCOVERY_ACTION) {
        throw new Error("Reviewer changed");
      }

      const result = await discover(task);

      if (result?.status === "discovered" &&
          Array.isArray(result.sources) &&
          result.sources.length <= task.maxSources) {

        sources = deduplicateSources(
          result.sources.map(s => buildSourceCandidate(s)),
          task.maxSources
        );

        if (sources.length) {
          status = "awaiting_source_inspection";
        }

      } else if (result?.status === "no_sources") {

        status = "discovery_no_sources";
      }

    } catch {

      sources = [];
      status = "discovery_held";
    }

    // Recheck permissions before storing source metadata.

    const current = await authorize(idToken, DISCOVERY_ACTION);

    if (!enabled() ||
        current.uid !== reviewer.uid ||
        current.action !== DISCOVERY_ACTION) {
      throw new Error(
        "Discovery completion not authorized; inspect claim"
      );
    }

    return firestore.runTransaction(async tx => {

      await readApproved(tx, "discovery_running");

      const refs = sources.map(s =>
        firestore.collection("athena_research_sources")
          .doc(s.sourceId)
      );

      const existing = [];

      for (const ref of refs) {
        existing.push(await tx.get(ref));
      }

      for (let i = 0; i < refs.length; i++) {

        if (existing[i].exists &&
            existing[i].data().sourceId !== sources[i].sourceId) {
          throw new Error("Source identity conflict");
        }
      }

      for (let i = 0; i < refs.length; i++) {

        if (!existing[i].exists) {
          tx.create(refs[i], {
            ...sources[i],
            discoveredAt: timestamp(),
            updatedAt: timestamp()
          });
        }
      }

      tx.update(taskRef, {
        status,
        discoveredSourceIds: sources.map(s => s.sourceId),
        sourceCount: sources.length,
        discoveryCompletedAt: timestamp(),
        updatedAt: timestamp(),
        automaticRetry: false
      });

      return {
        taskId,
        status,
        sourceCount: sources.length,
        automaticRetry: false
      };

    }, { maxAttempts: 1 });
  };
}
