import {admin,firestore} from "../firebase.js";

import {
  verifyDistributionInTransaction
} from "../knowledge/knowledgeDistributionGateRepository.js";

import {
  recoverSearchIndex
} from "../knowledge/recoveryPolicy.js";

import {
  classifyLegacyReview,
  inspectLegacyPrivacy
} from "../knowledge/legacyReviewPolicy.js";

const mode=process.argv[2]||"status";
const apply=process.argv.includes("--confirm");

const cursor=process.argv.slice(3)
  .find(v=>v!=="--confirm");

const knowledge=firestore.collection("athena_knowledge");
const migrations=firestore.collection("athena_legacy_migration");
const proposals=firestore.collection("athena_research_proposals");
const claims=firestore.collection("athena_claims");

const regional=firestore
  .collection("athena_research_jobs")
  .doc("regional_deep");

const count=async q=>(await q.count().get()).data().count;

const byStatus=async(col,states)=>
  Object.fromEntries(await Promise.all(
    states.map(async s=>[
      s,await count(col.where("status","==",s))
    ])
  ));

const tally=(counts,key)=>{
  counts[key]=(counts[key]||0)+1;
};

async function main(){

  const opts=admin.app().options;

  if (
    (opts.projectId||opts.credential?.projectId)
      !=="athenaai-memory"
  )throw Error("Unexpected project");

  if(mode==="search"){

    const query=process.argv.slice(3).join(" ").trim();

    if(!query||query.length>2000)
      throw Error("Search query required");

    const {
      retrieveCognitiveKnowledge
    }=await import("../knowledge/knowledgeBridge.js");

    const r=await retrieveCognitiveKnowledge(
      query,{mode:"full"}
    );

    console.log(JSON.stringify({
      status:r.status,
      recordCount:r.recordCount??0
    }));

    return;
  }

  if(mode==="prepare"&&apply){
    const {completion,repairAuthorizedIndex}=await import(
      "../knowledge/knowledgeCompletionWorker.js"
    );

    if(process.env.ATHENA_KNOWLEDGE_COMPLETION!=="true"){
      throw Error("Completion disabled");
    }

    console.log(JSON.stringify({
      preparation:await completion.cycle(),
      index:await repairAuthorizedIndex()
    },null,2));

    return;
  }

  if(mode==="assess"&&apply){

    const {
      runReviewedAssessment
    }=await import("../knowledge/knowledgeLearningQueue.js");

    console.log(JSON.stringify(
      await runReviewedAssessment(),null,2
    ));

    return;
  }

  if (
    !["status","repair","triage","resume-regional"].includes(mode) ||
    (mode!=="status"&&!apply) ||
    (cursor&&(cursor.includes("/")||cursor.length>1500))
  )throw Error("Invalid action, cursor or confirmation");

  if (mode==="resume-regional"){

    const outcome=await firestore.runTransaction(async tx=>{

      const row=(await tx.get(regional)).data();

      if (row?.leaseUntil>Date.now())
        return "busy";

      if (row?.checkpoint?.blockedReason!=="payment_required")
        return "not_payment_held";

      tx.update(regional,{
        checkpoint:{
          ...row.checkpoint,
          blockedUntil:0,
          blockedReason:null
        },
        lastAttemptAt:0
      });

      return "released_after_operator_confirmation";
    });

    console.log(JSON.stringify({outcome}));
    return;
  }

  if(mode==="triage"){

    const page=await migrations
      .where("status","==","pending_review")
      .limit(25).get();

    const counts={};

    for(const row of page.docs){

      const route=await firestore.runTransaction(async tx=>{

        const data=(await tx.get(row.ref)).data();

        if(data?.status!=="pending_review")
          return "skipped";

        if(
          typeof data.legacyId!=="string" ||
          !data.legacyId ||
          data.legacyId.includes("/")
        )return "invalid_source_identity";

        const source=await tx.get(
          knowledge.doc(data.legacyId)
        );

        const unchanged=
          source.exists &&
          data.sourceUpdatedAt &&
          source.updateTime.isEqual(data.sourceUpdatedAt);

        const record=source.exists?source.data():null;

        const route=classifyLegacyReview(
          record,Boolean(unchanged)
        );

        tx.update(row.ref,{
          status:"triaged",
          reviewRoute:route,
          privacyReason:record
            ? inspectLegacyPrivacy(record)
            : "source_missing",
          triagedAt:admin.firestore.FieldValue.serverTimestamp()
        });

        return route;

      },{maxAttempts:1});

      tally(counts,route);
    }

    console.log(JSON.stringify({
      inspected:page.size,
      counts,
      remaining:await count(
        migrations.where("status","==","pending_review")
      )
    },null,2));

    return;
  }

  const shared=knowledge.where(
    "sharedRetrievalAllowed","==",true
  );

  let query=shared.orderBy(
    admin.firestore.FieldPath.documentId()
  ).limit(25);

  if(cursor)query=query.startAfter(cursor);

  const page=await query.get(),counts={};

  for(const row of page.docs){

    try {
      tally(counts,await firestore.runTransaction(tx=>
        recoverSearchIndex(
          tx,row.ref,
          verifyDistributionInTransaction,
          mode==="repair"
        ),
        {maxAttempts:1}
      ));
    } catch {
      tally(counts,"verification_unavailable");
    }
  }

  const provider=(
    await firestore
      .collection("athena_research_provider_state")
      .doc("google_news_rss").get()
  ).data()||{};

  const job=(await regional.get()).data()||{};

  console.log(JSON.stringify({

    project:"athenaai-memory",
    mode,
    totalKnowledge:await count(knowledge),
    sharedFlagCount:await count(shared),

    checked:page.size,
    indexResults:counts,

    nextCursor:page.size===25
      ? page.docs.at(-1).id:null,

    migration:await byStatus(migrations,[
      "pending_review",
      "triaged",
      "evidence_preparation_required",
      "restricted"
    ]),

    preparedMigrations:await count(
      migrations.where("preparationStatus","==","proposal_prepared")
    ),
    proposalsTotal:await count(proposals),

    proposals:await byStatus(proposals,[
      "pending_operator_review",
      "approved_for_acquisition"
    ]),

    pendingAssessment:await count(
      firestore.collection("athena_learning_queue")
        .where("status","==","pending")
    ),

    awaitingPromotion:await count(
      claims.where("verificationStatus","==","awaiting_approval")
    ),

    readyClaimIds:(
      await claims
        .where("verificationStatus","==","awaiting_approval")
        .limit(25).get()
    ).docs.map(d=>d.id),

    verifiedClaims:await count(
      claims.where("verificationStatus","==","verified")
    ),

    googleNews:{
      blockedUntil:provider.blockedUntil||0,
      strikes:provider.rateLimitStrikes||0
    },

    regional:{
      blockedUntil:job.checkpoint?.blockedUntil||0,
      reason:job.checkpoint?.blockedReason||null,
      completedRegions:job.checkpoint?.regions?.length||0
    },

    readiness:{
      reviewerAllowlistConfigured:Boolean(process.env.ATHENA_KNOWLEDGE_ADMIN_UIDS?.trim()),
      researchModelConfigured:Boolean(process.env.ATHENA_RESEARCH_MODEL?.trim()),
      geminiKeyConfigured:Boolean(process.env.GOOGLE_GENAI_API_KEY),
      localSttConfigured:Boolean(process.env.ATHENA_STT_PYTHON&&process.env.ATHENA_STT_MODEL_DIR)
    },
    flags:Object.fromEntries([
      "ATHENA_UNIFIED_KNOWLEDGE",
      "ATHENA_LEGACY_REVIEW",
      "ATHENA_KNOWLEDGE_APPROVAL",
      "ATHENA_KNOWLEDGE_SHARING",
      "ATHENA_KNOWLEDGE_ACQUISITION",
      "ATHENA_EVIDENCE_INSPECTION",
      "ATHENA_CLAIM_EXTRACTION",
      "ATHENA_CLAIM_REGISTRATION",
      "ATHENA_KNOWLEDGE_SYNC",
      "ATHENA_KNOWLEDGE_PROMOTION",
      "ATHENA_LEGACY_ADMIN_API",
      "ATHENA_LEGACY_CLASSIFICATION",
      "ATHENA_KNOWLEDGE_ASSESSMENT",
      "ATHENA_KNOWLEDGE_COMPLETION",
      "ATHENA_SOURCE_DISCOVERY"
    ].map(k=>[k,process.env[k]==="true"])),

    notice:"Shared flags are not proof of authorization; counts are not a transaction-wide snapshot."

  },null,2));

  if(counts.verification_unavailable)
    process.exitCode=1;
}

try{
  await main();
}catch{
  console.error(
    "Recovery diagnostic failed. Check existing project credentials and arguments."
  );
  process.exitCode=1;
}finally{
  await admin.app().delete();
}
