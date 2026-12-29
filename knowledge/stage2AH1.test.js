
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {timingSafeEqual} from 'node:crypto';

import {
  COLLECTION,
  TTL,
  parseDeviceToken,
  newDevice,
  authenticateRegisteredDevice
} from '../api/deviceRegistryPolicy.js';

const owner='123456789012345678';

const token=
  'athena_registered_'
  +'a'.repeat(24)
  +'.'
  +'b'.repeat(64);

const parsed=parseDeviceToken(token);

const make=(
  platform='windows',
  profile='desktop'
)=>newDevice({

  ...parsed,
  owner,
  platform,
  profile,
  label:'PC'

},100);

test('registered token is hashed; metadata scopes and expiration are bounded',()=>{

  const d=make();

  assert.equal(d.expiresAt,100+TTL);

  assert.ok(
    !JSON.stringify(d).includes(token)
  );

  assert.equal(
    parseDeviceToken(token+'x'),
    null
  );

  assert.throws(
    ()=>make('xbox','desktop')
  );

  assert.deepEqual(
    make('android','chat').scopes,
    ['owner_chat']
  );
});

test('registered device rejects mismatched secret, owner, expiry, revocation and altered scopes',async()=>{

  const d=make();

  const check=(
    x,t=token,o=owner,n=101
  )=>authenticateRegisteredDevice(
    t,o,async()=>x,n
  );

  assert.equal(
    (await check(d)).id,
    parsed.id
  );

  assert.equal(
    await check(d,token.slice(0,-1)+'c'),
    null
  );

  assert.equal(
    await check(d,token,'987654321098765432'),
    null
  );

  assert.equal(
    await check(d,token,owner,d.expiresAt),
    null
  );

  assert.equal(
    await check({...d,status:'revoked'}),
    null
  );

  assert.equal(
    await check({...d,scopes:['owner_chat']}),
    null
  );

  assert.equal(
    await check(null),
    null
  );
});

function fixture(
  profile='identity',
  env={}
){

  const src=readFileSync(
    new URL('../api/server.js',import.meta.url),
    'utf8'
  );

  const routes=new Map();

  const app={
    get:(p,...h)=>routes.set(p,h),
    post:(p,...h)=>routes.set(p,h)
  };

  let d=newDevice({

    ...parsed,
    owner,
    platform:'windows',
    profile,
    label:'PC'

  },Date.now());

  const key='athena_device_'+'c'.repeat(64);

  const sandbox={

    app,
    COLLECTION,
    authenticateRegisteredDevice,
    timingSafeEqual,
    Buffer,
    Date,

    process:{
      env:{
        ATHENA_DESKTOP_OWNER_ID:owner,
        ATHENA_DESKTOP_DEVICE_KEY:key,
        ATHENA_DEVICE_REGISTRY:'true',
        ...env
      }
    },

    getAthenaUserIdForDiscordId:
      async()=> 'same-owner',

    firestore:{
      collection:()=>({
        doc:()=>({
          get:async()=>({
            data:()=>d
          })
        })
      })
    },

    express:{
      json:()=> (req,res,next)=>next()
    },

    deviceCommand:()=>null,
    desktopAction:()=> 'open_blender'
  };

  runInNewContext(

    src.slice(
      src.indexOf('function registerClientRoutes(app)'),
      src.indexOf('export function startAthenaAPI()')
    )+'\nregisterClientRoutes(app);',

    sandbox
  );

  return {

    revoke:()=>{
      d={...d,status:'revoked'};
    },

    key,

    request:async(path,t=token,fullSystem=true)=>{

      const req={

        get:()=> 'Bearer '+t,

        body:{
          text:'open blender',
          fullSystem
        }
      };

      const res={

        code:200,

        set(){},

        sendStatus(n){
          this.code=n;
          return this;
        },

        json(x){
          this.data=x;
          return this;
        }
      };

      const handlers=routes.get(
        '/api/client/'+path
      );

      const next=(i)=>()=>
        handlers[i](req,res,next(i+1));

      await next(0)();

      return res;
    }
  };
}

test('registry route maps same owner, denies private routes for identity profile, revokes on next request',async()=>{

  const r=fixture();

  const me=await r.request('me');

  assert.equal(
    me.data.athenaUserId,
    'same-owner'
  );

  assert.equal(
    me.data.device.id,
    parsed.id
  );

  assert.equal(
    me.data.device.digest,
    undefined
  );

  assert.equal(
    (await r.request('chat')).code,
    403
  );

  assert.equal(
    (await r.request('evidence')).code,
    403
  );

  r.revoke();

  assert.equal(
    (await r.request('me')).code,
    403
  );
});

test('chat profile cannot issue desktop actions; desktop profile can',async()=>{

  assert.equal(
    (await fixture('chat').request('chat')).code,
    403
  );

  assert.equal(
    (await fixture('desktop').request('chat')).data.action,
    'open_blender'
  );
  assert.equal(
    (await fixture('desktop').request('chat',token,false)).data.action,
    'open_blender'
  );
  assert.equal(
    (await fixture('chat').request('chat',token,false)).code,
    403
  );
});

test('legacy migration defaults to compatibility; explicit restriction and registry switch fail closed',async()=>{

  const r=fixture();

  assert.equal(
    (await r.request('me',r.key)).data.device,
    null
  );

  const locked=fixture(
    'identity',
    {ATHENA_REQUIRE_REGISTERED_DEVICE:'true'}
  );

  assert.equal(
    (await locked.request('me',locked.key)).code,
    403
  );

  assert.equal(
    (await locked.request('me')).code,
    200
  );

  assert.equal(
    (await fixture(
      'identity',
      {ATHENA_DEVICE_REGISTRY:'false'}
    ).request('me')).code,
    403
  );
});
