import test from 'node:test';
import assert from 'node:assert/strict';

import {
  personalFields,deviceView,profileView,
  enrollmentRecord,sameEnrollment
} from '../api/desktopProfilePolicy.js';

import {
  gapPrivacyExclusion,publicGapSeed,gapReviewSources
} from './sourceDiscoveryPolicy.js';

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const owner='123456789012345678';
const client='987654321098765432';

const payload={
  consent:true,
  id:'a'.repeat(24),
  digest:'b'.repeat(64),
  label:'PC'
};

test('profile fields are explicit, editable, and cannot change identity or authorization',()=>{

  assert.deepEqual(
    personalFields({preferredName:' Test ',city:null}),
    {preferredName:'Test',city:null}
  );

  for(const b of [
    {owner:'wrong'},
    {firstName:'x\ny'},
    {city:123},
    {preferredName:''}
  ]) assert.throws(()=>personalFields(b));
});

test('enrollment requires exact consent, is owner-bound and cannot revive revoked credentials',()=>{

  const d=enrollmentRecord(payload,owner,100);

  assert.equal(d.owner,owner);
  assert.equal(d.profile,'desktop');

  assert.equal(sameEnrollment(d,d,101),true);

  assert.equal(
    sameEnrollment({...d,status:'revoked'},d,101),
    false
  );

  assert.equal(sameEnrollment(d,d,d.expiresAt),false);

  assert.throws(()=>enrollmentRecord({...payload,owner:'other'},owner));

  assert.throws(()=>enrollmentRecord({...payload,consent:false},owner));
});

test('profile projects safe fields and omits credential hashes',()=>{

  const d=enrollmentRecord(payload,owner,100);

  const v=deviceView(d,101);

  const p=profileView(
    {
      identity:'uid',
      owner,
      discordUsername:'test',
      name:'Test'
    },
    {
      firstName:'A',
      privateNote:'secret',
      linkedDevices:[{deviceId:'mobile',token:'secret'}]
    },
    [v],null
  );

  assert.equal(p.firstName,'A');
  assert.equal(p.lastName,null);
  assert.equal(p.currentDevice,null);

  assert.ok(!JSON.stringify(p).includes('secret'));
  assert.ok(!JSON.stringify(p).includes(payload.digest));
});

test('private and user-associated records excluded from public seeds and lead reuse',()=>{

  const r={
    platform:'athena_autonomous',
    user_id:null,
    knowledgeScope:'unclassified',
    verified:false,
    sharedRetrievalAllowed:false,
    verificationStatus:'pending',
    source:'https://isp.idaho.gov/report',
    title:'Example public topic'
  };

  assert.equal(gapPrivacyExclusion(r),null);

  assert.ok(publicGapSeed(r,'auto_'+'a'.repeat(64)));

  for(const update of [
    {knowledgeScope:'restricted'},
    {sourceUserId:'user'},
    {user_id:'user'}
  ]){

    const changed={...r,...update};

    assert.ok(gapPrivacyExclusion(changed));

    assert.equal(
      publicGapSeed(changed,'auto_'+'a'.repeat(64)),
      null
    );

    assert.deepEqual(
      gapReviewSources(
        {topic:r.title,proposalId:'p'},
        {topic:r.title,proposalId:'p',source:r.source},
        changed
      ),[]
    );
  }
});

test('account-first OAuth config and exchange do not require a device; wrong Discord owner rejected',async()=>{

  const src=readFileSync(
    new URL('../api/server.js',import.meta.url),'utf8'
  );

  const routes=new Map();

  let discordOwner=owner;

  const sandbox={

    app:{
      get:(p,...h)=>routes.set(p,h),
      post:(p,...h)=>routes.set(p,h)
    },

    process:{env:{
      ATHENA_DESKTOP_OWNER_ID:owner,
      ATHENA_DESKTOP_CLIENT_ID:client,
      ATHENA_DESKTOP_CLIENT_SECRET:'mock'
    }},

    express:{
      json:()=> (req,res,next)=>next()
    },

    Date:{now:()=>10000,parse:Date.parse},
    URLSearchParams,
    AbortSignal,

    fetch:async url=>({
      ok:true,
      json:async()=>url.endsWith('/token')?
        {access_token:'discord-token-valid'}:
        {
          application:{id:client},
          user:{id:discordOwner,username:'test'},
          scopes:['identify'],
          expires:new Date(20000).toISOString()
        }
    }),

    getAthenaUserIdForDiscordId:async()=> 'existing-uid'
  };

  const install=()=>runInNewContext(
    src.slice(
      src.indexOf('function registerClientRoutes(app)'),
      src.indexOf('export function startAthenaAPI()')
    )+'\nregisterClientRoutes(app);',
    sandbox
  );

  install();

  const req=(path,body)=>new Promise((resolve,reject)=>{

    const handlers=routes.get('/api/client/'+path);

    const res={
      set(){},
      sendStatus:code=>resolve({code}),
      json:data=>resolve({code:200,data})
    };

    const next=i=>()=>Promise.resolve(
      handlers[i]({body},res,next(i+1))
    ).catch(reject);

    next(0)();
  });

  assert.equal(
    (await req('login-config')).data.clientId,
    client
  );

  const body={
    code:'a'.repeat(20),
    verifier:'b'.repeat(48)
  };

  assert.equal(
    (await req('login-exchange',body)).data.accessToken,
    'discord-token-valid'
  );

  discordOwner='111111111111111111';

  install();

  assert.equal(
    (await req('login-exchange',body)).code,
    403
  );
});

test('profile and enrollment endpoints require real owner OAuth and explicit enrollment enablement',async()=>{

  const {timingSafeEqual,createHash}=await import('node:crypto');

  const {COLLECTION,authenticateRegisteredDevice}
    =await import('../api/deviceRegistryPolicy.js');

  const src=readFileSync(
    new URL('../api/server.js',import.meta.url),'utf8'
  );

  const routes=new Map();

  const legacy='athena_device_'+'c'.repeat(64);
  const oauth='discord-token-valid';

  const key='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);

  const body={
    ...payload,
    digest:createHash('sha256').update(key).digest('hex')
  };

  let core={firstName:'Test'},stored=null;

  const ref={
    get:async()=>({
      exists:Boolean(stored),
      data:()=>stored
    })
  };

  const page={
    get:async()=>({
      size:stored?1:0,
      docs:stored?[{data:()=>stored}]:[]
    })
  };

  const devices={
    doc:()=>ref,
    where:()=>({limit:()=>page})
  };

  const profile={
    get:async()=>({exists:true,data:()=>core}),
    update:async fields=>{core={...core,...fields}}
  };

  const chain={
    doc:()=>chain,
    collection:()=>chain,
    get:profile.get,
    update:profile.update
  };

  const env={
    ATHENA_DESKTOP_OWNER_ID:owner,
    ATHENA_DESKTOP_CLIENT_ID:client,
    ATHENA_DESKTOP_DEVICE_KEY:legacy,
    ATHENA_DEVICE_REGISTRY:'true'
  };

  const sandbox={

    app:{
      get:(p,...h)=>routes.set(p,h),
      post:(p,...h)=>routes.set(p,h)
    },

    process:{env},

    express:{
      json:()=> (req,res,next)=>next()
    },

    Date,AbortSignal,Buffer,timingSafeEqual,
    COLLECTION,authenticateRegisteredDevice,

    personalFields,profileView,deviceView,
    enrollmentRecord,sameEnrollment,

    getAthenaUserIdForDiscordId:async()=> 'existing-uid',

    firestore:{
      collection:n=>n===COLLECTION?devices:chain,

      runTransaction:async fn=>fn({
        get:r=>r.get(),
        create:(r,e)=>{stored=e}
      })
    },

    fetch:async(url,opts)=>({

      ok:opts.headers.Authorization==='Bearer '+oauth,

      json:async()=>({
        application:{id:client},
        user:{id:owner,username:'test'},
        scopes:['identify'],
        expires:new Date(Date.now()+60000).toISOString()
      })
    })
  };

  runInNewContext(
    src.slice(
      src.indexOf('function registerClientRoutes(app)'),
      src.indexOf('export function startAthenaAPI()')
    )+'\nregisterClientRoutes(app);',
    sandbox
  );

  const req=(path,token,body)=>new Promise((resolve,reject)=>{

    const handlers=routes.get('/api/client/'+path);

    const res={
      set(){},
      sendStatus:code=>resolve({code}),
      json:data=>resolve({code:200,data})
    };

    const request={
      body,
      get:()=> 'Bearer '+token
    };

    const next=i=>()=>Promise.resolve(
      handlers[i](request,res,next(i+1))
    ).catch(reject);

    next(0)();
  });

  assert.equal(
    (await req('profile',legacy,{action:'read'})).code,403
  );

  assert.equal(
    (await req('profile',oauth,{action:'read'})).data.athenaUserId,
    'existing-uid'
  );

  assert.equal(
    (await req('profile',oauth,{
      action:'update',fields:{athenaUserId:'bad'}
    })).code,400
  );

  assert.equal(
    (await req('profile',oauth,{
      action:'update',fields:{preferredName:'Owner'}
    })).data.preferredName,'Owner'
  );

  assert.equal((await req('enroll',oauth,body)).code,403);

  env.ATHENA_DESKTOP_SELF_ENROLL='true';

  assert.equal((await req('enroll',legacy,body)).code,403);

  assert.equal(
    (await req('enroll',oauth,{...body,consent:false})).code,400
  );

  assert.equal(
    (await req('enroll',oauth,body)).data.status,'registered'
  );

  const p=(await req('profile',oauth,{
    action:'read',deviceToken:key
  })).data;

  assert.equal(p.currentDevice.id,body.id);

  assert.ok(!JSON.stringify(p).includes(body.digest));

  stored.status='revoked';

  assert.equal((await req('enroll',oauth,body)).code,409);

  assert.equal(
    (await req('profile',oauth,{
      action:'read',deviceToken:key
    })).data.currentDevice,null
  );
});
