import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

import {
  approvedFallback,
  recoverSearchIndex,
  evidenceIntakeStatus,
  proposalLink
} from "./recoveryPolicy.js";

const id="a".repeat(64);

const row={
  knowledgeId:id,
  verified:true,
  verificationStatus:"verified",
  knowledgeScope:"general",
  sharedRetrievalAllowed:true,
  sharingReviewStatus:"approved",
  approvalAuditId:"a".repeat(20),
  sharingAuditId:"b".repeat(20),
  revision:1,
  sharedKnowledgeRevision:1,
  evidenceRevision:1,
  sharedEvidenceRevision:1,
  classification:"established_fact",
  content:"Synthetic apple orchard",
  evidenceIds:["e"]
};

const doc=(id,data)=>({id,data:()=>data});

test("fallback ignores pending, mismatched and noncanonical candidates",async()=>{

  const docs=[
    doc(id,row),
    doc("wrong",row),
    doc("b".repeat(64),row),
    doc("c".repeat(64),{
      ...row,
      knowledgeId:"c".repeat(64),
      verified:false
    })
  ];

  const result=await approvedFallback(
    {get:async()=>({docs,size:docs.length})},
    "orchard"
  );

  assert.equal(result.raw,4);
  assert.deepEqual(result.candidates,[row]);
});

test("fallback scans the second page only when no lexical match",async()=>{

  let reads=0;

  const query={
    get:async()=>{
      reads++;
      return {docs:[doc(id,row)],size:1};
    },
    startAfter:()=>({
      get:async()=>{
        reads++;
        return {docs:[],size:0};
      }
    })
  };

  const match=await approvedFallback(query,"unrelated",1);

  assert.equal(reads,2);
  assert.equal(match.raw,1);
});

test("index repair needs full authorization; writes only keywords",async()=>{

  const calls=[],ref={id};

  const tx={
    update:(...x)=>calls.push(x)
  };

  assert.equal(await recoverSearchIndex(
    tx,ref,async()=>({authorized:false,record:row}),true
  ),"held");

  assert.equal(await recoverSearchIndex(
    tx,ref,async()=>({authorized:true,record:row})
  ),"needs_index");

  assert.equal(calls.length,0);

  assert.equal(await recoverSearchIndex(
    tx,ref,async()=>({authorized:true,record:row}),true
  ),"repaired");

  assert.deepEqual(calls,[
    [ref,{searchTerms:["synthetic","apple","orchard"]}]
  ]);
});

test("promotion and sharing routes delegate to the existing authenticated gates",()=>{

  const routes=readFileSync(
    new URL("../api/knowledgeAdminRoutes.js",import.meta.url),
    "utf8"
  );

  assert.match(routes,/app.post\(claimPath\+"\/promote",candidateHandler/);

  assert.match(routes,/promoteKnowledge\(req.params.knowledgeId,req.body,token\)/);

  assert.match(routes,/authorizeKnowledgeSharing\(req.params.knowledgeId,req.body,token\)/);
});

test("retained public leads and review links are not lost on retry",()=>{

  assert.equal(
    evidenceIntakeStatus(0,2,3),
    "existing_leads_pending_review"
  );

  assert.equal(
    evidenceIntakeStatus(0,0,3),
    "sources_unavailable"
  );

  assert.equal(
    proposalLink(
      {proposalId:id,reviewStatus:"approved"},
      {proposalId:id},"approved"
    ),null
  );

  assert.throws(()=>
    proposalLink(
      {proposalId:"old"},
      {proposalId:id},"approved"
    )
  );

  assert.deepEqual(
    proposalLink({}, {proposalId:id},"approved"),
    {proposalId:id,reviewStatus:"approved"}
  );
});
