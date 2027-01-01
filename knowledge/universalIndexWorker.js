import {boundedBatch} from "./workerProgressPolicy.js";
import {sweepLease,RETRY_MS,SWEEP_PAUSE_MS} from "./managedSweepLease.js";
import { randomUUID } from "node:crypto";
import { workerLifecycle } from "./workerLifecycle.js";
import { admin, firestore } from "../firebase.js";
import { COLLECTIONS } from "./knowledgeRepository.js";
import { indexKnowledgeRecord } from "./universalIndexRepository.js";
import {registerLegacyRecord} from "./legacyMigrationRepository.js";
import {isLegacyId} from "./legacyReconciliationPolicy.js";
import { initializeCategoryDirectory } from "./universalCategoryRepository.js";
import { WORKER_LIMITS } from "./workerExecutionPolicy.js";

const BATCH_SIZE = boundedBatch(process.env.ATHENA_UNIVERSAL_INDEX_BATCH_SIZE,WORKER_LIMITS.INDEX_BATCH_SIZE,25);

const stateRef = firestore
  .collection("athena_worker_status")
  .doc("universal_index");

const timestamp = () =>
  admin.firestore.FieldValue.serverTimestamp();

let running = false;
let nextTimer = null;

const lease=sweepLease(firestore,stateRef,timestamp);
const finish=(id,fields)=>lease.finish(id,fields);

async function runBatch() {
  if (process.env.ATHENA_INDEX_WORKER !== "true") {
    console.log("[UniversalIndexWorker] Disabled.");
    return false;
  }

  if (running) return false;

  running = true;

  const executionId = randomUUID();

  let claimed = false;
  let knowledgeId = null;

  try {
    const state=await lease.claim(executionId);

    if (!state) {
      console.log(
        "[UniversalIndexWorker] Batch blocked or scan completed."
      );

      return false;
    }

    claimed = true;

    let categories = state.categories;

    if (state.directoryInitialized !== true) {
      const directory =
        await initializeCategoryDirectory();

      categories = directory.categories;
    }

    // Independently sweep explicitly shared candidates first. The audit gate
    // still decides each record. New promotions need not wait for the full
    // 83k-document legacy scan.
    let priority=firestore.collection(COLLECTIONS.knowledge)
      .where("sharedRetrievalAllowed","==",true)
      .orderBy(admin.firestore.FieldPath.documentId()).limit(5);
    if(typeof state.priorityCursor==="string"&&state.priorityCursor.length<=1500&&!state.priorityCursor.includes("/"))
      priority=priority.startAfter(state.priorityCursor);
    const priorityPage=await priority.get();
    const priorityIds=new Set();let priorityIndexed=0;
    for(const doc of priorityPage.docs){
      await lease.renew(executionId);
      knowledgeId=doc.id;
      const result=await indexKnowledgeRecord(doc.id,tx=>lease.fence(tx,executionId));
      if(result.status==="indexed")priorityIndexed++;
      else if(!["unsupported_id","missing","not_authorized","audit_not_authorized"].includes(result.status))
        throw Error("Unexpected priority index result");
      if(!isLegacyId(doc.id))priorityIds.add(doc.id);
    }
    const priorityCursor=priorityPage.size===5?priorityPage.docs.at(-1).id:null;

    let query = firestore
      .collection(COLLECTIONS.knowledge)
      .orderBy(admin.firestore.FieldPath.documentId())
      .limit(BATCH_SIZE);

    if (state.cursor && state.endOfCollection!==true) {
      query = query.startAfter(state.cursor);
    }

    const broadDue=!(state.endOfCollection===true&&state.nextBroadSweepAt>Date.now());
    const snapshot=broadDue?await query.get():{docs:[],size:0};

    let indexed = 0;
    let skipped = 0;
    const skipReasons={};

    let cursor = broadDue&&state.endOfCollection===true?null:state.cursor||null;

    for (const doc of snapshot.docs) {
      if(priorityIds.has(doc.id)){cursor=doc.id;continue;}
      await lease.renew(executionId);
      knowledgeId = doc.id;

      if(isLegacyId(knowledgeId)&&process.env.ATHENA_LEGACY_MIGRATION==="true"){
        const route=await registerLegacyRecord(knowledgeId,tx=>lease.fence(tx,executionId));
        const reason="legacy_"+route;
        skipped++;skipReasons[reason]=(skipReasons[reason]||0)+1;
        cursor=knowledgeId;
        continue;
      }
      const result =
        await indexKnowledgeRecord(knowledgeId,tx=>lease.fence(tx,executionId));

      if (result.status === "indexed") {
        indexed++;
      } else if ([
        "unsupported_id",
        "missing",
        "not_authorized",
        "audit_not_authorized"
      ].includes(result.status)) {
        skipped++;skipReasons[result.status]=(skipReasons[result.status]||0)+1;
      } else {
        throw Object.assign(
          new Error("Unexpected index result"),
          { code: "index_result_unconfirmed" }
        );
      }

      cursor = knowledgeId;
    }

    knowledgeId = null;

    const endOfCollection = !broadDue||snapshot.size < BATCH_SIZE;

    const previousTotal =
      state.totalInspected ?? state.inspected ?? 0;

    await finish(executionId, {
      status: "completed",
      cursor,
      priorityCursor,priorityInspected:priorityPage.size,priorityIndexed,
      inspected: snapshot.size,
      totalInspected: previousTotal + snapshot.size,
      indexed,
      skipped,skipReasons,
      endOfCollection,
      nextBroadSweepAt:endOfCollection?(broadDue?Date.now()+SWEEP_PAUSE_MS:state.nextBroadSweepAt):0,
      directoryInitialized: true,
      categories:
        Number.isSafeInteger(categories)
          ? categories
          : null,
      completedAt: timestamp(),
      lastFailure: null,
      nextRunAt:Date.now()+WORKER_LIMITS.INTERVAL_MS
    });

    console.log(
      "[UniversalIndexWorker] Batch completed:",
      JSON.stringify({
        inspected: snapshot.size,
        indexed,
        skipped,skipReasons,
        priorityInspected:priorityPage.size,priorityIndexed,
        endOfCollection
      })
    );

    return !endOfCollection;

  } catch (error) {
    console.error(
      "[UniversalIndexWorker] Failed:",
      error.code || "index_failed"
    );

    if (claimed) {
      try {
        await finish(executionId, {
          status: "held_after_failure",
          failedAt: timestamp(),
          nextRunAt:Date.now()+RETRY_MS,

          lastFailure: {
            executionId,

            code:
              typeof error.code === "string"
                ? error.code.slice(0, 100)
                : "index_failed",

            knowledgeId:
              typeof knowledgeId === "string" &&
              /^[a-f0-9]{64}$/.test(knowledgeId)
                ? knowledgeId
                : null,

            automaticRetry: true,

            recordedAt: timestamp()
          }
        });
      } catch {
        console.error(
          "[UniversalIndexWorker] Recovery required."
        );
      }
    }

    return false;

  } finally {
    running = false;
  }
}

export async function startUniversalIndexWorker() {
  if (nextTimer !== null || running) {
    return false;
  }

  try {
    return await workerLifecycle.run(runBatch,false);
  } finally {
    if(process.env.ATHENA_INDEX_WORKER==="true"&&nextTimer===null){
      nextTimer=setTimeout(()=>{
        nextTimer=null;
        void startUniversalIndexWorker().catch(()=>console.warn("[UniversalIndexWorker] Batch failed; retry scheduled."));
      },WORKER_LIMITS.INTERVAL_MS);
      nextTimer.unref();
    }
  }
}
