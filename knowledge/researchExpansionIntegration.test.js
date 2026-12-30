import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { BREADTH_TOPICS } from "./breadthExpansionPolicy.js";
const root=fileURLToPath(new URL("../",import.meta.url));
async function harness(work) {
 const dir=await mkdtemp(join(tmpdir(),"athena-research-test-"));
 const realFetch=globalThis.fetch, realNow=Date.now, oldKey=process.env.ATHENA_BRAVE_SEARCH_API_KEY, oldDiscovery=process.env.ATHENA_SOURCE_DISCOVERY;
 let now=1796820000000; Date.now=()=>now;
 try {
  await mkdir(join(dir,"knowledge"));await mkdir(join(dir,"lib"));
  await writeFile(join(dir,"package.json"),' {"type":"module"} ');
  for(const f of ["lib/researchControl.js","lib/fetchFact.js","knowledge/sourceDiscovery.js","knowledge/officialStatistics.js","knowledge/sourceDiscoveryPolicy.js","knowledge/eventEvidencePolicy.js","knowledge/breadthExpansionPolicy.js"]) await copyFile(join(root,f),join(dir,f));
  await writeFile(join(dir,"firebase.js"),`export const state=new Map(); export const firestore={collection(name){return {doc(id){return {path:name+'/'+id}}}},async getAll(...refs){return refs.map(ref=>({data:()=>state.get(ref.path)}))},async runTransaction(work){return work({async get(ref){return {data:()=>state.get(ref.path)}},set(ref,value,options){state.set(ref.path,options?.merge?{...state.get(ref.path),...value}:value)},update(ref,value){state.set(ref.path,{...state.get(ref.path),...value})}})}};`);
  await writeFile(join(dir,"lib/knowledgeGapAnalyzer.js"),"export async function researchTargets(){return {discovered:0}};");
  await writeFile(join(dir,"lib/knowledgeUpdater.js"),"export const stored=[]; export async function storeKnowledgeResult(record){stored.push(record);return 'stored'};");
  const load=path=>import(pathToFileURL(join(dir,path)).href);
  const {state}=await load("firebase.js");
  const {stored}=await load("lib/knowledgeUpdater.js");
  const control=await load("lib/researchControl.js");
  const seedDaily=()=>{for(const topic of BREADTH_TOPICS) state.set("athena_research_jobs/breadth_"+topic.replace(/ /g,"_"),{lastSuccessAt:now});state.set("athena_research_jobs/breadth_space_news",{lastSuccessAt:now});};
  delete process.env.ATHENA_BRAVE_SEARCH_API_KEY;
  await work({load,state,stored,control,seedDaily,advance:ms=>{now+=ms}});
 } finally {
  globalThis.fetch=realFetch;Date.now=realNow;
  if(oldKey===undefined)delete process.env.ATHENA_BRAVE_SEARCH_API_KEY;else process.env.ATHENA_BRAVE_SEARCH_API_KEY=oldKey;
  if(oldDiscovery===undefined)delete process.env.ATHENA_SOURCE_DISCOVERY;else process.env.ATHENA_SOURCE_DISCOVERY=oldDiscovery;
  await rm(dir,{recursive:true,force:true});
 }
}
test("direct search lanes reserve interactive capacity and limit retries",()=>harness(async({control,advance})=>{

  const work=async()=>({ok:true});

  assert.equal(
    (await control.runDirectWebJob('background',work)).status,
    'completed'
  );

  assert.equal(
    (await control.runDirectWebJob('interactive',work)).status,
    'completed'
  );

  advance(control.HOUR+1);

  assert.equal(
    (await control.runDirectWebJob('background',work)).status,
    'recent'
  );

  assert.equal(
    (await control.runDirectWebJob('interactive',work)).status,
    'recent'
  );

  advance(control.HOUR);

  await assert.rejects(
    control.runDirectWebJob('interactive',async()=>{
      throw Error('offline');
    })
  );

  advance(control.HOUR+1);

  assert.equal(
    (await control.runDirectWebJob('interactive',work)).status,
    'retry_wait'
  );

  assert.equal(
    (await control.runDirectWebJob('background',work)).status,
    'completed'
  );
}));

test("provider cooldown spans different queries and preserves URL ledger",()=>harness(async({control,state,advance})=>{

  let calls=0;

  globalThis.fetch=async()=>{

    calls++;

    return new Response('slow down',{
      status:429,
      headers:{'Retry-After':'3600'}
    });
  };

  const base=
    'https://api.search.brave.com/res/v1/web/search?q=';

  const first=await control.researchFetch(base+'a');

  await first.body.cancel();

  await assert.rejects(
    control.researchFetch(base+'b'),
    {code:'PROVIDER_COOLDOWN'}
  );

  assert.equal(calls,1);

  assert.equal(
    [...state.keys()].filter(k=>
      k.startsWith('athena_research_url_attempts/')
    ).length,
    1
  );

  advance(control.HOUR+1);

  globalThis.fetch=async()=>{

    calls++;
    return new Response('ok');
  };

  await control.researchFetch(base+'b');

  assert.equal(calls,2);

  await control.researchFetch(
    'https://news.google.com/rss/search?q=a'
  );

  assert.equal(calls,3);
}));

test("provider diagnostics classify errors and gap quiet passes back off",()=>harness(async({control})=>{

  const now=Date.now();

  assert.equal(
    control.providerBlockedUntil(429,'3600',now),
    now+control.HOUR
  );

  assert.equal(
    control.providerBlockedUntil(403,null,now),
    now+control.DAY
  );

  assert.equal(
    control.providerBlockedUntil(200,null,now),
    0
  );

  assert.equal(
    control.researchFailureCode({
      status:429,
      message:'secret'
    }),
    'http_429'
  );

  assert.equal(
    control.researchFailureCode({
      code:'secret'
    }),
    'unavailable'
  );

  assert.deepEqual(
    control.gapRetryPlan(2,0,false),
    {quietPasses:3,delay:3*control.DAY}
  );

  assert.deepEqual(
    control.gapRetryPlan(3,1,false),
    {quietPasses:0,delay:control.DAY}
  );

  assert.equal(
    control.gapRetryPlan(3,0,true).delay,
    control.HOUR
  );
}));

test("Google News pacing and escalating persistent cooldown",()=>
harness(async({control,state,advance})=>{

  let calls=0;

  globalThis.fetch=async()=>{
    calls++;
    return new Response("ok");
  };

  const url="https://news.google.com/rss/search?q=";

  await control.researchFetch(url+"a");

  await assert.rejects(
    control.researchFetch(url+"b"),
    {code:"PROVIDER_PACED"}
  );

  assert.equal(calls,1);

  advance(5500);

  globalThis.fetch=async()=>{
    calls++;
    return new Response("limited",{status:429});
  };

  await control.researchFetch(url+"b");

  await assert.rejects(
    control.researchFetch(url+"c"),
    {code:"PROVIDER_COOLDOWN"}
  );

  advance(900001);

  await control.researchFetch(url+"c");

  const row=state.get(
    "athena_research_provider_state/google_news_rss"
  );

  assert.equal(row.rateLimitStrikes,2);
  assert.equal(row.blockedUntil-Date.now(),1800000);
  assert.equal(calls,3);
}));

const json=data=>new Response(JSON.stringify(data),{status:200,headers:{"Content-Type":"application/json"}});
const paper={title:["Synthetic transport safety paper"],publisher:"Synthetic publisher",DOI:"10.1234/synthetic",published:{"date-parts":[[2024]]},type:"journal-article"};
test("persistent source ledger enforces two attempts across normalized tracking URLs",()=>harness(async({control,load,advance})=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return new Response("ok")};
 const url="https://www.nhtsa.gov/report";
 await control.researchFetch(url+"?utm_source=x");await control.researchFetch(url+"?utm_source=y");
 await assert.rejects(control.researchFetch(url),{code:"SOURCE_LIMIT"});assert.equal(calls,2);
 advance(control.DAY+1);await control.researchFetch(url);assert.equal(calls,3);
}));
test("regional provider refusal persists cooldown without falsely completing the sweep",()=>harness(async({control,state,advance})=>{
 let visits=0;const regions=[{name:"A"},{name:"B"}];
 await assert.rejects(control.regionalSweep("regional_history",7*control.DAY,regions,async()=>{visits++;throw Object.assign(Error("Forbidden"),{status:403})}),/incomplete/);
 const row=state.get("athena_research_jobs/regional_history");assert.equal(row.lastSuccessAt,undefined);assert(row.checkpoint.blockedUntil>Date.now());assert.equal(visits,1);
 advance(control.HOUR+1);assert.equal((await control.regionalSweep("regional_history",7*control.DAY,regions,async()=>{visits++})).status,"provider_cooldown");assert.equal(visits,1);
 advance(control.DAY);assert.equal((await control.regionalSweep("regional_history",7*control.DAY,regions,async()=>{visits++})).status,"completed");assert.equal(visits,3);
}));
test("exhausted daily acquisition expands to a distinct page and persists next topic",()=>harness(async({load,seedDaily,control,advance,state,stored})=>{
 seedDaily();const calls=[];globalThis.fetch=async u=>{calls.push(new URL(u));return json({message:{items:[paper]}})};
 const {fetchFact}=await load("lib/fetchFact.js");assert.equal((await fetchFact()).learningStatus,"stored");assert.equal(calls.length,1);assert.equal(calls[0].searchParams.get("offset"),"5");assert.equal(calls[0].searchParams.get("query.bibliographic"),"mathematics");assert.match(stored[0].body,/not verified claims/);
 assert.equal(state.get("athena_research_jobs/breadth_expansion_v1").checkpoint.index,1);
 assert.equal((await fetchFact()).learningStatus,"scheduled_wait");assert.equal(calls.length,1);
 advance(control.HOUR+1);assert.equal((await fetchFact()).learningStatus,"stored");assert.equal(calls[1].searchParams.get("query.bibliographic"),"agriculture");
}));
test("optional direct public source discovery survives scholarly provider failure",()=>harness(async({load,seedDaily,stored})=>{
 seedDaily();process.env.ATHENA_BRAVE_SEARCH_API_KEY="test-only";globalThis.fetch=async u=>new URL(u).hostname==="api.crossref.org"?new Response("unavailable",{status:503}):json({web:{results:[{title:"Synthetic official report",url:"https://www.nhtsa.gov/report"},{title:"Unapproved host",url:"https://bad.example/report"}]}});
 const {fetchFact}=await load("lib/fetchFact.js");assert.equal((await fetchFact()).learningStatus,"stored");assert.equal(stored.length,1);assert.equal(stored[0].source,"https://www.nhtsa.gov/report");assert.match(stored[0].body,/not verified claims/);
}));
test("failed expansion advances cursor without recording successful research",()=>harness(async({load,seedDaily,state})=>{
 seedDaily();globalThis.fetch=async()=>new Response("unavailable",{status:503});const {fetchFact}=await load("lib/fetchFact.js");await assert.rejects(fetchFact(),/Research HTTP 503/);
 const row=state.get("athena_research_jobs/breadth_expansion_v1");assert.equal(row.lastSuccessAt,undefined);assert.equal(row.checkpoint.index,1);
}));
test("authorized discovery interleaves primary web leads and scholarly candidates",()=>harness(async({load})=>{
 process.env.ATHENA_BRAVE_SEARCH_API_KEY="test-only";process.env.ATHENA_SOURCE_DISCOVERY="true";
 globalThis.fetch=async u=>new URL(u).hostname==="api.crossref.org"?json({message:{items:[paper,{...paper,DOI:"10.1234/second",title:["Second paper"]}]}}):json({web:{results:[{title:"Synthetic Idaho police report",url:"https://isp.idaho.gov/report"},{title:"Synthetic recall report",url:"https://www.nhtsa.gov/report"}]}});
 const {discoverResearchSources}=await load("knowledge/sourceDiscovery.js");const v=await discoverResearchSources({topic:"Idaho crash",subject:"Unclassified",status:"pending",origin:"authorized_manual",knowledgeScope:"general",maxSources:4});
 assert.deepEqual(v.sources.map(s=>s.provider),["public_web","crossref","public_web","crossref"]);assert(v.sources.every(s=>!s.verified&&!s.sourceInspected&&!s.sharedRetrievalAllowed));
}));

test("availability skips exhausted shared ledger keys without consuming an attempt",()=>harness(async({control,advance})=>{
 let calls=0;
 globalThis.fetch=async()=>{calls++;return new Response("ok")};
 const url="https://www.nhtsa.gov/report", other="https://isp.idaho.gov/report";
 await control.researchFetch(url);
 await control.researchFetch(url);
 assert.deepEqual(await control.availableResearchURLs([url,url+"?utm_source=test",other]),[other]);
 assert.equal(calls,2);
 await control.researchFetch(other);
 await control.researchFetch(other);
 await assert.rejects(control.researchFetch(other),{code:"SOURCE_LIMIT"});
 advance(control.DAY+1);
 assert.deepEqual(await control.availableResearchURLs([url,other]),[url,other]);
 assert.equal(calls,4);
}));


test('regional news skips active provider cooldown before visiting regions',()=>harness(async({control,state,advance})=>{

  let visits=0;

  const regions=[
    {name:'A'},
    {name:'B'}
  ];

  state.set(
    'athena_research_provider_state/google_news_rss',
    {
      blockedUntil:Date.now()+control.HOUR
    }
  );

  const visit=async()=>{visits++};

  assert.equal(
    (await control.regionalSweep(
      'regional_news',
      control.DAY,
      regions,
      visit
    )).status,
    'provider_cooldown'
  );

  assert.equal(visits,0);

  assert.equal(
    state.has('athena_research_jobs/regional_news'),
    false
  );

  advance(control.HOUR+1);

  assert.equal(
    (await control.regionalSweep(
      'regional_news',
      control.DAY,
      regions,
      visit
    )).status,
    'completed'
  );

  assert.equal(visits,2);
}));

test('regional sweep stops mid-run on provider cooldown and resumes checkpoint',()=>harness(async({control,state,advance})=>{

  const visits=[];

  const regions=['A','B','C'].map(
    name=>({name})
  );

  await assert.rejects(
    control.regionalSweep(
      'regional_news',
      control.DAY,
      regions,
      async r=>{

        visits.push(r.name);

        if(r.name==='B')
          throw Object.assign(
            Error('cooldown'),
            {code:'PROVIDER_COOLDOWN'}
          );
      }
    ),
    /incomplete/
  );

  assert.deepEqual(
    visits,['A','B']
  );

  const job=state.get(
    'athena_research_jobs/regional_news'
  );

  assert.equal(
    job.lastSuccessAt,
    undefined
  );

  assert.deepEqual(
    job.checkpoint.regions,
    ['A']
  );

  advance(control.HOUR+1);

  assert.equal(
    (await control.regionalSweep(
      'regional_news',
      control.DAY,
      regions,
      async r=>visits.push(r.name)
    )).status,
    'completed'
  );

  assert.deepEqual(
    visits,
    ['A','B','B','C']
  );
}));


test('regional deep payment failure pauses remaining regions and preserves completed checkpoint',()=>harness(async({control,state,advance})=>{

  const regions=['A','B','C'].map(name=>({name}));

  const visits=[];

  await assert.rejects(

    control.regionalSweep(
      'regional_deep',
      3*control.DAY,
      regions,
      async r=>{

        visits.push(r.name);

        if(r.name==='B')
          throw Object.assign(
            Error('payment'),
            {status:402}
          );
      }
    ),

    /incomplete/
  );

  assert.deepEqual(visits,['A','B']);

  assert.deepEqual(
    state.get('athena_research_jobs/regional_deep').checkpoint.regions,
    ['A']
  );

  assert.equal(

    (await control.regionalSweep(
      'regional_deep',
      3*control.DAY,
      regions,
      async r=>visits.push(r.name)
    )).status,

    'provider_cooldown'
  );

  advance(control.HOUR+1);

  assert.equal(
    (await control.regionalSweep(
      'regional_deep',
      3*control.DAY,
      regions,
      async r=>visits.push(r.name)
    )).status,
    'provider_cooldown'
  );

  assert.equal(
    state.get('athena_research_jobs/regional_deep')
      .checkpoint.blockedReason,
    'payment_required'
  );

  advance(control.DAY);

  assert.equal(

    (await control.regionalSweep(
      'regional_deep',
      3*control.DAY,
      regions,
      async r=>visits.push(r.name)
    )).status,

    'completed'
  );

  assert.deepEqual(
    visits,
    ['A','B','B','C']
  );
}));
