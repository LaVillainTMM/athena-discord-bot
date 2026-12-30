import test from "node:test";
import assert from "node:assert/strict";
import {statisticRequest,statisticURL,permittedStatisticURL,extractStatistic,mergeStatistic,readStatistic,acquireStatistic,formatStatistic,nextStatBatch} from "./officialStatistics.js";
import {structuredFactRequest} from "./structuredFactRouting.js";
import {machinePromotionReview,eligibleReviewedEvidence,machinePromotionEnabled,MACHINE_ACTOR} from "./reviewedPromotionPolicy.js";
import {deviceCommand,handleDeviceDM} from "../api/deviceCommands.js";
import {GAME_KIND,appendMatch,gameSummary,practiceMatch} from "../api/mobileGamePolicy.js";
import {transition,parse,parseAndroidTask,eligible} from "../api/taskHandoff.js";
import {retainedCaptureAllowed,createVoiceDiagnostics} from "../core/voiceDiagnostics.js";
import {privateDeviceTurn,savePrivateDeviceTurn} from "../api/privateDeviceHistory.js";
import {localAnswer} from "../core/serviceContinuity.js";
const req=statisticRequest("Athena, what was the population of Japan in 2023?");
const now=1798500000000;
const fixture=v=>[{pages:1,total:1},[{countryiso3code:"JPN",indicator:{id:"SP.POP.TOTL"},date:"2023",value:v}]];
// Synthetic values used only in isolated fixtures.
test("exact indicator routing and bounded endpoints",()=>{
  assert.deepEqual(req,{kind:"statistic",country:"JPN",indicator:"SP.POP.TOTL",year:2023});
  assert.deepEqual(structuredFactRequest("verify land area of Canada in 2023"),{kind:"statistic",country:"CAN",indicator:"AG.LND.TOTL.K2",year:2023});
  assert.equal(statisticRequest("population of my neighborhood in 2023"),null);
  assert.ok(permittedStatisticURL(statisticURL(req)));
  for(const url of [statisticURL(req)+"&x=1",statisticURL(req).replace("JPN","ALL"),statisticURL(req).replace("https:","http:")])assert.equal(permittedStatisticURL(url),false);
  assert.equal(nextStatBatch(0).rows.length,3);
});
test("wrong country, field, year, null, duplicate and invalid values cannot verify",()=>{
  assert.equal(extractStatistic(req,fixture(null),now),null);
  for(const change of [{countryiso3code:"USA"},{date:"2022"},{indicator:{id:"wrong"}},{value:1.5},{value:-1}]){
    const f=fixture(123);Object.assign(f[1][0],change);assert.equal(extractStatistic(req,f,now),null);
  }
  const f=fixture(123);f[1].push(f[1][0]);assert.equal(extractStatistic(req,f,now),null);
});
test("statistical source record keeps scope, expiry and revisions; no shared claim",()=>{
  const first=mergeStatistic(null,extractStatistic(req,fixture(123),now),req,now);
  const next=mergeStatistic(first,extractStatistic(req,fixture(124),now+1),req,now+1);
  assert.equal(next.status,"source_revision_observed");
  assert.equal(next.sharedRetrievalAllowed,false);assert.equal(next.previous.value,123);
  assert.match(formatStatistic(next),/source has revised/);
  assert.equal(readStatistic(next,req,now+1).current.value,124);
  assert.equal(readStatistic(next,req,now+31*86400000),null);
  assert.equal(readStatistic({...next,sharedRetrievalAllowed:true},req,now+1),null);
});
test("transaction stores only official field and revalidates on read",async()=>{
  let saved;const db={collection:()=>({doc:()=>({})}),runTransaction:async fn=>fn({get:async()=>({data:()=>saved}),set:(_,v)=>saved=v})};
  const result=await acquireStatistic(db,req,async url=>{assert.equal(url,statisticURL(req));return fixture(123);},()=>now);
  assert.equal(result.current.value,123);assert.equal(saved.verifiedSourceField,true);
  assert.equal(await acquireStatistic(db,req,async()=>fixture(null),()=>now),null);
});
test("machine promotion requires current human-reviewed eligible evidence",()=>{
  const claim={verificationStatus:"awaiting_approval",verified:false,knowledgeScope:"general",sharedRetrievalAllowed:false,classification:"strongly_supported",evidenceAssessment:{eligibleForApproval:true},evidenceRevision:2,assessedEvidenceRevision:2};
  assert.ok(machinePromotionReview(claim));assert.equal(machinePromotionReview({...claim,assessedEvidenceRevision:1}),null);
  assert.equal(machinePromotionReview({...claim,knowledgeScope:"private"}),null);
  assert.equal(machinePromotionEnabled({ATHENA_AUTO_REVIEWED_PROMOTION:"true"}),false);
  const a={eligibleForApproval:true,independentSourceCount:2,primarySourceCount:1,contradictingCount:0,pendingCount:0};
  const e={reviewStatus:"approved",reviewerUID:"human",privacyReviewStatus:"approved",rightsReviewStatus:"approved",relation:"supports"};
  assert.ok(eligibleReviewedEvidence([e,e],a));
  assert.equal(eligibleReviewedEvidence([e,{...e,reviewerUID:MACHINE_ACTOR}],a),false);
  assert.equal(eligibleReviewedEvidence([e,{...e,relation:"contradicts"}],{...a,contradictingCount:1}),false);
  assert.equal(eligibleReviewedEvidence([e,{...e,reviewStatus:"rejected"}],a),false);
});
const owner="1".repeat(18),target="a".repeat(24),id="b".repeat(24),nonce="c".repeat(64);
const plan={matches:2,mode:"pride_ranked"};
const create={action:"create",requestId:id,target,kind:GAME_KIND,app:"Dragon Ball Legends",consent:true,game:plan};
test("ranked play request cannot masquerade as approved launch",async()=>{
  const play=deviceCommand("Athena play 10 Pride Ranked Matches of Dragon Ball Legends on my mobile phone.");
  assert.equal(play.action,"play_mobile_game");
  const env={ATHENA_DESKTOP_OWNER_ID:owner,ATHENA_DEVICE_REGISTRY:"true",ATHENA_TASK_HANDOFF_ENABLED:"true",ATHENA_ANDROID_ENABLED:"true"};
  const reply=await handleDeviceDM({},owner,"m",play,async()=>"identity",env,()=>{throw Error("must not queue");});
  assert.match(reply,/No autonomous game adapter/);assert.match(reply,/track 10 pride ranked/);
  const track=deviceCommand("Athena track 2 pride ranked matches of Dragon Ball Legends on my mobile phone");
  const calls=[];
  const msg=await handleDeviceDM({},owner,"m",track,async()=>"identity",env,async(_,a,b)=>{calls.push(b);return b.action==="devices"?{devices:[{id:target,platform:"android",label:"Phone"}]}:{task:{id,status:"queued"}};});
  assert.equal(calls[1].kind,GAME_KIND);assert.deepEqual(calls[1].game,plan);assert.match(msg,/owner-played/i);
});
test("game tracker requires approved immutable plan and records exactly requested count",()=>{
  assert.equal(parse(create),create);
  assert.throws(()=>parse({...create,game:{matches:99,mode:"ranked"}}));
  const queued=transition([],create,null,100,nonce);
  assert.equal(queued.result.task.progress.reported,0);assert.equal(queued.result.task.expiresAt,600100);
  assert.throws(()=>transition(queued.rows,{...create,game:{...plan,matches:3}},null,101,nonce));
  assert.throws(()=>transition(queued.rows,{action:"claim",id},"wrong",101,nonce));
  const claimed=transition(queued.rows,{action:"claim",id},target,101,nonce);
  const b={action:"record_match",id,claim:nonce,sequence:1,result:"win"};
  assert.equal(parseAndroidTask(b),b);
  assert.throws(()=>transition(claimed.rows,{...b,claim:"d".repeat(64)},target,200,nonce));
  const first=transition(claimed.rows,b,target,200,nonce);
  assert.equal(transition(first.rows,b,target,201,nonce).write,false);
  assert.throws(()=>transition(first.rows,{...b,sequence:1,result:"loss"},target,201,nonce));
  const second=transition(first.rows,{...b,sequence:2,result:"loss"},target,700000,nonce);
  assert.equal(second.result.task.status,"completed");assert.equal(second.result.task.outcome.evidence,"owner_reported");
  assert.equal(second.result.task.progress.reported,2);
  assert.throws(()=>transition(second.rows,{...b,sequence:3},target,700001,nonce));
  assert.throws(()=>transition(claimed.rows,b,target,8000000,nonce));
});
test("tracker is scoped to exact Android target and cannot auto-report from desktop",()=>{
  assert.throws(()=>parse({action:"record_match",id,claim:nonce,sequence:1,result:"win"}));
  assert.throws(()=>parseAndroidTask({action:"record_match",id,claim:nonce,sequence:21,result:"win"}));
  assert.throws(()=>appendMatch([],plan,2,"win"));
  assert.equal(gameSummary(["draw"],plan).evidence,"owner_reported");
});
test("voice test-mode rejected before capture and summarized without identifiers",()=>{
  const env={ATHENA_RETAINED_VOICE_QUEUE:"true",ADMIN_DISCORD_IDS:owner};
  assert.ok(retainedCaptureAllowed(owner,env));assert.equal(retainedCaptureAllowed(target,env),false);
  let t=0;const logs=[];const d=createVoiceDiagnostics({now:()=>t,emit:(...e)=>logs.push(e)});
  d.record("test_mode_denied");d.record("success_local");t=60000;d.record("private identifier");
  assert.match(logs[0][1],/test_mode_denied/);assert.doesNotMatch(JSON.stringify(logs),/private identifier/);
});
test("local chat serializes concurrent requests and never shares another question",async()=>{
  const seen=[];let active=0;
  const fetcher=async(_,opt)=>{
    active++;assert.equal(active,1);
    const text=JSON.parse(JSON.parse(opt.body).messages[1].content).question;seen.push(text);
    await new Promise(r=>setTimeout(r,15));active--;
    return {ok:true,json:async()=>({message:{content:text}})};
  };
  const opts={host:"localhost",model:"qwen2.5:1.5b",fetcher};
  assert.deepEqual(await Promise.all([localAnswer("one","",opts),localAnswer("two","",opts)]),["one","two"]);
  assert.deepEqual(seen,["one","two"]);
});
test("private device history is idempotent and never retains pairing credentials",async()=>{
  const turn={owner,identity:"identity",platform:"discord",requestId:"m",request:{action:"launch"},text:"open app",reply:"queued"};
  let saved;const db={collection:()=>({doc:()=>({})}),runTransaction:fn=>fn({get:async()=>({data:()=>saved}),create:(_,v)=>saved=v})};
  assert.ok(await savePrivateDeviceTurn(db,turn,()=>now));assert.ok(await savePrivateDeviceTurn(db,turn,()=>now+1));
  assert.equal(saved.createdAt,now);
  assert.equal(privateDeviceTurn({...turn,request:{action:"pair_android"}}),null);
  assert.equal(privateDeviceTurn({...turn,text:"athena_registered_secret"}),null);
});

test("built-in mobile practice plays deterministic completed rounds, external titles never inherit it",()=>{
  const cmd=deviceCommand("Athena play 10 practice matches of Athena Practice on my phone");
  assert.equal(cmd.game.engine,"builtin_practice");assert.equal(cmd.app,"Athena Practice");
  const own={...create,app:"Athena Practice",game:{matches:2,mode:"practice",engine:"builtin_practice"}};
  assert.throws(()=>parse({...own,app:"Dragon Ball Legends"}));
  let rows=transition([],parse(own),null,100,nonce).rows;
  rows=transition(rows,{action:"claim",id},target,101,nonce).rows;
  for(let seq=1;seq<=2;seq++){
    const m=practiceMatch(id,seq);
    assert.equal(m.moves.at(-1).remaining,0);
    assert.equal(m.moves.reduce((n,r)=>n+r.count,0),m.initial);
    const body={action:"record_match",id,claim:nonce,sequence:seq,result:m.result};
    assert.throws(()=>transition(rows,{...body,result:m.result==="win"?"loss":"win"},target,200+seq,nonce));
    rows=transition(rows,body,target,200+seq,nonce).rows;
  }
  assert.equal(rows[0].status,"completed");assert.equal(rows[0].outcome.status,"builtin_practice_matches");
  assert.equal(rows[0].outcome.evidence,"deterministic_practice_receipt");
});
