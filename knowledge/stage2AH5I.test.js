import test from 'node:test';
import assert from 'node:assert/strict';
import {TASKS,parse,eligible,seal,unseal,ledgerId,transition,handleTask} from '../api/taskHandoff.js';
import {COLLECTION,newDevice,parseDeviceToken} from '../api/deviceRegistryPolicy.js';

const owner='123456789012345678';
const a={owner,identity:'owner-a',authKind:'discord'};
const b={owner:'987654321098765432',identity:'owner-b',authKind:'discord'};
const token='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);
const token2='athena_registered_'+'c'.repeat(24)+'.'+'d'.repeat(64);
const one=parseDeviceToken(token),two=parseDeviceToken(token2);
const secret='e'.repeat(64),nonce='f'.repeat(64),now=1000;
const record=(parsed,who=owner)=>newDevice({...parsed,owner:who,platform:'windows',profile:'desktop',label:'PC'},now);
const create={action:'create',requestId:'1'.repeat(24),target:one.id,kind:'application_readiness',app:'Blender',consent:true};
const claim={action:'claim',id:create.requestId,deviceToken:token,consent:true};
const finish={action:'finish',id:create.requestId,deviceToken:token,claim:nonce,outcome:{status:'found'}};
const code=n=>e=>e.code===n;

function db(){
  const docs=new Map([[COLLECTION+'/'+one.id,record(one)],[COLLECTION+'/'+two.id,record(two)]]);
  const ref=(collection,id)=>({path:collection+'/'+id});
  return {docs,collection(name){
    return {doc:id=>ref(name,id),where:(field,op,value)=>({limit:()=>({get:async()=>({
      docs:[...docs.entries()].filter(([k,d])=>k.startsWith(name+'/')&&d[field]===value).map(([,d])=>({data:()=>d}))
    })})})};
  },async runTransaction(fn){
    const writes=[];
    const result=await fn({get:async r=>({exists:docs.has(r.path),data:()=>docs.get(r.path)}),
      set:(r,v)=>writes.push([r.path,v])});
    for(const [k,v] of writes) docs.set(k,v);
    return result;
  }};
}

test('reject arbitrary actions and additional data',()=>{
  for(const value of [{...create,command:'run shell'},{...create,app:'C:\\test.exe'},
      {...create,consent:false},{...create,kind:'install'},{action:'list',owner}])
    assert.throws(()=>parse(value),code(400));
});

test('authenticated encryption binds owner and detects tampering',()=>{
  const rows=transition([],create,null,now,nonce).rows;
  const scope=ledgerId(a),encrypted=seal(rows,secret,scope);
  assert.deepEqual(unseal(encrypted,secret,scope),rows);
  assert.ok(!JSON.stringify(encrypted).includes('Blender'));
  assert.throws(()=>unseal(encrypted,secret,ledgerId(b)));
  assert.throws(()=>unseal({...encrypted,tag:'0'.repeat(32)},secret,scope));
});

test('target device eligibility rejects invalid registration',()=>{
  const d=record(one);
  assert.ok(eligible(d,owner,one.id,now));
  assert.ok(!eligible({...d,status:'revoked'},owner,one.id,now));
  assert.ok(!eligible({...d,expiresAt:now},owner,one.id,now));
  assert.ok(!eligible(d,b.owner,one.id,now));
});

test('create is idempotent and different intent conflicts',()=>{
  const first=transition([],create,null,now,nonce);
  const again=transition(first.rows,create,null,now,nonce);
  assert.equal(again.rows.length,1);
  assert.throws(()=>transition(first.rows,{...create,app:'Tekken 8'},null,now,nonce),code(409));
});

test('claim once, wrong device rejected, token not exposed in list',()=>{
  const rows=transition([],create,null,now,nonce).rows;
  assert.throws(()=>transition(rows,claim,two.id,now,nonce),code(403));
  const next=transition(rows,claim,one.id,now,nonce);
  assert.equal(next.result.claim,nonce);
  assert.throws(()=>transition(next.rows,claim,one.id,now,nonce),code(409));
  const listing=transition(next.rows,{action:'list'},null,now,nonce).result;
  assert.ok(!JSON.stringify(listing).includes(nonce));
  assert.ok(!Object.hasOwn(listing.tasks[0],'claimHash'));
});

test('only exact outcome and valid claim accepted',()=>{
  const rows=transition(transition([],create,null,now,nonce).rows,claim,one.id,now,nonce).rows;
  assert.throws(()=>transition(rows,{...finish,claim:'0'.repeat(64)},one.id,now,nonce),code(409));
  assert.throws(()=>transition(rows,{...finish,outcome:{status:'found',path:'C:/private'}},one.id,now,nonce),code(400));
  const completed=transition(rows,finish,one.id,now,nonce);
  assert.equal(completed.result.task.status,'completed');
  assert.throws(()=>transition(completed.rows,finish,one.id,now,nonce),code(409));
});

test('lease expiry and cancellation reject late results',()=>{
  const rows=transition(transition([],create,null,now,nonce).rows,claim,one.id,now,nonce).rows;
  assert.throws(()=>transition(rows,finish,one.id,now+120000,nonce),code(409));
  const canceled=transition(rows,{action:'cancel',id:claim.id,consent:true},null,now+1,nonce);
  assert.equal(canceled.result.task.status,'canceled');
  assert.throws(()=>transition(canceled.rows,finish,one.id,now+2,nonce),code(409));
});

test('complex work remains handed off, not completed',()=>{
  const plan={...create,kind:'blender_plan',app:null};
  const rows=transition(transition([],plan,null,now,nonce).rows,claim,one.id,now,nonce).rows;
  const result=transition(rows,{...finish,outcome:{status:'handoff_ready'}},one.id,now,nonce);
  assert.equal(result.result.task.status,'handed_off');
});

test('repository route checks real token, owner separation and encrypted records',async()=>{
  const store=db();
  await assert.rejects(handleTask(store,{...a,authKind:'device'},create,secret,now),code(403));
  await assert.rejects(handleTask(store,b,create,secret,now),code(403));
  await handleTask(store,a,create,secret,now);
  assert.deepEqual((await handleTask(store,b,{action:'list'},secret,now)).tasks,[]);
  await assert.rejects(handleTask(store,a,{...claim,deviceToken:token2},secret,now),code(403));
  await assert.rejects(handleTask(store,a,{...claim,deviceToken:token.slice(0,-1)+'0'},secret,now),code(403));
  const ticket=await handleTask(store,a,claim,secret,now);
  store.docs.set(COLLECTION+'/'+one.id,{...record(one),status:'revoked'});
  await assert.rejects(handleTask(store,a,{...finish,claim:ticket.claim},secret,now),code(403));
  store.docs.set(COLLECTION+'/'+one.id,record(one));
  const result=await handleTask(store,a,{...finish,claim:ticket.claim},secret,now);
  assert.equal(result.task.status,'completed');
  assert.ok(!JSON.stringify(store.docs.get(TASKS+'/'+ledgerId(a))).includes('Blender'));
});

test('feature route stays disabled until explicitly enabled',async()=>{
  const {registerTaskHandoff}=await import('../api/taskHandoff.js');
  const routes={};
  const app={post:(path,auth,json,fn)=>{routes[path]=fn;}};
  registerTaskHandoff(app,()=>{},()=>{},null,{ATHENA_DEVICE_REGISTRY:'true'});
  let status;
  for(const path of ['/api/client/tasks','/api/client/android/tasks']){
    await routes[path]({},{sendStatus:(n)=>{status=n;}});
    assert.equal(status,403);
  }
});