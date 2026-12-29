import test from "node:test";
import assert from "node:assert/strict";
import {preparation} from "./knowledgeCompletion.js";

const stamp={isEqual:x=>x===stamp};

const m={
  status:"triaged",
  legacyId:"auto_"+"a".repeat(64),
  sourceUpdatedAt:stamp,
  migrationId:"id"
};

const record={
  platform:"athena_autonomous",
  user_id:null,
  knowledgeScope:"unclassified",
  verified:false,
  sharedRetrievalAllowed:false,
  verificationStatus:"pending",
  title:"Public research example",
  source:"https://spacenews.com/example/"
};

const doc=r=>({
  exists:true,
  updateTime:stamp,
  data:()=>r
});

test("public provenance creates pending proposal only",()=>{
  const p=preparation(m,doc(record)).proposal;

  assert.equal(p.status,"pending_operator_review");
  assert.equal(p.verified,false);
  assert.equal(p.automaticExecution,false);
});

test("private, user associated, unapproved and stale excluded",()=>{
  for(const r of [
    {...record,user_id:"owner"},
    {...record,knowledgeScope:"private"},
    {...record,platform:"unknown"}
  ]){
    assert.equal(preparation(m,doc(r)).proposal,undefined);
  }

  assert.equal(
    preparation({...m,sourceUpdatedAt:{}},doc(record)).proposal,
    undefined
  );
});

test("approved general legacy requires matching audit",()=>{
  const row={
    ...m,
    status:"evidence_preparation_required",
    legacyId:"old",
    classificationDecision:"general",
    privacyReview:"approved",
    classificationReview:"approved",
    classifiedBy:"reviewer"
  };

  const audit={
    action:"classify_legacy_knowledge",
    migrationId:"id",
    reviewerUID:"reviewer",
    decision:"general",
    privacyReview:"approved",
    sourceUpdatedAt:stamp
  };

  assert.equal(
    preparation(row,doc({...record,platform:"old"}),audit).outcome,
    "proposal_prepared"
  );

  assert.equal(
    preparation(
      row,
      doc({...record,platform:"old"}),
      {...audit,reviewerUID:"other"}
    ).proposal,
    undefined
  );
});
