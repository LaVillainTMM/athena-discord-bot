import { buildResearchProposal, RESEARCH_PROPOSALS } from "./researchIntakePolicy.js";
import { buildAcquisitionTask } from "./knowledgeAcquisitionPolicy.js";
import { requireReviewNotes } from "./knowledgeAuthorizationPolicy.js";

export const APPROVAL_ACTION = "approve_research_proposal";

function validateRequest(id, review) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) ||
      typeof review?.expectedTopic !== "string" ||
      review.generalResearchApproved !== true ||
      review.externalQueryApproved !== true) {
    throw new Error("Explicit research approval required");
  }

  return requireReviewNotes(review.reviewNotes);
}

export function createProposalApproval({
  firestore, serverTimestamp, authorize, enabled
}) {
  return async function approveResearchProposal(id, review, idToken) {

    if (!enabled()) {
      throw new Error("Research approval disabled");
    }

    const notes = validateRequest(id, review);

    const reviewer = await authorize(
      idToken, APPROVAL_ACTION
    );

    if (!reviewer ||
        reviewer.action !== APPROVAL_ACTION ||
        typeof reviewer.uid !== "string" ||
        !reviewer.uid.trim()) {
      throw new Error("Reviewer authorization required");
    }

    const proposalRef = firestore
      .collection(RESEARCH_PROPOSALS)
      .doc(id);

    return firestore.runTransaction(async tx => {

      const snapshot = await tx.get(proposalRef);

      if (!snapshot.exists) {
        throw new Error("Proposal missing");
      }

      const p = snapshot.data();
      const expected = buildResearchProposal(p);

      if (expected.proposalId !== id ||
          p.proposalId !== id ||
          p.topic !== expected.topic ||
          p.topic !== review.expectedTopic ||
          Object.keys(expected).some(key => p[key] !== expected[key])) {
        throw new Error("Proposal changed or not eligible");
      }

      const task = buildAcquisitionTask({
        topic: p.topic,
        subject: "Unclassified",
        objective: `Find attributable public sources for proposal ${id}.`,
        origin: "authorized_manual",
        requestedBy: reviewer.uid,
        knowledgeScope: "general"
      });

      const taskRef = firestore
        .collection("athena_acquisition_queue")
        .doc(task.taskId);

      const existing = await tx.get(taskRef);

      if (existing.exists) {
        throw new Error("Acquisition task already exists");
      }

      const auditRef = firestore
        .collection("athena_knowledge_review_audit")
        .doc();

      const now = serverTimestamp();

      tx.create(auditRef, {
        action: APPROVAL_ACTION,
        proposalId: id,
        taskId: task.taskId,
        reviewerUID: reviewer.uid,
        topic: p.topic,
        reviewNotes: notes,
        generalResearchApproved: true,
        externalQueryApproved: true,
        createdAt: now,
        schemaVersion: 1
      });

      tx.create(taskRef, {
        ...task,
        proposalId: id,
        proposalApprovalAuditId: auditRef.id,
        cacheEligible: false,
        createdAt: now,
        updatedAt: now
      });

      tx.update(proposalRef, {
        status: "approved_for_acquisition",
        taskId: task.taskId,
        approvalAuditId: auditRef.id,
        approvedBy: reviewer.uid,
        approvedAt: now,
        updatedAt: now
      });

      return {
        proposalId: id,
        taskId: task.taskId,
        status: "approved_for_acquisition",
        automaticExecution: false
      };

    }, { maxAttempts: 1 });
  };
}
