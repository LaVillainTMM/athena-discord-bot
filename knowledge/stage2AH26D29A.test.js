import test from "node:test";
import assert from "node:assert/strict";
import {claimable,owns,sweepLease,LEASE_MS} from "./managedSweepLease.js";
import {structuredFactRequest,structuredFactReply} from "./structuredFactRouting.js";
import {localChatHealth,localAcknowledgement,synthesizeSpeech} from "../core/serviceContinuity.js";
import {observedCommunication} from "../core/observedCommunication.js";
import {historyRow} from "../api/accountHistoryPolicy.js";
import {voiceProfileStatus} from "../core/voiceProfile.js";

test("managed lease never steals pre-upgrade running/held or live lease; completed sweeps recur",()=>{
  assert.equal(claimable({status:"running"},100),false);
  assert.equal(claimable({status:"held_after_failure"},100),false);
  assert.equal(claimable({status:"completed",endOfCollection:true},100),true);
  assert.equal(claimable({status:"completed",nextRunAt:200},100),false);
  assert.equal(claimable({status:"running",leaseVersion:1,leaseUntil:200},100),false);
  assert.equal(claimable({status:"running",leaseVersion:1,leaseUntil:100},100),true);
  assert.equal(claimable({status:"held_after_failure",leaseVersion:1,leaseUntil:0,nextRunAt:200},100),false);
  assert.equal(owns({status:"running",leaseVersion:1,executionId:"a",leaseUntil:200},"b",100),false);
});
test("lease recovery fences a stale process and preserves cursor",async()=>{
  let now=100,state={status:"ready",cursor:"last",totalInspected:17};
  const tx={get:async()=>({data:()=>({...state})}),set:(_,v)=>{state={...state,...v};},update:(_,v)=>{state={...state,...v};}};
  const lease=sweepLease({runTransaction:fn=>fn(tx)}, {},()=>now,()=>now);
  assert.equal((await lease.claim("a")).cursor,"last");
  assert.equal(await lease.claim("b"),null);
  await lease.renew("a");
  now+=LEASE_MS+1;
  assert.equal((await lease.claim("b")).totalInspected,17);
  await assert.rejects(()=>lease.finish("a",{status:"completed"}),/lease lost/);
  await lease.finish("b",{status:"completed",nextRunAt:now+500});
  assert.equal(await lease.claim("c"),null);
  now+=501; assert.equal((await lease.claim("c")).cursor,"last");
});
test("exact public fact routing is scope-bound",()=>{
  assert.deepEqual(structuredFactRequest("Athena, verify NHTSA recall 23V838000"),{kind:"recall",id:"23V838000"});
  assert.deepEqual(structuredFactRequest("research verify publication: 10.1234/example"),{kind:"publication",id:"10.1234/example"});
  assert.equal(structuredFactRequest("Was recall 23V838000 the cause of my accident?"),null);
  assert.equal(structuredFactRequest("verify publication https://bad.invalid/"),null);
});
test("unavailable official registry does not become verified",async()=>{
  const db={collection:()=>({doc:()=>({get:async()=>({data:()=>null})})})};
  const answer=await structuredFactReply(db,{kind:"recall",id:"23V838000"},{fetchJSON:async()=>{throw Error("no network");},runJob:async()=>({status:"retry_wait"})});
  assert.match(answer,/No verified campaign facts returned/);
});
test("local runtime readiness probes only approved private host and exact model",async()=>{
  let calls=0;
  const fetcher=async(url)=>{calls++;assert.equal(url,"http://ollama.railway.internal:11434/api/tags");return {ok:true,json:async()=>({models:[{name:"qwen2.5:1.5b"}]})};};
  assert.equal((await localChatHealth({host:"public.example",model:"qwen2.5:1.5b",fetcher})).status,"not_configured");
  assert.equal((await localChatHealth({host:"ollama.railway.internal",model:"qwen2.5:1.5b",fetcher})).status,"model_present");
  assert.equal((await localChatHealth({host:"ollama.railway.internal",model:"qwen2.5:3b",fetcher})).status,"model_missing");
  assert.equal(calls,2);
  assert.match(localAcknowledgement("Athena, are you there?"),/received/);
  assert.equal(localAcknowledgement("Finish Blender"),null);
});
test("strict unified voice never invokes a different synthesizer",async()=>{
  let alternate=0;
  assert.match(voiceProfileStatus({ATHENA_STRICT_VOICE:"true"}),/No alternate voice/);
  await assert.rejects(()=>synthesizeSpeech("hello","unused",{strictVoice:true,enabled:true,localFirst:true,local:async()=>alternate++}),/unavailable/);
  assert.equal(alternate,0);
});
test("observed communication profiles contain no message bodies or voice identity inference",()=>{
  const p=observedCommunication(["first words","a question please?","short line","another sample","some other words"]);
  assert.equal(p.samples,5);assert.equal(p.questionCount,1);assert.equal(p.primaryTone,"unassessed");
  assert.ok(!JSON.stringify(p).includes("first words"));
  assert.equal(observedCommunication(["one"] ),null);
});
test("device history private filter preserves exact owner and excludes shared channel records",()=>{
  const account={identity:"i",owner:"o",privateOnly:true};
  const row={athena_user_id:"i",discord_user_id:"o",platform:"discord",conversation_scope:"private_dm",is_ai_response:true,text:"message",response:"reply",createdAt:{toDate:()=>new Date(0)}};
  assert.equal(historyRow(row,account).reply,"reply");
  assert.equal(historyRow({...row,conversation_scope:"shared"},account),null);
  assert.equal(historyRow({...row,discord_user_id:"other"},account),null);
});
