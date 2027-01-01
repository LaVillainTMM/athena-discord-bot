import {statisticsCheckpoint} from "./workerProgressPolicy.js";
import {machinePromotionEnabled} from "./reviewedPromotionPolicy.js";
import {promotePreviouslyReviewed} from "./knowledgeRevision.js";
import {COUNTRIES,INDICATORS,STATISTICS,acquireStatistic,nextStatBatch,readStatistic,statisticId} from "./officialStatistics.js";
import {fetchResearchJSON} from "./sourceDiscovery.js";
import {admin,firestore} from "../firebase.js";
import {runDueJob} from "../lib/researchControl.js";
import {workerLifecycle} from "./workerLifecycle.js";
import {createCompletion} from "./knowledgeCompletion.js";
import {runAutonomousMetadata,acquireLegacyMetadata} from "./autonomousMetadataWorker.js";
import {runFreshRegistryIndex,runLegacyReferenceLinking} from "./legacyReconciliationWorker.js";
import {indexKnowledgeRecord} from "./universalIndexRepository.js";
import {recoverSearchIndex} from "./recoveryPolicy.js";
import {verifyDistributionInTransaction} from "./knowledgeDistributionGateRepository.js";

export const completion=createCompletion({
  db:firestore,
  runJob:runDueJob,
  stamp:()=>admin.firestore.FieldValue.serverTimestamp(),
  documentId:()=>admin.firestore.FieldPath.documentId()
});

export async function repairAuthorizedIndex() {
  if(process.env.ATHENA_KNOWLEDGE_COMPLETION!=="true")return {status:"disabled"};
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
        let outcome;
        try{outcome=await firestore.runTransaction(
          tx=>recoverSearchIndex(tx,row.ref,verifyDistributionInTransaction,true),
          {maxAttempts:1}
        );}catch{outcome="held_or_changed";}

        counts[outcome]=(counts[outcome]||0)+1;
        if(["repaired","already_indexed"].includes(outcome)&&process.env.ATHENA_INDEX_WORKER==="true"){
          let indexed;
          try{indexed=(await indexKnowledgeRecord(row.id)).status;}catch{indexed="held_or_changed";}
          const key="universal_"+indexed;
          counts[key]=(counts[key]||0)+1;
        }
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

export async function runReviewedPromotion(){
  if(!machinePromotionEnabled())return {status:"disabled"};
  return runDueJob("machine_reviewed_promotion_v1",300000,async checkpoint=>{
    let q=firestore.collection("athena_claims").where("verificationStatus","==","awaiting_approval")
      .orderBy(admin.firestore.FieldPath.documentId()).limit(5);
    if(/^[a-f0-9]{64}$/.test(checkpoint?.after||""))q=q.startAfter(checkpoint.after);
    const page=await q.get(),counts={};
    for(const row of page.docs){
      let status;
      try{status=(await promotePreviouslyReviewed(row.id,row.data())).status;}
      catch{status="held_or_changed";}
      counts[status]=(counts[status]||0)+1;
    }
    console.log("[MachineReviewedPromotion]",JSON.stringify({...counts,eligibleQueueRows:page.size,progress:page.size?"reviewed_queue_examined":"no_eligible_queue_rows"}));
    return {counts,checkpoint:page.size===5?{after:page.docs.at(-1).id}:null};
  },120000,300000);
}

export async function runOfficialStatistics(){
  if(process.env.ATHENA_AUTO_PUBLIC_STATISTICS!=="true"||process.env.ATHENA_KNOWLEDGE_ACQUISITION!=="true")return {status:"disabled"};
  return runDueJob("official_statistics_v1",300000,async checkpoint=>{
    const batch=nextStatBatch(checkpoint?.offset),counts={};let advanced=0;
    const capacity=Object.keys(COUNTRIES).length*Object.keys(INDICATORS).length;
    const start=Number.isInteger(checkpoint?.offset)&&checkpoint.offset>=0&&checkpoint.offset<capacity?checkpoint.offset:0;
    const tally=k=>counts[k]=(counts[k]||0)+1;
    for(const req of batch.rows){
      try{
        const saved=readStatistic((await firestore.collection(STATISTICS).doc(statisticId(req)).get()).data(),req);
        if(saved){tally("current");advanced++;continue;}
        tally(await acquireStatistic(firestore,req,fetchResearchJSON)?"source_confirmed":"no_exact_value");advanced++;
      }catch(e){tally(e?.code==="PROVIDER_COOLDOWN"?"provider_cooldown":"unavailable");if(e?.code==="PROVIDER_COOLDOWN"||e?.status===429)break;advanced++;}
    }
    console.log("[OfficialStatistics]",JSON.stringify(counts));
    return {counts,checkpoint:{offset:statisticsCheckpoint(start,advanced,capacity)}};
  },120000,300000);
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
    for (const job of [runFreshRegistryIndex,runLegacyReferenceLinking,repairAuthorizedIndex,runReviewedPromotion,completion.cycle,runAutonomousMetadata,acquireLegacyMetadata,runOfficialStatistics]) {
      try { await job(); } catch { console.warn("[KnowledgeCompletion] Job held:",job.name); }
    }
  }).catch(()=>console.warn(
    "[KnowledgeCompletion] Held or unavailable"
  ));

  tick();
  setInterval(tick,300000).unref();
}
