import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  evaluateEvidence
} from "./knowledgeValidator.js";

let processing = false;

export async function getPendingLearningTasks(
  limit = 5
) {

  const safeLimit = Math.max(
    1,
    Math.min(
      20,
      Math.floor(Number(limit) || 5)
    )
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

  if (
    !task ||

    typeof task.taskId !== "string" ||

    !/^[a-f0-9]{64}$/.test(task.taskId) ||

    task.taskId !== task.knowledgeId
  ) {
    throw new Error(
      "Invalid learning task"
    );
  }

  const ref = firestore
    .collection(COLLECTIONS.queue)
    .doc(task.taskId);

  const claimRef = firestore
    .collection(COLLECTIONS.claims)
    .doc(task.knowledgeId);

  const evidenceQuery = firestore
    .collection(COLLECTIONS.evidence)
    .where(
      "knowledgeId",
      "==",
      task.knowledgeId
    )
    .limit(101);

  return firestore.runTransaction(
    async tx => {

      const [
        current,
        claim
      ] = await tx.getAll(
        ref,
        claimRef
      );

      if (
        !current.exists ||
        !claim.exists
      ) {
        return {
          status: "missing"
        };
      }

      if (
        current.data().status !== "pending"
      ) {
        return {
          status: "skipped"
        };
      }

      const timestamp =
        admin.firestore.FieldValue
          .serverTimestamp();

      if (claim.data().verified === true) {

        tx.update(ref, {

          status: "completed",

          completedAt: timestamp
        });

        return {
          status: "completed"
        };
      }

      const evidenceSnapshot =
        await tx.get(evidenceQuery);

      if (evidenceSnapshot.size > 100) {

        tx.update(ref, {

          status: "requires_manual_review",

          reason: "Evidence review limit exceeded",

          updatedAt: timestamp
        });

        return {
          status: "requires_manual_review"
        };
      }

      const evidence =
        evidenceSnapshot.docs.map(doc => ({
          ...doc.data(),
          evidenceId: doc.id
        }));

      const assessment =
        evaluateEvidence(evidence);

      tx.update(ref, {

        status:
          assessment.eligibleForApproval
            ? "awaiting_approval"
            : "awaiting_evidence",

        assessment,

        assessedEvidenceRevision:
          claim.data().evidenceRevision || 0,

        attempts:
          admin.firestore.FieldValue.increment(1),

        lastCheckedAt: timestamp,

        updatedAt: timestamp
      });

      tx.update(claimRef, {

        classification:
          assessment.classification,

        verificationStatus:
          assessment.verificationStatus,

        verified: false,

        evidenceAssessment:
          assessment,

        assessedEvidenceRevision:
          claim.data().evidenceRevision || 0,

        updatedAt: timestamp
      });

      return assessment;
    }
  );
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

    const tasks =
      await getPendingLearningTasks(limit);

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
