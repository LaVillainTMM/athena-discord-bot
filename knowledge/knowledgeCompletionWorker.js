import {admin,firestore} from "../firebase.js";
import {runDueJob} from "../lib/researchControl.js";
import {workerLifecycle} from "./workerLifecycle.js";
import {createCompletion} from "./knowledgeCompletion.js";
import {runAutonomousMetadata,acquireLegacyMetadata} from "./autonomousMetadataWorker.js";
import {recoverSearchIndex} from "./recoveryPolicy.js";
import {verifyDistributionInTransaction} from "./knowledgeDistributionGateRepository.js";

export const completion=createCompletion({
  db:firestore,
  runJob:runDueJob,
  stamp:()=>admin.firestore.FieldValue.serverTimestamp(),
  documentId:()=>admin.firestore.FieldPath.documentId()
});

export async function repairAuthorizedIndex() {
  return runDueJob(
    "knowledge_completion_index_v1",
    600000,
    async checkpoint=>{
      let q=firestore.collection("athena_knowledge")
        .where("sharedRetrievalAllowed","==",true)
        .orderBy(admin.firestore.FieldPath.documentId())
        .limit(5);

      if (typeof checkpoint?.after==="string" &&
          /^[A-Za-z0-9_-]{1,1500}$/.test(checkpoint.after)) {
        q=q.startAfter(checkpoint.after);
      }

      const page=await q.get();
      const counts={};

      for(const row of page.docs) {
        const outcome=await firestore.runTransaction(
          tx=>recoverSearchIndex(
            tx,row.ref,verifyDistributionInTransaction,true
          ),
          {maxAttempts:1}
        );

        counts[outcome]=(counts[outcome]||0)+1;
      }

      console.log(
        "[KnowledgeCompletionIndex]",
        JSON.stringify(counts)
      );

      return {
        counts,
        checkpoint:page.size===5
          ? {after:page.docs.at(-1).id}
          : null
      };
    },
    300000,
    600000
  );
}

export function startKnowledgeCompletion() {
  if (process.env.ATHENA_KNOWLEDGE_COMPLETION!=="true") {
    console.log("[KnowledgeCompletion] Disabled");
    return;
  }

  console.log(
    "[KnowledgeCompletion] Enabled; proposals require authenticated review"
  );

  const tick=()=>void workerLifecycle.run(async()=>{
    // Separate outcomes: a failed index or preparation job must not starve
    // independently leased registry acquisition and approval.
    for (const job of [completion.cycle,repairAuthorizedIndex,runAutonomousMetadata,acquireLegacyMetadata]) {
      try { await job(); } catch { console.warn("[KnowledgeCompletion] Job held:",job.name); }
    }
  }).catch(()=>console.warn(
    "[KnowledgeCompletion] Held or unavailable"
  ));

  tick();
  setInterval(tick,300000).unref();
}
