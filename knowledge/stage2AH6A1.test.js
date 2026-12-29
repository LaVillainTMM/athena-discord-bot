import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dmPage,parseDmRequest,registerDirectDmHistory
} from '../api/directDmHistory.js';

const owner='111111111111111111';
const bot='222222222222222222';
const channelId='333333333333333333';
const third='444444444444444444';

const a={authKind:'discord',owner};

const msg=(n,author=owner,others={})=>({
  id:String(500000000000000000n+BigInt(n)),
  channelId,
  author:{id:author},
  content:'private text',
  createdTimestamp:Date.UTC(2025,1,1),
  ...others
});

function fixture(rows,patch={}){
  const calls=[];

  const channel={
    type:1,
    recipientId:owner,
    id:channelId,
    messages:{
      fetch:async options=>(
        calls.push(options),
        new Map(rows.map(r=>[r.id,r]))
      )
    },
    ...patch
  };

  const client={
    isReady:()=>true,
    user:{id:bot,bot:true},
    users:{
      createDM:async(id,options)=>(
        calls.push({id,...options}),channel
      )
    }
  };

  return {client,calls};
}

test('request requires consent and excludes target overrides',()=>{
  assert.equal(
    parseDmRequest({cursor:null,consent:true}),null
  );

  for(const bad of [
    {cursor:null,consent:false},
    {cursor:null},
    {cursor:'bad',consent:true},
    {cursor:null,consent:true,owner:third}
  ]) assert.throws(()=>parseDmRequest(bad));
});

test('owner and Athena messages remain separate',async()=>{
  const {client,calls}=fixture([msg(1),msg(2,bot)]);
  const r=await dmPage(client,a,null);

  assert.deepEqual(
    r.messages.map(m=>m.speaker),['athena','owner']
  );

  assert.deepEqual(calls,[
    {id:owner,force:true,cache:false},
    {limit:25,cache:false}
  ]);

  assert.equal(r.nextCursor,null);
});

test('device credentials cannot fetch private DMs',async()=>{
  const {client,calls}=fixture([]);

  await assert.rejects(dmPage(client,{owner},null));
  assert.equal(calls.length,0);
});

test('wrong recipient or channel type rejected',async()=>{
  for(const patch of [{recipientId:third},{type:0}]){
    const {client,calls}=fixture([msg(1)],patch);

    await assert.rejects(
      dmPage(client,a,null),/mismatch/
    );

    assert.equal(calls.length,1);
  }
});

test('foreign author or channel rejected',async()=>{
  for(const row of [
    msg(1,third),
    msg(1,owner,{channelId:third})
  ]){
    await assert.rejects(
      dmPage(fixture([row]).client,a,null),/mismatch/
    );
  }
});

test('empty filtered pages retain pagination',async()=>{
  const rows=Array.from(
    {length:25},
    (_,i)=>msg(i+1,owner,{content:'',system:true})
  );

  const r=await dmPage(fixture(rows).client,a,null);

  assert.equal(r.messages.length,0);
  assert.equal(r.scanned,25);
  assert.equal(r.nextCursor,rows[0].id);
});

test('cursor and text length validated',async()=>{
  const {client,calls}=fixture([
    msg(2,bot,{content:'a'.repeat(5000)})
  ]);

  const r=await dmPage(client,a,msg(3).id);

  assert.equal(calls[1].before,msg(3).id);
  assert.equal(r.messages[0].text.length,4000);
  assert.equal(r.messages[0].truncated,true);

  await assert.rejects(
    dmPage(client,a,msg(2).id),/mismatch/
  );
});

test('route authorization and rate limit',async()=>{
  const handlers=new Map();

  const {client,calls}=fixture([]);

  registerDirectDmHistory(
    {
      post:(path,...f)=>{
        handlers.set(path,f.at(-1));
      }
    },
    ()=>{},
    ()=>()=>{},
    client
  );

  const run=async(account,body,path="/api/client/discord-dm-history")=>{
    let result;

    await handlers.get(path)(
      {athenaClient:account,body},
      {
        sendStatus(n){result=n},
        json(v){result=v}
      }
    );

    return result;
  };

  assert.equal(
    await run({owner},{cursor:null,consent:true}),403
  );

  assert.equal(
    await run(a,{cursor:null,consent:false}),400
  );

  assert.deepEqual(
    await run(a,{cursor:null,consent:true}),
    {messages:[],nextCursor:null,scanned:0}
  );

  assert.equal(
    await run(a,{cursor:null,consent:true}),429
  );

  assert.equal(calls.length,2);
  const devicePath="/api/client/device-discord-dm-history";
  assert.equal(await run({owner,identity:"i",device:{platform:"android",scopes:[]}}, {cursor:null,consent:true},devicePath),403);
  assert.equal(await run({owner,identity:"i",device:{platform:"android",scopes:["owner_chat"]}}, {cursor:null,consent:false},devicePath),400);
  assert.equal(await run({owner,identity:"i",device:{platform:"android",scopes:["owner_chat"]}}, {cursor:null,consent:true},devicePath),429);
});