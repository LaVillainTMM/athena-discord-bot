import test from "node:test";
import assert from "node:assert/strict";
import {buildResearchProposal} from "./researchIntakePolicy.js";
import {batchItems,approveBatch,workbenchRow} from "./knowledgeWorkbench.js";
import {speechAdmission} from "../core/serviceContinuity.js";
const p=buildResearchProposal({topic:"Public astronomy",origin:"discord_admin"});
const item={proposalId:p.proposalId,expectedTopic:p.topic,generalResearchApproved:true,externalQueryApproved:true,reviewNotes:"Reviewed the public research topic."};
test("review queue exposes only valid pending proposal",()=>{
 assert.equal(workbenchRow("proposals",p.proposalId,p,"u").topic,p.topic);
 assert.equal(workbenchRow("proposals",p.proposalId,{...p,verified:true},"u"),null);
 assert.equal(workbenchRow("proposals",p.proposalId,{...p,status:"approved"},"u"),null);
});
test("reviewer queues do not expose other owners",()=>{
 const d={taskId:p.proposalId,requestedBy:"other",knowledgeScope:"general"};
 assert.equal(workbenchRow("tasks",p.proposalId,d,"u"),null);
 assert.equal(workbenchRow("candidates",p.proposalId,{candidateId:p.proposalId,submittedBy:"other"},"u"),null);
});
test("batch approval validates all items before writes",async()=>{
 let calls=0;
 for(const items of [[item,item],[{...item,externalQueryApproved:false}],[],Array(6).fill(item)]){
   assert.throws(()=>batchItems(items));
   await assert.rejects(approveBatch(items,"secret",async()=>calls++));
 }
 assert.equal(calls,0);
});
test("batch returns uncertain failure without retry",async()=>{
 let calls=0;
 const out=await approveBatch([item],"token",async()=>{calls++;throw Error("unknown");});
 assert.equal(calls,1);
 assert.equal(out.results[0].status,"not_confirmed_inspect_before_retry");
});
test("capture pauses on cloud cooldown without local model",()=>{
 const base={mode:"cloud-first",cloudConfigured:true,cloudAvailable:false,localConfigured:false};
 assert.equal(speechAdmission(base).ready,false);
 assert.equal(speechAdmission({...base,localConfigured:true,localStatus:"loaded"}).ready,true);
 assert.equal(speechAdmission({...base,localConfigured:true,localStatus:"restart_wait"}).ready,false);
 assert.equal(speechAdmission({...base,mode:"local-only",cloudAvailable:true}).ready,false);
 assert.equal(speechAdmission({...base,cloudAvailable:true}).ready,true);
});

test("immediate discovery only follows successful explicit approval",async()=>{
 let calls=0;
 const out=await approveBatch([item],"token",async()=>({taskId:p.proposalId}),async(id,t)=>{
  assert.equal(id,p.proposalId);assert.equal(t,"token");calls++;return {status:"awaiting_source_inspection"};
 });
 assert.equal(calls,1);
 assert.equal(out.results[0].discovery.status,"awaiting_source_inspection");
 await approveBatch([item],"token",async()=>{throw Error("denied");},async()=>calls++);
 assert.equal(calls,1);
});
