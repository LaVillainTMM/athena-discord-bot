import { buildResearchProposal } from "./researchIntakePolicy.js";
import { classifyLegacyReview, inspectLegacyPrivacy } from "./legacyReviewPolicy.js";
import { publicGapSeed, gapPrivacyExclusion } from "./sourceDiscoveryPolicy.js";

export function preparation(m, source, audit) {
  if (!m || !source?.exists || !m.sourceUpdatedAt ||
      !source.updateTime?.isEqual(m.sourceUpdatedAt)) {
    return {outcome:"source_changed_or_missing"};
  }

  const record=source.data();

  if (gapPrivacyExclusion(record) || ["explicitly_restricted","user_associated"].includes(inspectLegacyPrivacy(record))) {
    return {outcome:"private_or_restricted"};
  }

  const publicSeed=publicGapSeed(record,m.legacyId);

  if (!["pending_review","triaged","evidence_preparation_required"].includes(m.status)) {
    return {outcome:"not_eligible"};
  }

  if (m.preparationStatus==="proposal_prepared") {
    return {outcome:"already_prepared"};
  }

  const approved=m.status==="evidence_preparation_required" &&
    m.classificationDecision==="general" &&
    m.privacyReview==="approved" &&
    m.classificationReview==="approved" &&
    audit?.action==="classify_legacy_knowledge" &&
    audit.migrationId===m.migrationId &&
    audit.reviewerUID===m.classifiedBy &&
    audit.decision==="general" &&
    audit.privacyReview==="approved" &&
    audit.sourceUpdatedAt?.isEqual(m.sourceUpdatedAt);

  if (!publicSeed && !approved) {
    return {outcome:"review_required"};
  }

  const topic=publicSeed?.data.topic || record.title;

  try {
    return {
      outcome:"proposal_prepared",
      proposal:buildResearchProposal({
        topic,
        origin:"legacy_subject",
        subjectType:"entity"
      })
    };
  } catch {
    return {outcome:"invalid_topic"};
  }
}

export function createCompletion({db,stamp,documentId,runJob}) {
  const migrations=db.collection("athena_legacy_migration");
  const proposals=db.collection("athena_research_proposals");
  const knowledge=db.collection("athena_knowledge");

  const valid=id=>typeof id==="string" && /^[a-f0-9]{64}$/.test(id);
  const idOk=id=>typeof id==="string" && id.length>0 &&
    id.length<=1500 && !id.includes("/");

  async function prepare(ref) {
    return db.runTransaction(async tx=>{
      const m=(await tx.get(ref)).data();

      if (!m || m.migrationId!==ref.id ||
          m.sourceCollection!=="athena_knowledge" ||
          !idOk(m.legacyId) ||
          !["pending_review","triaged","evidence_preparation_required"].includes(m.status)) {
        return "not_eligible";
      }

      const source=await tx.get(knowledge.doc(m.legacyId));

      const unchanged=source.exists &&
        m.sourceUpdatedAt &&
        source.updateTime.isEqual(m.sourceUpdatedAt);

      const audit=idOk(m.classificationAuditId)
        ? (await tx.get(
            db.collection("athena_legacy_review_audit")
              .doc(m.classificationAuditId)
          )).data()
        : null;

      const result=preparation(m,source,audit);

      if (result.outcome==="already_prepared") {
        return result.outcome;
      }

      const patch={
        preparationStatus:result.outcome,
        preparationCheckedAt:stamp()
      };

      if (m.status==="pending_review") {
        Object.assign(patch,{
          status:"triaged",
          reviewRoute:classifyLegacyReview(
            source.exists?source.data():null,
            unchanged
          ),
          privacyReason:source.exists
            ? inspectLegacyPrivacy(source.data())
            : "source_missing",
          triagedAt:stamp()
        });
      }

      if (result.proposal) {
        const p=result.proposal;
        const pr=proposals.doc(p.proposalId);
        const existing=(await tx.get(pr)).data();

        if (existing && (
            existing.topic!==p.topic ||
            existing.proposalId!==p.proposalId ||
            existing.origin!==p.origin ||
            existing.subjectType!==p.subjectType
        )) {
          return "proposal_identity_conflict";
        }

        if (!existing) {
          tx.create(pr,{
            ...p,
            createdAt:stamp(),
            updatedAt:stamp()
          });
        }

        patch.proposalId=p.proposalId;
      }

      if (m.status!=="pending_review" &&
          m.preparationStatus===patch.preparationStatus &&
          !result.proposal) {
        return result.outcome;
      }

      tx.update(ref,patch);

      return result.outcome;
    },{maxAttempts:1});
  }

  async function cycle() {
    return runJob(
      "knowledge_completion_v1",
      300000,
      async checkpoint=>{
        const size=Math.min(100,Math.max(10,Number.parseInt(process.env.ATHENA_KNOWLEDGE_COMPLETION_BATCH||"50",10)||50));
        const counts={},seen=new Set();
        async function scan(q,after,limit){
          q=q.orderBy(documentId()).limit(limit);
          if(valid(after))q=q.startAfter(after);
          const page=await q.get();
          for(const doc of page.docs){
            if(seen.has(doc.id))continue;
            seen.add(doc.id);
            const result=await prepare(doc.ref);
            counts[result]=(counts[result]||0)+1;
          }
          return page.size===limit?page.docs.at(-1).id:null;
        }
        const priorityAfter=await scan(migrations.where("status","==","evidence_preparation_required"),checkpoint?.priorityAfter,10);
        // Newly pending records and already-triaged records have independent
        // cursors; completed/restricted records cannot consume every slot.
        const pendingAfter=await scan(migrations.where("status","==","pending_review"),checkpoint?.pendingAfter,size);
        const triagedAfter=await scan(migrations.where("status","==","triaged"),checkpoint?.triagedAfter,20);
        console.log("[KnowledgeCompletion]",JSON.stringify(counts));
        return {counts,checkpoint:pendingAfter||triagedAfter||priorityAfter
          ?{pendingAfter,triagedAfter,priorityAfter}:null};
      },
      300000,
      300000
    );
  }

  async function queue(after,uid) {
    let q=migrations.orderBy(documentId()).limit(25);

    if (after) q=q.startAfter(after);

    const page=await q.get();
    const records=[];

    for(const doc of page.docs) {
      const m=doc.data();

      if (m.migrationId!==doc.id ||
          m.sourceCollection!=="athena_knowledge" ||
          !idOk(m.legacyId)) {
        continue;
      }

      const row={
        migrationId:doc.id,
        status:m.status,
        preparationStatus:m.preparationStatus||"not_checked"
      };

      if (valid(m.proposalId) &&
          m.preparationStatus==="proposal_prepared") {

        const source=await knowledge.doc(m.legacyId).get();

        const audit=idOk(m.classificationAuditId)
          ? (await db.collection("athena_legacy_review_audit")
              .doc(m.classificationAuditId).get()).data()
          : null;

        const fresh=preparation({
          ...m,
          preparationStatus:null
        },source,audit);

        if (fresh.proposal?.proposalId===m.proposalId) {
          const p=(await proposals.doc(m.proposalId).get()).data();

          if (p?.topic===fresh.proposal.topic &&
              p.proposalId===m.proposalId &&
              (p.status==="pending_operator_review" ||
               p.approvedBy===uid)) {

            Object.assign(row,{
              proposalId:m.proposalId,
              topic:p.topic,
              proposalStatus:p.status,
              taskId:valid(p.taskId)&&p.approvedBy===uid
                ? p.taskId
                : null
            });
          }
        }
      }

      records.push(row);
    }

    return {
      records,
      nextCursor:page.size===25?page.docs.at(-1).id:null
    };
  }

  return {cycle,queue,prepareOne:async id=>{
    if(!valid(id))throw Error("Invalid migration ID");
    return prepare(migrations.doc(id));
  }};
}
