import test from 'node:test';
import assert from 'node:assert/strict';
import {handleDeviceDM,deviceCommand} from '../api/deviceCommands.js';
const owner='1'.repeat(18),target='a'.repeat(24);
const env={ATHENA_DESKTOP_OWNER_ID:owner,ATHENA_DEVICE_REGISTRY:'true',ATHENA_ANDROID_ENABLED:'true',ATHENA_TASK_HANDOFF_ENABLED:'true',ATHENA_TASK_HANDOFF_KEY:'b'.repeat(64)};
const req=deviceCommand('Athena start dragon ball legends on my phone');
test('Android queue reply asks approval without claiming delivery or launch',async()=>{
  const calls=[];
  const task=async(db,a,b)=>{calls.push(b);return b.action==='devices'?{devices:[{id:target,label:'Phone',platform:'android'}]}:{task:{id:b.requestId,status:'queued'}};};
  const result=await handleDeviceDM({},owner,'123',req,async()=> 'verified',env,task);
  assert.equal(result,'Device task '+calls[1].requestId+' | queued. approve, to execute task. Request expires in 10 minutes.');
  assert.equal(calls[1].target,target);
  assert.equal(calls[1].app,'dragon ball legends');
  assert.equal(calls[1].consent,true);
});
test('already-processed idempotent request does not claim to be newly queued',async()=>{
  const task=async(db,a,b)=>b.action==='devices'?{devices:[{id:target,label:'Phone',platform:'android'}]}:{task:{id:b.requestId,status:'completed',outcome:{status:'not_verified'}}};
  const result=await handleDeviceDM({},owner,'123',req,async()=> 'verified',env,task);
  assert.match(result,/completed\. not_verified/);
  assert.doesNotMatch(result,/approve|expires/);
});
