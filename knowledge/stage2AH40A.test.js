import test from "node:test";
import assert from "node:assert/strict";
import {deviceCommand,handleDeviceDM} from "../api/deviceCommands.js";
import {localChatHealth,localRuntimeFailure} from "../core/serviceContinuity.js";
const texts=[
 "Athena Start Storm Connections on Steam, on the laptop. a play local tournament, offline by yourself as player one. Max participants and Very Hard CPU Difficulty.",
 "open and play one match of Fortnite on my phone",
 'Open the Yazar app on my phone, read the entire 40,294 word draft for my book "Takes of the Last Shinigami" and tell me where to start fully recreating the entire book and storyline.'
];
test("all screenshot variants resolve before model fallback",()=>{
 const [t,p,y]=texts.map(deviceCommand);
 assert.equal(t.action,"offline_tournament");assert.equal(t.label,"my laptop");assert.equal(t.tournament.player,1);
 assert.equal(p.action,"play_mobile_game");assert.equal(p.game.matches,1);assert.equal(p.game.mode,"unspecified");
 assert.deepEqual(y,{action:"manuscript_review",app:"Yazar",label:"my phone"});
 assert.equal(deviceCommand("open and play 99 casual matches of Fortnite on my phone").action,"invalid");
 assert.equal(deviceCommand("Athena open and play random stuff on my phone").action,"invalid");
});
test("play request cannot become launch and manuscript request only queues app launch",async()=>{
 const owner="1".repeat(18),identity="fixture",target="a".repeat(24),env={ATHENA_DESKTOP_OWNER_ID:owner,ATHENA_TASK_HANDOFF_ENABLED:"true",ATHENA_DEVICE_REGISTRY:"true"};
 let calls=[];
 const task=async(_db,_account,b)=>{calls.push(b);if(b.action==="devices")return {devices:[{id:target,platform:"android",label:"Phone"}]};return {task:{id:"b".repeat(24),status:"queued"}};};
 assert.match(await handleDeviceDM({},owner,"1",deviceCommand(texts[1]),async()=>identity,env,task),/cannot play 1 match/);assert.equal(calls.length,0);
 assert.match(await handleDeviceDM({},owner,"2",deviceCommand(texts[2]),async()=>identity,env,task),/I have not read or analyzed any of its pages/);
 assert.equal(calls.length,2);assert.equal(calls[1].kind,"application_launch");assert.equal(calls[1].app,"Yazar");assert.equal(calls[1].target,target);
});
test("private model failure diagnostic is bounded and distinguishes DNS from HTTP",async()=>{
 assert.equal(localRuntimeFailure({cause:{code:"ENOTFOUND"}}),"dns_unresolved");
 assert.equal(localRuntimeFailure({cause:{code:"ECONNREFUSED"}}),"connection_unreachable");
 const opts={host:"athena-ollama.railway.internal",model:"qwen2.5:1.5b"};
 assert.deepEqual(await localChatHealth({...opts,fetcher:async()=>{throw Object.assign(Error("hidden details"),{cause:{code:"ENOTFOUND"}})}}),{status:"runtime_unavailable",reason:"dns_unresolved"});
 assert.deepEqual(await localChatHealth({...opts,fetcher:async()=>({ok:false,status:503})}),{status:"runtime_unavailable",reason:"http_503"});
});
