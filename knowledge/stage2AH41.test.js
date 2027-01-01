import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {legacyMigrationId,validMigration,legacyRegistrationDecision,legacyReferenceLink,staleAssessment} from "./legacyReconciliationPolicy.js";
import {classifyLegacyReview} from "./legacyReviewPolicy.js";
import {publicationFact} from "./publicPublicationPolicy.js";
import {approvalFor} from "./autonomousMetadataApproval.js";
import {createAssessmentRecovery} from "./assessmentRecovery.js";

const legacyId="auto_"+"a".repeat(64);
const id=legacyMigrationId(legacyId);
const old={isEqual:x=>x===old},fresh={isEqual:x=>x===fresh};
const m={legacyId,migrationId:id,sourceCollection:"athena_knowledge",sourceUpdatedAt:old,status:"triaged",
  privacyReview:"pending",identityReview:"pending",evidenceReview:"pending",classificationReview:"pending",
  distributionReview:"pending",canonicalKnowledgeId:null,verified:false,cacheEligible:false,sharedRetrievalAllowed:false};
const now=Date.now(),doi="10.1234/stage41";
const registryId=createHash("sha256").update(doi).digest("hex");
const registry=publicationFact(doi,{status:"ok","message-type":"work",message:{
  DOI:doi,title:["Example public publication"],publisher:"Example Press",issued:{"date-parts":[[2024]]}
}},now);
const receipt=approvalFor(registryId,registry,now);
const raw={platform:"athena_autonomous",user_id:null,knowledgeScope:"unclassified",verified:false,
  sharedRetrievalAllowed:false,verificationStatus:"pending",title:registry.facts.title,
  content:"Publication metadata (not verified claims): Example public publication\nPublisher: Example Press\nYear: 2024",
  source:"https://doi.org/"+doi};
const source=(record=raw,updateTime=old)=>({exists:true,updateTime,data:()=>record});

test("legacy identity deterministic, canonical excluded, conflict held",()=>{
  assert.equal(id,createHash("sha256").update(JSON.stringify(["athena_knowledge",legacyId])).digest("hex"));
  assert.equal(legacyMigrationId(id),null);
  assert.equal(legacyMigrationId("../bad"),null);
  assert(validMigration(id,m));
  assert(!validMigration(id,{...m,legacyId:"another"}));
  assert.equal(legacyRegistrationDecision(legacyId,source(),null),"registered");
  assert.equal(legacyRegistrationDecision(legacyId,source(),m),"already_registered");
  assert.equal(legacyRegistrationDecision(legacyId,source(),{...m,migrationId:"bad"}),"identity_conflict");
});
test("changed raw legacy can retry only untouched triage, not approved or prepared work",()=>{
  assert.equal(legacyRegistrationDecision(legacyId,source(raw,fresh),m),"source_revision_requeued");
  for(const extra of [{privacyReview:"approved"},{classificationAuditId:"someone"},
    {proposalId:"existing"},{status:"evidence_preparation_required"},{verified:true},{sourceUpdatedAt:null}])
    assert.equal(legacyRegistrationDecision(legacyId,source(raw,fresh),{...m,...extra}),"changed_requires_review");
  assert.equal(legacyRegistrationDecision(legacyId,source({...raw,user_id:"owner"}),null),"restricted");
  assert.equal(legacyRegistrationDecision(legacyId,source({...raw,knowledgeScope:"private"}),null),"restricted");
});
test("strict public lead route is not approval and private or malformed lead stays held",()=>{
  assert.equal(classifyLegacyReview(raw,true,legacyId),"public_source_lead_preparation");
  for(const r of [{...raw,user_id:"owner"},{...raw,source:"https://unknown.example/"},{...raw,platform:"other"}])
    assert.equal(classifyLegacyReview(r,true,legacyId),"privacy_review_required");
  assert.equal(classifyLegacyReview(raw,false,legacyId),"source_changed");
});
test("public metadata link exact current source only; not article or legacy authorization",()=>{
  const out=legacyReferenceLink(id,m,source(),registryId,registry,receipt,now);
  assert.equal(out.status,"public_metadata_linked");
  assert.equal(out.patch.referenceScope,"public_bibliographic_metadata_only");
  for(const key of ["verified","sharedRetrievalAllowed","cacheEligible","canonicalKnowledgeId","classificationDecision"])
    assert(!Object.hasOwn(out.patch,key));
  for(const bad of [source({...raw,user_id:"owner"}),source({...raw,content:raw.content+"\nextra"}),source(raw,fresh)])
    assert.notEqual(legacyReferenceLink(id,m,bad,registryId,registry,receipt,now).status,"public_metadata_linked");
  assert.notEqual(legacyReferenceLink(id,m,source(),registryId,registry,{...receipt,title:"fake"},now).status,"public_metadata_linked");
  assert.notEqual(legacyReferenceLink(id,m,source(),registryId,registry,receipt,now+86400001).status,"public_metadata_linked");
});
const claimText="A test claim";
const deriveId=v=>createHash("sha256").update(v).digest("hex");
const claimId=deriveId(claimText);
const claim={knowledgeId:claimId,claim:claimText,verified:false,knowledgeScope:"general",sharedRetrievalAllowed:false,
  cacheEligible:false,verificationStatus:"awaiting_approval",evidenceRevision:3};
const q={knowledgeId:claimId,task:"validate_claim",status:"awaiting_approval",assessedEvidenceRevision:2,attempts:1};
test("stale assessment requires real revision change, canonical identity, private distribution and no promoted row",()=>{
  assert(staleAssessment(claimId,q,claim,false,deriveId));
  assert(!staleAssessment(claimId,q,claim,true,deriveId));
  assert(!staleAssessment(claimId,{...q,assessedEvidenceRevision:3},claim,false,deriveId));
  assert(!staleAssessment(claimId,q,{...claim,verified:true},false,deriveId));
  assert(!staleAssessment(claimId,q,{...claim,claim:"different"},false,deriveId));
});
function recoverFixture(readEvidence,enabled=()=>true){
  const writes=[];
  const db={collection:name=>({doc:key=>({name,key}),where:()=>({limit:()=>({name:"athena_evidence"})})}),
    runTransaction:async f=>f({get:async ref=>{
      assert.equal(writes.length,0,"all reads before writes");
      if(ref.name==="athena_learning_queue")return {data:()=>q};
      if(ref.name==="athena_claims")return {data:()=>claim};
      if(ref.name==="athena_knowledge")return {exists:false};
      return {size:1,docs:[{id:"evidence"}]};
    },update:(ref,patch)=>writes.push({ref,patch})})};
  return {writes,recover:createAssessmentRecovery({db,readEvidence,deriveId,stamp:()=>0,deleteField:()=>"deleted",enabled})};
}
test("assessment recovery reuses audited evidence and writes only pending assessment state",async()=>{
  const {recover,writes}=recoverFixture(async()=>({evidenceId:"evidence",knowledgeId:claimId}));
  assert.equal(await recover(claimId),"requeued_for_assessment");
  assert.equal(writes.length,2);
  assert.equal(writes[0].patch.status,"pending");
  assert.equal(writes[1].patch.verificationStatus,"pending");
  assert(!Object.hasOwn(writes[1].patch,"sharedRetrievalAllowed"));
});
test("assessment recovery fails closed on wrong evidence, failed provenance and disabled policy",async()=>{
  const wrong=recoverFixture(async()=>({evidenceId:"wrong",knowledgeId:claimId}));
  assert.equal(await wrong.recover(claimId),"evidence_identity_mismatch");
  assert.equal(wrong.writes.length,0);
  const failed=recoverFixture(async()=>{throw Error("missing audit");});
  await assert.rejects(failed.recover(claimId));
  assert.equal(failed.writes.length,0);
  const disabled=recoverFixture(async()=>{throw Error("must not read");},()=>false);
  assert.equal(await disabled.recover(claimId),"disabled_or_invalid");
  assert.equal(disabled.writes.length,0);
});
test("metadata recall can pass one full stale window without trusting it",async()=>{
  const {lookupApprovedMetadata,REGISTRY,APPROVALS}=await import("./autonomousMetadataApproval.js");
  const expired=Array.from({length:15},(_,i)=>({id:i.toString(16).padStart(64,"0"),exists:true,
    data:()=>({expiresAt:now-1})}));
  const approved={id:registryId,exists:true,data:()=>receipt};
  let next=0;
  const db={collection:name=>name===REGISTRY?{doc:id=>({get:async()=>({data:()=>id===registryId?registry:null})})}:
    {where:()=>({limit:()=>({get:async()=>({docs:expired}),startAfter:last=>{
      assert.equal(last,expired.at(-1));next++;return {get:async()=>({docs:[approved]})};
    }})})}};
  const rows=await lookupApprovedMetadata(db,"Example public publication",{now,enabled:()=>true});
  assert.equal(next,1);
  assert.equal(rows.length,1);
  assert.equal(rows[0].articleClaimsVerified,false);
});
