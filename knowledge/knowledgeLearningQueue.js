import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import { createCorroborationProcessor } from "./approvedCorroborationPolicy.js";
import { readAssessmentEvidence } from "./evidenceReview.js";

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

export const processLearningTask = createCorroborationProcessor({
  firestore,
  readAssessmentEvidence,

  timestamp: () =>
    admin.firestore.FieldValue.serverTimestamp(),

  deleteField: () =>
    admin.firestore.FieldValue.delete()
});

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
