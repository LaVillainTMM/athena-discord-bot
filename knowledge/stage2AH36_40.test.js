import test from "node:test";
import assert from "node:assert/strict";
import {deviceCommand,handleDeviceDM} from "../api/deviceCommands.js";
import {parse,transition,parseAndroidTask} from "../api/taskHandoff.js";
import {TOURNAMENT_KIND} from "../api/offlineTournament.js";
import {referencedPairs} from "../api/dmHistoryImport.js";
import {privateFailedTurn} from "../api/privateDeviceHistory.js";
import {countryProfileRequest,countryProfileReply} from "./verifiedCountryProfile.js";
import {extractStatistic,mergeStatistic,statisticId} from "./officialStatistics.js";
import {boundedBatch,statisticsCheckpoint} from "./workerProgressPolicy.js";
import {conversationHealthQuestion,localChatHealth} from "../core/serviceContinuity.js";
const owner="1".repeat(18),bot="2".repeat(18),channel="3".repeat(18);
const target="a".repeat(24),id="b".repeat(24),nonce="c".repeat(64);
const tournamentText="Start Storm Connections on Steam and a play local tournament, offline by yourself as player one. Max participants and Very Hard Difficulty.";
const phoneText="Open and play 1 Casual Match of Dragon ball legends on my phone.";
const now=1798500000000;
test("exact failed Discord messages bypass model fallback",async()=>{
  const t=deviceCommand(tournamentText),p=deviceCommand(phoneText);
  assert.equal(t.action,"offline_tournament");assert.equal(t.tournament.player,1);
  assert.equal(p.action,"play_mobile_game");assert.equal(p.game.matches,1);assert.equal(p.game.mode,"casual");
  const env={ATHENA_DESKTOP_OWNER_ID:owner,ATHENA_TASK_HANDOFF_ENABLED:"true",ATHENA_DEVICE_REGISTRY:"true"};
  let calls=0;
  const task=async(_db,_a,b)=>{calls++;if(b.action==="devices")return {devices:[{id:target,platform:"windows",label:"PC"}]};assert.equal(b.kind,TOURNAMENT_KIND);return {task:{id,status:"queued"}};};
  assert.match(await handleDeviceDM({},owner,"1",t,async()=>"identity",env,task),/no match is claimed complete/);
  assert.equal(calls,2);
  assert.match(await handleDeviceDM({},owner,"2",p,async()=>"identity",env,task),/cannot play 1 casual matches/);
  assert.equal(calls,2);
});
test("tournament ledger immutable and Android cannot execute it",()=>{
  const t=deviceCommand(tournamentText),create=parse({action:"create",requestId:id,target,kind:TOURNAMENT_KIND,app:t.app,tournament:t.tournament,consent:true});
  const queued=transition([],create,null,now,nonce);
  assert.deepEqual(queued.result.task.tournament,t.tournament);
  assert.equal(queued.result.task.expiresAt,now+600000);
  assert.throws(()=>parse({...create,tournament:{...t.tournament,player:2}}));
  assert.throws(()=>transition(queued.rows,{...create,app:"Different Game"},null,now,nonce));
  assert.throws(()=>parseAndroidTask(create));
  const claimed=transition(queued.rows,{action:"claim",id},target,now+1,nonce);
  const finished=transition(claimed.rows,{action:"finish",id,claim:nonce,outcome:{status:"launch_requested"}},target,now+2,nonce);
  assert.equal(finished.result.task.outcome.status,"launch_requested");
});
test("private history import exact reply links and credentials excluded",()=>{
  const source={id:"4".repeat(18),author:{id:owner},channelId:channel,content:"Hello Athena",createdTimestamp:now};
  const reply={id:"5".repeat(18),author:{id:bot},channelId:channel,content:"Hello",createdTimestamp:now+1,reference:{messageId:source.id,channelId:channel}};
  assert.equal(referencedPairs([reply,source],owner,bot,channel).length,1);
  for(const r of [{...reply,reference:{}},{...reply,channelId:owner},{...reply,author:{id:owner}}])assert.equal(referencedPairs([r,source],owner,bot,channel).length,0);
  assert.equal(referencedPairs([reply,{...source,content:"password: demo"}],owner,bot,channel).length,0);
  const f={owner,identity:"fixture",platform:"desktop",requestId:id,text:"Hello",reply:"Unavailable"};
  assert.equal(privateFailedTurn(f).record.replyStatus,"unavailable");assert.equal(privateFailedTurn(f).id,privateFailedTurn(f).id);
  assert.equal(privateFailedTurn({...f,text:"Athena pair android abc"}),null);
});
test("source profile derives only from current exact matching source receipts",async()=>{
  const profile=countryProfileRequest("Athena show verified profile of Japan in 2023");
  const records=new Map();
  for(const [indicator,value] of [["SP.POP.TOTL",1000],["AG.LND.TOTL.K2",100]]){
    const q={kind:"statistic",country:"JPN",year:2023,indicator};
    const raw=[{pages:1,total:1},[{countryiso3code:"JPN",indicator:{id:indicator},date:"2023",value}]];
    records.set(statisticId(q),mergeStatistic(null,extractStatistic(q,raw,now),q,now));
  }
  const db={collection:()=>({doc:key=>({get:async()=>({data:()=>records.get(key)})})})};
  let reply=await countryProfileReply(db,profile,now);
  assert.match(reply,/Derived population density: 10.00/);assert.match(reply,/Not confirmed.*life expectancy/);
  reply=await countryProfileReply(db,profile,now+31*86400000);assert.doesNotMatch(reply,/Derived population density/);
});
test("cooldown checkpoints retain next unattempted row and bounded opt-in throughput",()=>{
  assert.equal(statisticsCheckpoint(33,1),34);assert.equal(statisticsCheckpoint(33,3),0);
  assert.equal(statisticsCheckpoint(0,0),0);assert.equal(boundedBatch("10000",10,100),10);
  assert.equal(boundedBatch("30",10,100),30);
});
test("local model readiness is separate from generation and private host only",async()=>{
  assert.ok(conversationHealthQuestion("Athena conversation health"));
  assert.deepEqual(await localChatHealth({host:"https://public.example",model:"qwen2.5:1.5b"}),{status:"not_configured"});
  const result=await localChatHealth({host:"athena-ollama.railway.internal",model:"qwen2.5:1.5b",fetcher:async url=>{
    assert.equal(url,"http://athena-ollama.railway.internal:11434/api/tags");return {ok:true,json:async()=>({models:[{name:"qwen2.5:1.5b"}]})};
  }});
  assert.equal(result.status,"model_present");
});
