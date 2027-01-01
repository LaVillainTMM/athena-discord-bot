// Read-only by default. --run-local-maintenance only runs bounded existing
// jobs with their normal gates and leases. No external provider acquisition.
import {admin,firestore} from "../firebase.js";
import {APPROVALS,REGISTRY,lookupApprovedMetadata} from "../knowledge/autonomousMetadataApproval.js";
import {runFreshRegistryIndex,runLegacyReferenceLinking} from "../knowledge/legacyReconciliationWorker.js";
import {runAssessmentQueueRecovery,runReviewedAssessment} from "../knowledge/knowledgeLearningQueue.js";
import {repairAuthorizedIndex,runReviewedPromotion} from "../knowledge/knowledgeCompletionWorker.js";
import {verifyDistributionInTransaction} from "../knowledge/knowledgeDistributionGateRepository.js";
import {searchKnowledge} from "../knowledge/knowledgeSearch.js";

const col=name=>firestore.collection(name);
const count=async q=>(await q.count().get()).data().count;
const flags=["ATHENA_INVENTORY_WORKER","ATHENA_INVENTORY_CONTINUOUS","ATHENA_LEGACY_MIGRATION",
  "ATHENA_LEGACY_REVIEW","ATHENA_INDEX_WORKER","ATHENA_KNOWLEDGE_COMPLETION","ATHENA_AUTO_PUBLIC_METADATA_APPROVAL",
  "ATHENA_SOURCE_DISCOVERY","ATHENA_KNOWLEDGE_ACQUISITION","ATHENA_KNOWLEDGE_APPROVAL","ATHENA_EVIDENCE_INSPECTION",
  "ATHENA_CLAIM_EXTRACTION","ATHENA_CLAIM_REGISTRATION","ATHENA_KNOWLEDGE_ASSESSMENT","ATHENA_KNOWLEDGE_PROMOTION",
  "ATHENA_AUTO_REVIEWED_PROMOTION","ATHENA_KNOWLEDGE_SHARING","ATHENA_KNOWLEDGE_SYNC"];
const jobs=["stage41_fresh_registry_index","stage41_legacy_link_triaged","stage41_legacy_link_evidence_preparation_required",
  "stage41_assessment_recovery_awaiting_evidence","stage41_assessment_recovery_awaiting_approval",
  "knowledge_completion_v1","machine_legacy_metadata_acquisition_v1","machine_metadata_approval_v1",
  "reviewed_knowledge_assessment","machine_reviewed_promotion_v1","knowledge_completion_index_v1"];
try{
  const opts=admin.app().options;
  if((opts.projectId||opts.credential?.projectId)!=="athenaai-memory")throw Error("Unexpected project");
  if(process.argv.includes("--run-local-maintenance")){
    for(const job of [runFreshRegistryIndex,runLegacyReferenceLinking,runAssessmentQueueRecovery,
      runReviewedAssessment,runReviewedPromotion,repairAuthorizedIndex]){
      try{
        const result=await job();
        // Only report the job status, not raw checkpoints/IDs.
        console.log(JSON.stringify({maintenance:job.name,status:result?.status||"bounded_pass_finished"}));
      }catch{console.log(JSON.stringify({maintenance:job.name,status:"held_or_unavailable"}));}
    }
  }
  const states={},jobStates={};
  for(const id of ["knowledge_inventory","legacy_review_v1","universal_index"]){
    const d=(await col("athena_worker_status").doc(id).get()).data()||{};
    states[id]={status:d.status||"missing",totalInspected:d.totalInspected??0,
      inspected:d.inspected??0,counts:d.counts??{},migrationCounts:d.migrationCounts??{},
      skipReasons:d.skipReasons??{},indexed:d.indexed??0,priorityIndexed:d.priorityIndexed??0,
      leaseVersion:d.leaseVersion??null,nextRunAt:d.nextRunAt??null,
      requiresOperatorRecovery:["running","held_after_failure"].includes(d.status)&&d.leaseVersion!==1};
  }
  for(const id of jobs){
    const d=(await col("athena_research_jobs").doc(id).get()).data()||{};
    jobStates[id]={lastSuccessAt:d.lastSuccessAt??null,lastAttemptAt:d.lastAttemptAt??null,
      leaseUntil:d.leaseUntil??null,lastOutcome:d.lastOutcome??null};
  }
  const counts={};
  for(const [label,name,field,value] of [
    ["inventory","athena_knowledge"],["migrationRecords","athena_legacy_migration"],
    ["pendingLegacy","athena_legacy_migration","status","pending_review"],
    ["triagedLegacy","athena_legacy_migration","status","triaged"],
    ["prepared","athena_legacy_migration","preparationStatus","proposal_prepared"],
    ["linkedPublicReferences","athena_legacy_migration","referenceStatus","public_metadata_linked"],
    ["proposalsPending","athena_research_proposals","status","pending_operator_review"],
    ["proposalsApproved","athena_research_proposals","status","approved_for_acquisition"],
    ["discoveredSources","athena_research_sources"],["evidence","athena_evidence"],
    ["pendingAssessment","athena_learning_queue","status","pending"],
    ["awaitingEvidence","athena_learning_queue","status","awaiting_evidence"],
    ["awaitingApproval","athena_claims","verificationStatus","awaiting_approval"],
    ["verifiedClaims","athena_claims","verificationStatus","verified"],
    ["generalSharedFlags","athena_knowledge","sharedRetrievalAllowed",true],
    ["generalIndex","athena_knowledge_index"],["publicRegistry",REGISTRY],["publicMetadataReceipts",APPROVALS]
  ])counts[label]=await count(field?col(name).where(field,"==",value):col(name));
  const recent=await col(APPROVALS).where("expiresAt",">",Date.now()).limit(5).get();
  let validated=0;
  for(const doc of recent.docs){
    const doi=doc.data().doi;
    if(typeof doi==="string"&&(await lookupApprovedMetadata(firestore,doi)).length)validated++;
  }
  const general=await col("athena_knowledge").where("sharedRetrievalAllowed","==",true).limit(5).get();
  let authorized=0,retrieved=0;
  for(const doc of general.docs){
    const result=await firestore.runTransaction(tx=>verifyDistributionInTransaction(tx,doc.id),{maxAttempts:1});
    if(result.authorized!==true)continue;
    authorized++;
    const topic=result.record?.title;
    if(typeof topic==="string"&&topic.length&&
      (await searchKnowledge(topic)).records.some(r=>r.knowledgeId===doc.id))retrieved++;
  }
  console.log(JSON.stringify({stage:"2AH41",counts,states,jobs:jobStates,
    flags:Object.fromEntries(flags.map(k=>[k,process.env[k]==="true"])),
    publicRegistryRetrieval:{sampled:recent.size,revalidated:validated},
    generalRetrieval:{sampled:general.size,authorized,retrieved},
    notice:"Counts are not a transactional snapshot. A zero sample is not a successful retrieval test. Public metadata links do not authorize article claims or original legacy records."},null,2));
}catch{
  console.error("Stage 2AH41 live diagnostics unavailable; check runtime, Firebase and indexes.");
  process.exitCode=1;
}finally{await admin.app().delete();}
