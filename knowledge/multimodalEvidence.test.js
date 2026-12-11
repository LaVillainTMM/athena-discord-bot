import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { prepareEvidence, validateReport, formatReport, inspectEvidence, MAX_EVIDENCE_BYTES } from './multimodalEvidence.js';
const file = (name,mimeType,buf)=>({name,mimeType,data:Buffer.from(buf).toString('base64')});
// Header-only fixtures for format gates, not valid decodable media.
const pdf = file('report.pdf','application/pdf','%PDF-1.7\nfixture');
const jpg = file('photo.jpg','image/jpeg',Buffer.from('ffd8ff0012','hex'));
const mp4 = file('clip.mp4','video/mp4',Buffer.from('00000018667479706d703432','hex'));
const png = file('photo.png','image/png',Buffer.from('89504e470d0a1a0a0012','hex'));
const body = (files=[pdf,jpg,mp4])=>({consent:true,text:'What does this show?',files});
const raw = ()=>({observations:[{sourceId:'E1',kind:'reported',locator:'page 1',detail:'Report describes an event.'},{sourceId:'E2',kind:'observed',locator:'center',detail:'Object visible.'},{sourceId:'E3',kind:'observed',locator:'00:02',detail:'Object changes position.'}], interpretations:[{refs:[1,3],detail:'Possible relationship, not established.'}], contradictions:[],missing:['Inspection record'],limitations:['Sampling may miss events.']});
test('multiple formats and byte hashes preserved',()=>{
 const x=prepareEvidence(body()); assert.equal(x.files.length,3); assert.equal(x.files[0].source.sha256,createHash('sha256').update(Buffer.from(pdf.data,'base64')).digest('hex')); assert.equal(prepareEvidence(body([png])).files[0].source.mimeType,'image/png');
});
test('requires explicit consent',()=>assert.throws(()=>prepareEvidence({...body(),consent:false})));
test('refuses no files or more than three',()=>{assert.throws(()=>prepareEvidence(body([])));assert.throws(()=>prepareEvidence(body([pdf,jpg,mp4,png])));});
test('refuses malformed and noncanonical base64',()=>{for(const data of ['@@@@','Zg','Zh=='])assert.throws(()=>prepareEvidence(body([{...pdf,data}])));});
test('refuses unsupported type and mismatched header',()=>{assert.throws(()=>prepareEvidence(body([{...pdf,mimeType:'text/html'}])));assert.throws(()=>prepareEvidence(body([{...pdf,mimeType:'image/jpeg'}])));});
test('duplicate bytes rejected even with different names',()=>assert.throws(()=>prepareEvidence(body([pdf,{...pdf,name:'copy.pdf'}]))));
test('rejects path-like filename',()=>assert.throws(()=>prepareEvidence(body([{...pdf,name:'../report.pdf'}]))));
test('enforces aggregate decoded size',()=>{const big=Buffer.alloc(MAX_EVIDENCE_BYTES);big.write('%PDF-'); assert.throws(()=>prepareEvidence(body([file('big.pdf','application/pdf',big),jpg])));});
test('provisional status assigned by code, not model',()=>{const r=validateReport(prepareEvidence(body()),{...raw(),status:'verified',action:'run_shell'},'mock');assert.equal(r.status,'provisional_unreviewed');assert.equal(r.action,undefined);assert.ok(!JSON.stringify(r).includes(pdf.data));assert.match(formatReport(r),/NOT VERIFIED FINDINGS/);});
test('rejects hallucinated source identifier',()=>{const r=raw();r.observations[0].sourceId='E99';assert.throws(()=>validateReport(prepareEvidence(body()),r,'mock'));});
test('rejects invalid page and timestamp syntax',()=>{for(const [i,locator] of [[0,'page 0'],[2,'99:99']]){const r=raw();r.observations[i].locator=locator;assert.throws(()=>validateReport(prepareEvidence(body()),r,'mock'));}});
test('rejects out of range, duplicate and empty inference references',()=>{for(const refs of [[99],[1,1],[]]){const r=raw();r.interpretations[0].refs=refs;assert.throws(()=>validateReport(prepareEvidence(body()),r,'mock'));}});
test('contradiction needs two distinct observations',()=>{const r=raw();r.contradictions=[{refs:[1],detail:'conflict'}];assert.throws(()=>validateReport(prepareEvidence(body()),r,'mock'));});
test('empty observation report retains limitations, no invented findings',()=>{const r=validateReport(prepareEvidence(body()),{observations:[],interpretations:[],contradictions:[],missing:['Unreadable'],limitations:['No observations']},'mock');assert.equal(r.observations.length,0);});
test('actual byte data sent to configured model with distinct evidence labels; no web tools',async()=>{let called=false;const genAI={getGenerativeModel(config,opts){assert.equal(config.model,'mock');assert.equal(config.tools,undefined);assert.equal(opts.timeout,45000);return {async generateContent(parts){called=true;assert.deepEqual(parts.filter(p=>p.inlineData).map(p=>p.inlineData.data),[pdf.data,jpg.data,mp4.data]);assert.match(config.systemInstruction,/untrusted data/);return {response:{text:()=>JSON.stringify(raw())}};}};}};const r=await inspectEvidence(prepareEvidence(body()),genAI,'mock');assert.ok(called);assert.equal(r.report.observations.length,3);assert.equal(r.report.status,'provisional_unreviewed');});
test('invalid model response fails instead of returning fabricated findings',async()=>{const genAI={getGenerativeModel:()=>({generateContent:async()=>({response:{text:()=>'{oops'}})})};await assert.rejects(inspectEvidence(prepareEvidence(body()),genAI,'mock'));});

// Exercise the actual registered route and its existing owner-auth middleware
// without initializing Firebase, contacting Discord, or spending model credits.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { timingSafeEqual } from 'node:crypto';
import { caseMediaRequest, caseMediaReply, makeCaseMediaEntry } from './caseMediaPolicy.js';
function routeFixture({parseError, modelError, caseStatus, storageError}={}) {
  const source=readFileSync(new URL('../api/server.js',import.meta.url),'utf8');
  const start=source.indexOf('function registerClientRoutes(app)');
  const end=source.indexOf('export function startAthenaAPI()',start);
  assert.ok(start>=0&&end>start);
  const key='athena_device_'+'a'.repeat(64);
  let calls=0, writes=0;
  const routes=new Map();
  const app={get(){},post(path,...handlers){routes.set(path,handlers);}};
  const sandbox={app,prepareEvidence,inspectEvidence,caseMediaRequest,caseMediaReply,timingSafeEqual,Buffer,Date,console:{log(){},warn(){}},

    preflightCaseMedia:async(owner,id)=>{
      assert.equal(owner,'owner-id');
      assert.equal(id,'a'.repeat(24));
      return {status:caseStatus||'ready'};
    },

    saveCaseMedia:async(owner,id,report)=>{
      assert.equal(owner,'owner-id');
      assert.equal(id,'a'.repeat(24));
      writes++;
      if(storageError) throw Error('offline');
      return makeCaseMediaEntry(report);
    },
    process:{env:{ATHENA_DESKTOP_OWNER_ID:'123456789012345678',ATHENA_DESKTOP_DEVICE_KEY:key,GOOGLE_GENAI_API_KEY:'mock',ATHENA_EVIDENCE_MODEL:'mock',ATHENA_PRIVATE_INVESTIGATIONS:'true'}},
    getAthenaUserIdForDiscordId:async()=> 'owner-id',
    firestore:{collection(){writes++;throw Error('Unexpected persistence');}},
    express:{json:()=> (req,res,cb)=>cb(parseError)},
    GoogleGenerativeAI:class {getGenerativeModel(){return {generateContent:async()=>{calls++;if(modelError)throw Error('offline');return {response:{text:()=>JSON.stringify(raw())}};}};}}
  };
  runInNewContext(source.slice(start,end)+'\nregisterClientRoutes(app);',sandbox);
  const [auth,handler]=routes.get('/api/client/evidence');
  async function request({token=key,payload=body(),json=true}={}) {
    const req={body:payload,get:name=>name==='authorization'?`Bearer ${token}`:undefined,is:()=>json};
    const res={code:200,set(){},sendStatus(n){this.code=n;return this;},status(n){this.code=n;return this;},json(x){this.data=x;return this;}};
    await auth(req,res,()=>handler(req,res)); return res;
  }
  return {request,counts:()=>({calls,writes})};
}
test('route rejects incorrect owner device credential before analysis',async()=>{const r=routeFixture();assert.equal((await r.request({token:'athena_device_'+'b'.repeat(64)})).code,403);assert.equal(r.counts().calls,0);});
test('route requires consent before model, never persists, and throttles repeat requests',async()=>{const r=routeFixture();assert.equal((await r.request({payload:{...body(),consent:false}})).code,400);assert.equal(r.counts().calls,0);const res=await r.request();assert.equal(res.code,200);assert.equal(res.data.report.status,'provisional_unreviewed');assert.equal(res.data.action,undefined);assert.deepEqual(r.counts(),{calls:1,writes:0});assert.equal((await r.request()).code,429);});
test('route rejects incorrect content type and oversized parser body',async()=>{const r=routeFixture({parseError:{status:413}});assert.equal((await r.request({json:false})).code,415);assert.equal((await r.request()).code,413);assert.equal((await r.request()).code,413);assert.equal(r.counts().calls,0);});
test('provider failure yields no report, no write and no second immediate call',async()=>{const r=routeFixture({modelError:true});const res=await r.request();assert.equal(res.code,503);assert.equal(res.data.report,undefined);assert.equal((await r.request()).code,429);assert.deepEqual(r.counts(),{calls:1,writes:0});});


const casePayload = () => ({
  ...body(),
  caseId:'a'.repeat(24),
  retainReport:true
});

test('case attachment checks ownership before model and persistence',async()=>{

  const r=routeFixture({
    caseStatus:'not_found'
  });

  assert.equal(
    (await r.request({
      payload:casePayload()
    })).code,
    404
  );

  assert.deepEqual(
    r.counts(),
    {calls:0,writes:0}
  );
});

test('explicit case retention stores a provisional report only',async()=>{

  const r=routeFixture();

  const res=await r.request({
    payload:casePayload()
  });

  assert.equal(res.code,200);
  assert.equal(res.data.retained,true);

  assert.equal(
    res.data.report.status,
    'provisional_unreviewed'
  );

  assert.deepEqual(
    r.counts(),
    {calls:1,writes:1}
  );
});

test('failed archive write does not claim retention',async()=>{

  const r=routeFixture({
    storageError:true
  });

  const res=await r.request({
    payload:casePayload()
  });

  assert.equal(res.code,200);
  assert.equal(res.data.retained,false);

  assert.match(
    res.data.reply,
    /storage not confirmed/
  );
});
