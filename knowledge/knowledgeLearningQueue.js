import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import { createCorroborationProcessor } from "./approvedCorroborationPolicy.js";
import { readAssessmentEvidence } from "./evidenceReview.js";

import {runDueJob} from "../lib/researchControl.js";
import {workerLifecycle} from "./workerLifecycle.js";

let processing = false;

const assessmentEnabled=()=>[
  "ATHENA_KNOWLEDGE_APPROVAL",
  "ATHENA_KNOWLEDGE_ACQUISITION",
  "ATHENA_EVIDENCE_INSPECTION",
  "ATHENA_CLAIM_EXTRACTION",
  "ATHENA_CLAIM_REGISTRATION"
].every(k=>process.env[k]==="true");

export async function runReviewedAssessment(){
  if(!assessmentEnabled())return {status:"disabled"};

  return runDueJob(
    "reviewed_knowledge_assessment",
    300000,
    async()=>{
      const result=await processLearningQueue(5);

      console.log(
        "[KnowledgeAssessment]",
        JSON.stringify(result)
      );

      if(result.failed)
        throw Error("Assessment incomplete");

      return result;
    },
    300000,
    300000
  );
}

export function startReviewedAssessmentWorker(){
  if(
    process.env.ATHENA_KNOWLEDGE_ASSESSMENT!=="true" ||
    !assessmentEnabled()
  ){
    console.log("[KnowledgeAssessment] Disabled or required flags missing");
    return;
  }

  console.log("[KnowledgeAssessment] Enabled");

  const tick=()=>void workerLifecycle
    .run(runReviewedAssessment)
    .catch(()=>{
      console.warn(
        "[KnowledgeAssessment] Held or unavailable"
      );
    });

  tick();
  setInterval(tick,300000).unref();
}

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
