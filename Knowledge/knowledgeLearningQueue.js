import { admin, firestore } from "../firebase.js";
import { COLLECTIONS } from "./knowledgeRepository.js";
import { validateKnowledge } from "./knowledgeValidator.js";

let processing = false;

export async function getPendingLearningTasks(
  limit = 5
) {
  const safeLimit = Math.max(
    1,
    Math.min(20, Math.floor(Number(limit) || 5))
  );

  const snapshot = await firestore
    .collection(COLLECTIONS.queue)
    .where("status", "==", "pending")
    .limit(safeLimit)
    .get();

  return snapshot.docs.map(doc => ({
    ...doc.data(),
    taskId: doc.id
  }));
}

export async function processLearningTask(task) {
  const ref = firestore
    .collection(COLLECTIONS.queue)
    .doc(task.taskId);

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(task.knowledgeId);

  const assessment = await validateKnowledge(
    task.knowledgeId
  );

  const timestamp =
    admin.firestore.FieldValue.serverTimestamp();

  return firestore.runTransaction(async tx => {
    const current = await tx.get(ref);
    const claim = await tx.get(claimRef);

    if (!current.exists || !claim.exists) {
      return { status: "missing" };
    }

    if (current.data().status !== "pending") {
      return { status: "skipped" };
    }

    if (claim.data().verified === true) {
      tx.update(ref, {
        status: "completed",
        completedAt: timestamp
      });

      return { status: "completed" };
    }

    tx.update(ref, {
      status: assessment.eligibleForApproval
        ? "awaiting_approval"
        : "awaiting_evidence",
      assessment,
      attempts:
        admin.firestore.FieldValue.increment(1),
      lastCheckedAt: timestamp
    });

    tx.update(claimRef, {
      classification: assessment.classification,
      verificationStatus:
        assessment.verificationStatus,
      verified: false,
      evidenceAssessment: assessment,
      updatedAt: timestamp
    });

    return assessment;
  });
}

export async function processLearningQueue(
  limit = 5
) {
  if (processing) {
    return {
      status: "busy",
      processed: 0
    };
  }

  processing = true;

  let processed = 0;
  let failed = 0;

  try {
    const tasks = await getPendingLearningTasks(limit);

    for (const task of tasks) {
      try {
        await processLearningTask(task);
        processed++;
      } catch (error) {
        failed++;

        console.error(
          "[KnowledgeQueue] Task failed:",
          task.taskId,
          error.message
        );
      }
    }

    return {
      status: "finished",
      processed,
      failed
    };
  } finally {
    processing = false;
  }
}
