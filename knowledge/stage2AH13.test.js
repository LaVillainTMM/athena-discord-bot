import test from 'node:test';
import assert from 'node:assert/strict';
import {androidEnrollment} from '../api/androidEnrollment.js';
import {COLLECTION,parseDeviceToken,newDevice,authenticateRegisteredDevice,deviceScopes} from '../api/deviceRegistryPolicy.js';
import {handleTask,handleAndroidTask,eligible,parseAndroidTask} from '../api/taskHandoff.js';
import {deviceCommand,matchDevice} from '../api/deviceCommands.js';
const owner='123456789012345678',other='987654321098765432',now=1000;
const a={owner,identity:'owner',authKind:'discord'}, secret='f'.repeat(64);
const token='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);
const m=parseDeviceToken(token),pc='c'.repeat(24),req={action:'pair_android',...m,label:'Phone'};
const env={ATHENA_DEVICE_REGISTRY:'true',ATHENA_ANDROID_ENABLED:'true'};
const create={action:'create',requestId:'1'.repeat(24),target:m.id,kind:'application_launch',app:'OneNote',consent:true};
const code=n=>e=>e.code===n;
function store(){
  const docs=new Map([[COLLECTION+'/'+pc,newDevice({id:pc,digest:'c'.repeat(64),owner,platform:'windows',profile:'desktop',label:'PC'},now)]]);
  const db={docs,collection(name){return {doc:id=>({path:name+'/'+id}),where:(k,op,v)=>({limit:n=>({get:async()=>query(name,k,v,n),query:()=>query(name,k,v,n)})})}}};
  function query(name,k,v,n){const rows=[...docs.entries()].filter(([p,d])=>p.startsWith(name+'/')&&d[k]===v).slice(0,n).map(([,d])=>({data:()=>d}));return {size:rows.length,docs:rows};}
  db.runTransaction=async fn=>{
    const writes=[];
    const tx={get:async r=>r.query?r.query():{exists:docs.has(r.path),data:()=>docs.get(r.path)},set:(r,v)=>writes.push([r.path,v]),create:(r,v)=>writes.push([r.path,v]),update:(r,v)=>writes.push([r.path,{...docs.get(r.path),...v}])};
    const val=await fn(tx);for(const [p,d] of writes)docs.set(p,d);return val;
  };
  return db;
}
async function paired(){
  const db=store();
  assert.match(await androidEnrollment(db,owner,req,env,now),/registered/);
  const d=await authenticateRegisteredDevice(token,owner,async()=>db.docs.get(COLLECTION+'/'+m.id),now);
  assert.equal(d.profile,'mobile');
  return {db,account:{owner,identity:a.identity,device:d}};
}
test('pairing stores only hash and mobile scopes, owner binding and revocation',async()=>{
  const {db}=await paired();
  assert.notDeepEqual(deviceScopes('android','mobile'),deviceScopes('windows','desktop'));
  assert.ok(!JSON.stringify(db.docs.get(COLLECTION+'/'+m.id)).includes(token));
  assert.match(await androidEnrollment(db,other,req,env,now),/rejected/);
  assert.match(await androidEnrollment(db,other,{action:'revoke_android',id:m.id},env,now),/No matching/);
  assert.match(await androidEnrollment(db,owner,{action:'revoke_android',id:m.id},env,now),/revoked/);
  assert.equal(await authenticateRegisteredDevice(token,owner,async()=>db.docs.get(COLLECTION+'/'+m.id),now),null);
  assert.match(await androidEnrollment(db,owner,req,env,now),/rejected/);
});
test('flag disables mobile only, aliases identify exact platform',async()=>{
  const {db}=await paired();
  const rows=(await handleTask(db,a,{action:'devices'},secret,now,true)).devices;
  assert.equal(matchDevice(rows,'my phone').target,m.id);
  assert.equal(matchDevice(rows,'my desktop').target,pc);
  assert.equal((await handleTask(db,a,{action:'devices'},secret,now,false)).devices.length,1);
  await assert.rejects(handleTask(db,a,create,secret,now,false),code(403));
  await assert.rejects(handleTask(db,a,{...create,kind:'blender_plan',app:null},secret,now,true),code(403));
  assert.equal(deviceCommand('Athena pair android '+m.id+' '+m.digest+' Phone').action,'pair_android');
});
test('device can only list and claim its own approved tasks, with verified outcome',async()=>{
  const {db,account}=await paired();
  await handleTask(db,a,create,secret,now,true);
  const otherJob={...create,requestId:'2'.repeat(24),target:pc};
  await handleTask(db,a,otherJob,secret,now,true);
  const call=b=>handleAndroidTask(db,account,b,secret,now);
  assert.equal((await call({action:'list'})).tasks.length,1);
  await assert.rejects(call({action:'claim',id:otherJob.requestId,consent:true}),code(403));
  await assert.rejects(call(create),code(400));
  await assert.rejects(call({action:'claim',id:create.requestId,consent:false}),code(400));
  const claim=await call({action:'claim',id:create.requestId,consent:true});
  assert.equal(claim.task.status,'claimed');
  await assert.rejects(call({action:'claim',id:create.requestId,consent:true}),code(409));
  const result=await call({action:'finish',id:create.requestId,claim:claim.claim,outcome:{status:'launch_requested'}});
  assert.equal(result.task.status,'completed');
  assert.equal(result.task.outcome.status,'launch_requested');
  await androidEnrollment(db,owner,{action:'revoke_android',id:m.id},env,now);
  await assert.rejects(call({action:'list'}),code(403));
});
