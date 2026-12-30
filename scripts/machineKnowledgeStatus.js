import {STATISTICS,nextStatBatch,readStatistic,statisticId} from "../knowledge/officialStatistics.js";
// Read-only live stage audit. Never prints credentials, user data or source excerpts.
import {admin,firestore} from "../firebase.js";
import {APPROVALS,MATCHES,REGISTRY,lookupApprovedMetadata,metadataApprovalEnabled} from "../knowledge/autonomousMetadataApproval.js";
const count=async q=>(await q.count().get()).data().count;
try{
  if((admin.app().options.projectId||admin.app().options.credential?.projectId)!=="athenaai-memory")
    throw Error("Unexpected project");
  const col=n=>firestore.collection(n);
  const statuses={};
  for(const [name,field,values] of [
    ["athena_legacy_migration","status",["pending_review","triaged","evidence_preparation_required","restricted"]],
    ["athena_research_proposals","status",["pending_operator_review","approved_for_acquisition"]],
    ["athena_acquisition_queue","status",["pending","discovery_running","awaiting_source_inspection","discovery_held","discovery_no_sources","discovery_unavailable"]],
    ["athena_source_snapshots","extractionStatus",["running","completed","no_accepted_claims","held_after_failure"]],
    ["athena_claim_candidates","privacyReviewStatus",["pending","approved","restricted"]],
    ["athena_learning_queue","status",["pending","awaiting_evidence","awaiting_approval","requires_manual_review"]],
    ["athena_claims","verificationStatus",["awaiting_approval","verified"]]
  ]){
    statuses[name]={total:await count(col(name)),selected:{}};
    for(const value of values)statuses[name].selected[value]=await count(col(name).where(field,"==",value));
  }
  const states={};
  for(const id of ["knowledge_inventory","legacy_review_v1","universal_index"]){
    const d=(await col("athena_worker_status").doc(id).get()).data()||{};
    states[id]={status:d.status||"missing",endOfCollection:d.endOfCollection??null,totalInspected:d.totalInspected??null,completedSweeps:d.completedSweeps??null,leaseVersion:d.leaseVersion??null,leaseUntil:d.leaseUntil??null,nextRunAt:d.nextRunAt??null,requiresLegacyRecovery:["running","held_after_failure"].includes(d.status)&&d.leaseVersion!==1};
  }
  const jobs={};
  for(const id of ["machine_metadata_approval_v1","machine_legacy_metadata_acquisition_v1","knowledge_completion_v1","knowledge_completion_index_v1","reviewed_knowledge_assessment","official_statistics_v1","machine_reviewed_promotion_v1"]){
    const d=(await col("athena_research_jobs").doc(id).get()).data()||{};
    jobs[id]={lastSuccessAt:d.lastSuccessAt||null,lastAttemptAt:d.lastAttemptAt||null,leaseUntil:d.leaseUntil||null};
  }
  const approvals=col(APPROVALS);
  const result={
    enabled:metadataApprovalEnabled(),
    inventory:await count(col("athena_knowledge")),
    officialStatisticsRecords:await count(col(STATISTICS)),
    machinePromotedGeneralClaims:await count(col("athena_claims").where("approvalActor","==","machine_reviewed_v1")),
    generalIndexEntries:await count(col("athena_knowledge_index")),
    officialRecallRecords:await count(col("athena_verified_official_recalls")),
    generalSharedFlags:await count(col("athena_knowledge").where("sharedRetrievalAllowed","==",true)),
    preparedMigrations:await count(col("athena_legacy_migration").where("preparationStatus","==","proposal_prepared")),
    discoveredSourceRecords:await count(col("athena_research_sources")),
    evidenceRecords:await count(col("athena_evidence")),
    registryRecords:await count(col(REGISTRY)),
    machineMetadataReceipts:await count(approvals),
    unexpiredMachineReceipts:await count(approvals.where("expiresAt",">",Date.now())),
    matchedMetadataReceipts:await count(col(MATCHES)),
    statuses,states,jobs,
    flags:Object.fromEntries(["ATHENA_LEGACY_REVIEW","ATHENA_INDEX_WORKER","ATHENA_SOURCE_DISCOVERY","ATHENA_KNOWLEDGE_ACQUISITION","ATHENA_KNOWLEDGE_ASSESSMENT","ATHENA_INVENTORY_WORKER","ATHENA_INVENTORY_CONTINUOUS","ATHENA_LEGACY_MIGRATION","ATHENA_AUTO_PUBLIC_METADATA_APPROVAL","ATHENA_KNOWLEDGE_COMPLETION","ATHENA_AUTO_PUBLIC_STATISTICS","ATHENA_AUTO_REVIEWED_PROMOTION"].map(k=>[k,process.env[k]==="true"])),
    notice:"Receipt counts are not unique claims or proof of current retrieval. Only revalidated rows are usable; general verification remains separate."
  };
  // An actual proof of live registry retrieval, without printing the title or record.
  const sample=(await approvals.where("expiresAt",">",Date.now()).limit(5).get()).docs;
  let validated=0;
  for(const row of sample){
    const doi=row.data().doi;
    if(typeof doi==="string"&&(await lookupApprovedMetadata(firestore,doi)).length)validated++;
  }
  result.retrievalProbe={sampled:sample.length,revalidated:validated};
  let checked=0,valid=0;
  for(const req of nextStatBatch(0).rows){
    checked++;
    if(readStatistic((await col(STATISTICS).doc(statisticId(req)).get()).data(),req))valid++;
  }
  result.statisticsProbe={checked,revalidated:valid,notice:"Exact source fields only; not general claim distribution."};
  console.log(JSON.stringify(result,null,2));
}catch{
  console.error("Machine knowledge status unavailable. Run inside the Athena Railway service; check Firebase and indexes.");
  process.exitCode=1;
}finally{await admin.app().delete();}
