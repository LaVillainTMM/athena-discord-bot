import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {newDevice} from '../api/deviceRegistryPolicy.js';
import {touchDevice,registerDeviceSessions} from '../api/rememberedDevice.js';
const key='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);
const owner='1'.repeat(18),client='2'.repeat(18),hash='c'.repeat(64);
function fixture(){
  let d=newDevice({id:'a'.repeat(24),digest:createHash('sha256').update(key).digest('hex'),owner,
    platform:'windows',profile:'desktop',label:'PC'});
  const ref={};
  const db={collection:()=>({doc:()=>ref}),runTransaction:async fn=>fn({
    get:async()=>({data:()=>d}),update:(_,patch)=>{d={...d,...patch};}
  })};
  return {db,a:{owner,identity:'uid',device:d},
    record:()=>d,revoke:()=>{d.status='revoked';}};
}
test('hardware metadata requires exact enrolled credential and is not a password',async()=>{
  const f=fixture();
  assert.equal(await touchDevice(f.db,f.a,'invalid',hash),null);
  assert.ok(await touchDevice(f.db,f.a,key,hash));
  assert.equal(f.record().hardwareFingerprint,hash);
  assert.equal(await touchDevice(f.db,f.a,key,'d'.repeat(64)),null);
  f.revoke();
  assert.equal(await touchDevice(f.db,f.a,key,hash),null);
});
test('refresh requires live device, verifies Discord owner and returns rotated grant only',async()=>{
  const f=fixture();
  let handler,discordOwner=owner,calls=0;
  registerDeviceSessions({post:(_p,_a,_j,h)=>handler=h},null,()=>null,f.db,
    {ATHENA_DEVICE_REGISTRY:'true',ATHENA_DESKTOP_CLIENT_ID:client,ATHENA_DESKTOP_CLIENT_SECRET:'mock'},
    async url=>({ok:true,json:async()=>{
      calls++;
      return url.endsWith('/token')?{access_token:'access-token-2',refresh_token:'refresh-token-2'}:
      {application:{id:client},user:{id:discordOwner},scopes:['identify'],expires:new Date(Date.now()+3600000).toISOString()};
    }}));
  const run=(a,body)=>new Promise(resolve=>handler({athenaClient:a,body,get:()=> 'Bearer '+key},{
    sendStatus:code=>resolve({code}),json:data=>resolve({code:200,data})
  }));
  const b={action:'refresh',refreshToken:'refresh-token-1',hardwareFingerprint:hash};
  assert.equal((await run({...f.a,device:null},b)).code,403);
  assert.equal(calls,0);
  assert.equal((await run(f.a,b)).data.refreshToken,'refresh-token-2');
  assert.equal(f.record().refreshToken,undefined);
  discordOwner='3'.repeat(18);
  assert.equal((await run(f.a,b)).code,403);
  f.revoke();
  assert.equal((await run(f.a,b)).code,403);
});
