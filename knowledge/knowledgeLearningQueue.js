import {
  admin,
  firestore
} from "../firebase.js";

import {
  COLLECTIONS,createKnowledgeId
} from "./knowledgeRepository.js";

import { createCorroborationProcessor } from "./approvedCorroborationPolicy.js";
import { readAssessmentEvidence } from "./evidenceReview.js";

import {runDueJob} from "../lib/researchControl.js";
import {createAssessmentRecovery} from "./assessmentRecovery.js";
import {workerLifecycle} from "./workerLifecycle.js";

let processing = false;

const assessmentEnabled=()=>[
  "ATHENA_KNOWLEDGE_ASSESSMENT",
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
    async checkpoint=>{
      const result=await processLearningQueue(5,checkpoint?.after);

      console.log(
        "[KnowledgeAssessment]",
        JSON.stringify(result)
      );

      // Failed items remain pending for reuse on the next sweep; advance
      // a bounded cursor so a malformed old task cannot starve newer tasks.
      return result;
    },
    300000,
    300000
  );
}

const recoverStaleTask=createAssessmentRecovery({
  db:firestore,readEvidence:readAssessmentEvidence,deriveId:createKnowledgeId,
  stamp:()=>admin.firestore.FieldValue.serverTimestamp(),
  deleteField:()=>admin.firestore.FieldValue.delete(),enabled:assessmentEnabled
});

export async function runAssessmentQueueRecovery(){
  if(!assessmentEnabled())return {status:"disabled"};
  const results={};
  for(const status of ["awaiting_evidence","awaiting_approval"]){
    try{
      results[status]=await runDueJob("stage41_assessment_recovery_"+status,300000,async checkpoint=>{
        let q=firestore.collection(COLLECTIONS.queue).where("status","==",status)
          .orderBy(admin.firestore.FieldPath.documentId()).limit(5);
        if(/^[a-f0-9]{64}$/.test(checkpoint?.after||""))q=q.startAfter(checkpoint.after);
        const page=await q.get(),counts={};
        for(const doc of page.docs){
          if(!assessmentEnabled())return {counts,checkpoint};
          let outcome;
          try{outcome=await recoverStaleTask(doc.id);}catch{outcome="held_or_changed";}
          counts[outcome]=(counts[outcome]||0)+1;
        }
        console.log("[Stage41AssessmentRecovery]",JSON.stringify({status,inspected:page.size,counts}));
        return {counts,checkpoint:page.size===5?{after:page.docs.at(-1).id}:null};
      },300000,300000);
    }catch{results[status]={status:"unavailable"};}
  }
  return results;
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
    .run(async()=>{
      try{await runAssessmentQueueRecovery();}catch{console.warn("[Stage41AssessmentRecovery] Held or unavailable");}
      return runReviewedAssessment();
    })
    .catch(()=>{
      console.warn(
        "[KnowledgeAssessment] Held or unavailable"
      );
    });

  tick();
  setInterval(tick,300000).unref();
}

export async function getPendingLearningTasks(
  limit = 5, after=null
) {

  const safeLimit = Math.max(
    1,
    Math.min(
      20,
      Math.floor(Number(limit) || 5)
    )
  );

  let query=firestore.collection(COLLECTIONS.queue)
    .where("status","==","pending")
    .orderBy(admin.firestore.FieldPath.documentId()).limit(safeLimit);
  if(typeof after==="string"&&after.length>0&&after.length<=1500&&!after.includes("/"))query=query.startAfter(after);
  const snapshot=await query.get();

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
  limit = 5, after=null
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
  const outcomes={};

  try {

    const tasks =
      await getPendingLearningTasks(limit,after);

    for (const task of tasks) {

      try {

        const outcome=await processLearningTask(task);
        const key=outcome?.status||outcome?.verificationStatus||"unknown";
        outcomes[key]=(outcomes[key]||0)+1;
        if(!["missing","skipped"].includes(key))processed++;
        else failed++;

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

      status: failed?"partial":"finished",

      processed,
      failed,
      outcomes,
      checkpoint:tasks.length===Math.min(20,Math.max(1,Math.floor(Number(limit)||5)))
        ?{after:tasks.at(-1).taskId}:null
    };

  } finally {

    processing = false;
  }
}
