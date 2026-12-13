import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {timingSafeEqual} from 'node:crypto';

import {
  COLLECTION,newDevice,parseDeviceToken,
  authenticateRegisteredDevice
} from '../api/deviceRegistryPolicy.js';

import {
  resourceURL,resourceRequest,resourceLeads,
  searchCreative,readCreative
} from './creativeResourcePolicy.js';

const manual='https://docs.blender.org/manual/en/latest/modeling/meshes/index.html';
const asset='https://polyhaven.com/a/fabric_01';

const rows=[
  {url:asset,title:'Fabric'},
  {url:manual,title:'<b>Mesh</b>',description:'Example'},
  {url:manual,title:'Duplicate'},
  {url:'https://evil.example/installer.exe',title:'Install'}
];

const runJob=async work=>({
  status:'completed',
  result:await work()
});

test('exact catalog and manual URLs only',()=>{

  assert.equal(resourceURL(manual).kind,'manual');

  assert.equal(
    resourceURL('https://ambientcg.com/view?id=Fabric025').kind,
    'asset'
  );

  for(const url of [
    manual+'?x=1',
    manual+'\n',
    asset+'.zip',
    'https://docs.blender.org.evil.example/manual/en/latest/a.html',
    'https://docs.blender.org/manual/en/latest/../a.html',
    'http://polyhaven.com/a/fabric',
    'https://ambientcg.com/view?id=a&x=2'
  ]) assert.equal(resourceURL(url),null);
});

test('explicit consent and public topic only',()=>{

  assert.throws(()=>resourceRequest({
    action:'search',query:'fabric'
  }));

  assert.throws(()=>resourceRequest({
    action:'search',query:'C:\\secret',consent:true
  }));

  assert.throws(()=>resourceRequest({
    action:'read',url:asset,query:'fabric',consent:true
  }));

  assert.equal(resourceRequest({
    action:'read',url:manual,query:'fabric',consent:true
  }).url,manual);
});

test('leads filtered deduplicated and manuals first',()=>{

  const result=resourceLeads({
    web:{results:rows}
  });

  assert.deepEqual(result.map(x=>x.url),[manual,asset]);
  assert.equal(result[0].title,'Mesh');
});

test('search fixed endpoint, job limit honored',async()=>{

  let calls=0;

  const fetchJSON=async url=>{
    calls++;
    assert.equal(url.hostname,'api.search.brave.com');
    assert.equal(url.searchParams.get('safesearch'),'strict');
    return {web:{results:rows}};
  };

  assert.equal((await searchCreative('fabric',{
    fetchJSON,
    runJob:async()=>({status:'recent'})
  })).leads.length,0);

  assert.equal(calls,0);

  assert.equal((await searchCreative('fabric',{
    fetchJSON,runJob
  })).leads.length,2);

  assert.equal(calls,1);
});

test('manual read extracts bounded text and rejects asset URLs/non-HTML/oversize',async()=>{

  const deps={
    runJob,

    fetchPage:async(url,opts)=>{

      assert.equal(url,manual);
      assert.equal(opts.redirect,'error');

      return new Response(
        '<p>Mesh modeling</p>',
        {headers:{'content-type':'text/html'}}
      );
    },

    extract:html=>html
  };

  assert.equal(
    (await readCreative('mesh',manual,deps)).excerpt,
    'Mesh modeling'
  );

  await assert.rejects(
    readCreative('mesh',asset,deps)
  );

  await assert.rejects(
    readCreative('mesh',manual,{
      ...deps,
      fetchPage:async()=>new Response('x')
    })
  );

  await assert.rejects(
    readCreative('mesh',manual,{
      ...deps,
      fetchPage:async()=>new Response(
        'x'.repeat(750001),
        {headers:{'content-type':'text/html'}}
      )
    })
  );
});

test('resource endpoint requires registered desktop, matching OAuth owner and consent',async()=>{

  const owner='123456789012345678';
  const client='987654321098765432';

  const device='athena_registered_'+'a'.repeat(24)+'.'+'b'.repeat(64);
  const legacy='athena_device_'+'c'.repeat(64);
  const oauth='discord-valid-token';

  const entry=newDevice({
    ...parseDeviceToken(device),
    owner,
    platform:'windows',
    profile:'desktop',
    label:'PC'
  });

  const routes=new Map();

  let searchCalls=0;

  const sandbox={

    app:{
      get:(p,...h)=>routes.set(p,h),
      post:(p,...h)=>routes.set(p,h)
    },

    COLLECTION,
    authenticateRegisteredDevice,
    timingSafeEqual,
    Buffer,
    Date,
    AbortSignal,

    process:{env:{
      ATHENA_DESKTOP_OWNER_ID:owner,
      ATHENA_DESKTOP_CLIENT_ID:client,
      ATHENA_DESKTOP_DEVICE_KEY:legacy,
      ATHENA_DEVICE_REGISTRY:'true',
      ATHENA_BRAVE_SEARCH_API_KEY:'mock'
    }},

    getAthenaUserIdForDiscordId:
      async()=> 'same-owner',

    firestore:{
      collection:()=>({
        doc:()=>({
          get:async()=>({
            data:()=>entry
          })
        })
      })
    },

    express:{
      json:()=> (req,res,next)=>next()
    },

    fetch:async(url,opts)=>({

      ok:true,

      json:async()=>({

        application:{id:client},

        user:{
          id:opts.headers.Authorization==='Bearer '+oauth
            ?owner:'wrong'
        },

        scopes:['identify'],

        expires:new Date(Date.now()+60000).toISOString()
      })
    }),

    resourceRequest,
    searchCreative,
    readCreative,

    fetchResearchJSON:async()=>{
      searchCalls++;
      return {web:{results:rows}};
    },

    runDirectWebJob:async(lane,work)=>{
      assert.equal(lane,'interactive');
      return runJob(work);
    },

    researchFailureCode:()=> 'unavailable'
  };

  const src=readFileSync(
    new URL('../api/server.js',import.meta.url),
    'utf8'
  );

  runInNewContext(

    src.slice(
      src.indexOf('function registerClientRoutes(app)'),
      src.indexOf('export function startAthenaAPI()')
    )+'\nregisterClientRoutes(app);',

    sandbox
  );

  const request=(token,body)=>new Promise((resolve,reject)=>{

    const req={
      get:()=> 'Bearer '+token,
      body
    };

    const res={

      set(){},

      sendStatus(code){
        resolve({code});
        return this;
      },

      json(data){
        resolve({code:200,data});
        return this;
      }
    };

    const handlers=routes.get('/api/client/resources');

    const next=i=>()=>
      Promise.resolve(
        handlers[i](req,res,next(i+1))
      ).catch(reject);

    next(0)();
  });

  const body={
    action:'search',
    query:'fabric',
    consent:true,
    ownerToken:oauth
  };

  assert.equal(
    (await request(legacy,body)).code,
    403
  );

  assert.equal(
    (await request(device,{
      ...body,ownerToken:'discord-wrong-token'
    })).code,
    403
  );

  assert.equal(
    (await request(device,{
      ...body,ownerToken:legacy
    })).code,
    403
  );

  assert.equal(
    (await request(device,{
      ...body,consent:false
    })).code,
    400
  );

  assert.equal(searchCalls,0);

  assert.equal(
    (await request(device,body)).data.leads.length,
    2
  );

  assert.equal(searchCalls,1);

  entry.status='revoked';

  assert.equal(
    (await request(device,body)).code,
    403
  );
});
