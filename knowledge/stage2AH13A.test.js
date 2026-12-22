import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {newDevice,parseDeviceToken,authenticateRegisteredDevice,COLLECTION} from '../api/deviceRegistryPolicy.js';
import {registerTaskHandoff} from '../api/taskHandoff.js';
import {deviceCommand,handleDeviceDM} from '../api/deviceCommands.js';

const owner='1'.repeat(18),foreign='2'.repeat(18);
const token='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);
const meta=parseDeviceToken(token),record=newDevice({...meta,owner,platform:'android',profile:'mobile',label:'Phone'});
const env={ATHENA_DESKTOP_OWNER_ID:owner,ATHENA_DEVICE_REGISTRY:'true',ATHENA_ANDROID_ENABLED:'true'};
const src=readFileSync(new URL('../api/server.js',import.meta.url),'utf8');
const response=()=>({code:200,set(){},sendStatus(n){this.code=n;return this;},json(data){this.data=data;return this;}});
test('real identity middleware admits correct Android bearer and logs denied credentials without data',async()=>{
  const routes={},logs=[];
  let current=record;
  const app={get:(path,...handlers)=>{routes[path]=handlers;},post(){}};
  runInNewContext(src.slice(src.indexOf('function registerClientRoutes(app)'),src.indexOf('export function startAthenaAPI()'))+'\nregisterClientRoutes(app);',{
    app,process:{env},COLLECTION,authenticateRegisteredDevice,
    firestore:{collection:()=>({doc:()=>({get:async()=>({data:()=>current})})})},
    getAthenaUserIdForDiscordId:async()=> 'athena-owner',
    express:{json:()=>()=>{}},console:{log:()=>{},info:(...args)=>logs.push(args.join(' '))}
  });
  const call=async(t=token)=>{
    const r=response(),req={path:'/api/client/me',get:()=> 'Bearer '+t},[auth,me]=routes[req.path];
    await auth(req,r,()=>me(req,r));return r;
  };
  assert.equal((await call()).data.device.platform,'android');
  assert.equal((await call(token.slice(0,-1)+'c')).code,403);
  assert.ok(logs.some(l=>l.includes('android_identity_verified')));
  assert.ok(logs.some(l=>l.includes('credential_or_enrollment_rejected')));
  current={...record,status:'revoked'};
  assert.equal((await call()).code,403);
  current={...record,owner:foreign};
  assert.equal((await call()).code,403);
  current=undefined;
  assert.equal((await call()).code,403);
  assert.ok(logs.some(l=>l.includes('device_not_found')));
  assert.ok(logs.every(l=>!l.includes(token)&&!l.includes(meta.digest)&&!l.includes(owner)));
});
test('Android identity survives unavailable task configuration while unauthorized callers are denied',async()=>{
  const routes={};
  const cfg={...env};
  registerTaskHandoff({post:(p,a,j,fn)=>routes[p]=fn},null,()=>null,null,cfg);
  const route=routes['/api/client/android/tasks'];
  const device=await authenticateRegisteredDevice(token,owner,async()=>record);
  const req={athenaClient:{owner,identity:'owner',device},body:{action:'list'}};
  let r=response();await route(req,r);assert.equal(r.code,503);
  cfg.ATHENA_TASK_HANDOFF_ENABLED='true';
  r=response();await route(req,r);assert.equal(r.code,503);
  r=response();await route({athenaClient:{owner,identity:'owner'}},r);assert.equal(r.code,403);
  cfg.ATHENA_ANDROID_ENABLED='false';
  r=response();await route(req,r);assert.equal(r.code,403);
});
test('private owner diagnostic reports configuration and registry without revealing credentials',async()=>{
  const db={collection:()=>({where:()=>({limit:()=>({get:async()=>({docs:[{data:()=>record}]})})})})};
  const cmd=deviceCommand('Athena android status');
  assert.equal(cmd.action,'android_status');
  const cfg={...env,ATHENA_TASK_HANDOFF_ENABLED:'true',ATHENA_TASK_HANDOFF_KEY:'c'.repeat(64)};
  const run=(who,config=cfg)=>handleDeviceDM(db,who,'123',cmd,async()=> 'identity',config);
  assert.match(await run(foreign),/not authorized/);
  const reply=await run(owner);
  assert.match(reply,/Task encryption key: configured/);
  assert.match(reply,/Phone \| active \| registry eligible/);
  assert.ok(!reply.includes(cfg.ATHENA_TASK_HANDOFF_KEY)&&!reply.includes(meta.digest));
  assert.match(await run(owner,{...cfg,ATHENA_TASK_HANDOFF_KEY:''}),/Task encryption key: missing/);
});
