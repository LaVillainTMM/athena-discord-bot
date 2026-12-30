import {TOURNAMENT_KIND,tournamentPlan} from "./offlineTournament.js";
import {GAME_KIND,gamePlan,gameResult,appendMatch,gameSummary,builtinPractice,practiceMatch} from "./mobileGamePolicy.js";
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {COLLECTION,authenticateRegisteredDevice,parseDeviceToken} from './deviceRegistryPolicy.js';
import {deviceView} from './desktopProfilePolicy.js';

export const TASKS='athena_device_task_handoffs';
export const KINDS=['application_readiness','controller_readiness','blender_plan',
  'repair_plan','mods_plan','player2_plan','adaptive_gameplay','application_launch',GAME_KIND,TOURNAMENT_KIND];
const ID=/^[a-f0-9]{24}$/;
const KEY=/^[a-f0-9]{64}$/;
const DAY=86400000;
const MAX=32;
const hash=s=>createHash('sha256').update(s).digest('hex');
const hex=n=>randomBytes(n).toString('hex');

class Fault extends Error {
  constructor(code){super('Task handoff rejected');this.code=code;}
}
const reject=code=>{throw new Fault(code);};
const exact=(b,fields)=>b&&typeof b==='object'&&!Array.isArray(b)&&
  Object.keys(b).length===fields.length&&fields.every(k=>Object.hasOwn(b,k));
const id=v=>typeof v==='string'&&ID.test(v);
const key=v=>typeof v==='string'&&KEY.test(v);
const appName=v=>typeof v==='string'&&v.length<=100&&v.trim()===v&&
  /^[\p{L}\p{N}][\p{L}\p{N} ._:+()!&'-]*$/u.test(v);

export function parse(body){
  const b=body;
  if(exact(b,['action'])&&['devices','list'].includes(b.action)) return b;
  if(exact(b,['action','requestId','target','kind','app','consent','game'])&&b.action==='create'&&b.kind===GAME_KIND&&
      id(b.requestId)&&id(b.target)&&appName(b.app)&&b.consent===true&&gamePlan(b.game)&&(!b.game.engine||builtinPractice(b.app,b.game))&&
      (b.app!=="Athena Practice"||builtinPractice(b.app,b.game)))return b;
  if(exact(b,['action','requestId','target','kind','app','consent','tournament'])&&b.action==='create'&&b.kind===TOURNAMENT_KIND&&
      id(b.requestId)&&id(b.target)&&appName(b.app)&&b.consent===true&&tournamentPlan(b.tournament))return b;
  if(exact(b,['action','requestId','target','kind','app','consent'])&&b.action==='create'&&
      id(b.requestId)&&id(b.target)&&KINDS.includes(b.kind)&&b.kind!==GAME_KIND&&b.kind!==TOURNAMENT_KIND&&b.consent===true&&
      (['application_readiness','application_launch'].includes(b.kind)?appName(b.app):b.app===null)) return b;
  if(exact(b,['action','id','consent'])&&b.action==='cancel'&&id(b.id)&&b.consent===true) return b;
  if(exact(b,['action','id','deviceToken','consent'])&&['claim','decline'].includes(b.action)&&
      id(b.id)&&parseDeviceToken(b.deviceToken)&&b.consent===true) return b;
  if(exact(b,['action','id','deviceToken','claim','outcome'])&&b.action==='finish'&&
      id(b.id)&&parseDeviceToken(b.deviceToken)&&key(b.claim)&&b.outcome&&typeof b.outcome==='object')
    return b;
  reject(400);
}

const MOBILE_KINDS=['application_readiness','application_launch',GAME_KIND];
const mobile=d=>d?.platform==='android'&&d.profile==='mobile';
const desktop=d=>d?.platform==='windows'&&d.profile==='desktop';
export function eligible(d,owner,target,now,kind=null,androidEnabled=false){
  return d?.id===target&&d.owner===owner&&deviceView(d,now)?.authorized===true&&
    ((desktop(d)&&kind!==GAME_KIND)||(androidEnabled&&mobile(d)&&(!kind||MOBILE_KINDS.includes(kind))));
}

export const ledgerId=a=>hash(JSON.stringify([a.owner,a.identity]));

export function seal(rows,secret,scope){
  if(!key(secret)||!key(scope)) reject(503);
  const iv=randomBytes(12);
  const c=createCipheriv('aes-256-gcm',Buffer.from(secret,'hex'),iv);
  c.setAAD(Buffer.from('athena-task-v1:'+scope));
  const data=Buffer.concat([c.update(JSON.stringify(rows),'utf8'),c.final()]);
  return {v:1,iv:iv.toString('hex'),tag:c.getAuthTag().toString('hex'),
          data:data.toString('base64')};
}

export function unseal(value,secret,scope){
  if(!value) return [];
  if(!key(secret)||!key(scope)||value.v!==1||
      !/^[a-f0-9]{24}$/.test(value.iv||'')||!(/^[a-f0-9]{32}$/).test(value.tag||'')||
      typeof value.data!=='string'||value.data.length>65536) reject(503);
  const c=createDecipheriv('aes-256-gcm',Buffer.from(secret,'hex'),Buffer.from(value.iv,'hex'));
  c.setAAD(Buffer.from('athena-task-v1:'+scope));
  c.setAuthTag(Buffer.from(value.tag,'hex'));
  const rows=JSON.parse(Buffer.concat([c.update(Buffer.from(value.data,'base64')),c.final()]).toString());
  if(!Array.isArray(rows)||rows.length>MAX) reject(503);
  return rows;
}

function outcome(kind,o){
  if(exact(o,['status'])&&o.status==='failed') return o;
  if(kind==='application_readiness'&&exact(o,['status'])&&
      ['found','not_verified'].includes(o.status)) return o;
  if(kind===GAME_KIND&&exact(o,['status'])&&o.status==='tracking_stopped')return o;
  if([TOURNAMENT_KIND,'application_launch'].includes(kind)&&exact(o,['status'])&&['launch_requested','not_verified'].includes(o.status)) return o;
  if(kind==='controller_readiness'&&exact(o,['status','count'])&&o.status==='observed'&&
      (o.count===null||Number.isInteger(o.count)&&o.count>=0&&o.count<=4)) return o;
  if(kind.endsWith('_plan')||kind==='adaptive_gameplay'){
    if(exact(o,['status'])&&o.status==='handoff_ready') return o;
  }
  reject(400);
}

const terminal=r=>!['queued','claimed'].includes(r.status);
const view=r=>({
  id:r.id,target:r.target,kind:r.kind,app:r.app,status:r.status,
  createdAt:r.createdAt,updatedAt:r.updatedAt,expiresAt:r.expiresAt,
  outcome:r.outcome??null,
  ...(r.kind===TOURNAMENT_KIND?{tournament:r.tournament}:{}),
  ...(r.kind===GAME_KIND?{game:r.game,progress:gameSummary(r.progress||[],r.game),sessionExpiresAt:r.leaseUntil??null}:{})
});

function timeRows(rows,now){
  return rows.map(r=>{
    if((r.status==='queued'&&r.expiresAt<=now)||
       (r.status==='claimed'&&(r.leaseUntil<=now||(r.kind!==GAME_KIND&&r.expiresAt<=now)))){
      const {claimHash,leaseUntil,...rest}=r;
      return {...rest,status:'expired',updatedAt:r.status==='queued'?r.expiresAt:(r.kind===GAME_KIND?r.leaseUntil:Math.min(r.leaseUntil,r.expiresAt))};
    }
    return r;
  }).filter(r=>!terminal(r)||r.updatedAt>now-7*DAY);
}

export function transition(previous,b,device,now,nonce){
  const rows=timeRows(previous,now);
  if(b.action==='list') return {rows,result:{tasks:rows.map(view)},write:false};
  if(b.action==='create'){
    const old=rows.find(r=>r.id===b.requestId);
    if(old){
      if(old.target!==b.target||old.kind!==b.kind||old.app!==b.app||(b.kind===GAME_KIND&&(old.game?.matches!==b.game?.matches||old.game?.mode!==b.game?.mode||old.game?.engine!==b.game?.engine))||(b.kind===TOURNAMENT_KIND&&JSON.stringify(old.tournament)!==JSON.stringify(b.tournament))) reject(409);
      return {rows,result:{task:view(old)},write:false};
    }
    if(rows.length>=MAX) reject(409);
    if(b.kind===GAME_KIND&&rows.some(r=>r.target===b.target&&r.kind===GAME_KIND&&!terminal(r)))reject(409);
    const r={id:b.requestId,target:b.target,kind:b.kind,app:b.app,status:'queued',
      createdAt:now,updatedAt:now,expiresAt:now+(['application_launch',GAME_KIND,TOURNAMENT_KIND].includes(b.kind)?600000:DAY),
      ...(b.kind===GAME_KIND?{game:b.game,progress:[]}:{}),...(b.kind===TOURNAMENT_KIND?{tournament:b.tournament}:{})};
    rows.push(r);
    return {rows,result:{task:view(r)},write:true};
  }
  const i=rows.findIndex(r=>r.id===b.id);
  if(i<0) reject(404);
  let r=rows[i];
  if(['claim','decline','finish','record_match'].includes(b.action)&&device!==r.target) reject(403);
  if(b.action==='cancel'||b.action==='decline'){
    if(b.action==='decline'&&r.status!=='queued'||terminal(r)) reject(409);
    const {claimHash,leaseUntil,...rest}=r;
    r={...rest,status:b.action==='cancel'?'canceled':'declined',updatedAt:now};
  }else if(b.action==='claim'){
    if(r.status!=='queued'||!key(nonce)) reject(409);
    r={...r,status:'claimed',updatedAt:now,leaseUntil:r.kind===GAME_KIND?now+2*60*60000:Math.min(now+120000,r.expiresAt),
      claimHash:hash(nonce)};
  }else if(b.action==='record_match'){
    if(r.kind!==GAME_KIND||r.status!=='claimed'||r.claimHash!==hash(b.claim))reject(409);
    if(r.game?.engine==="builtin_practice"&&practiceMatch(r.id,b.sequence).result!==b.result)reject(409);
    let next;try{next=appendMatch(r.progress,r.game,b.sequence,b.result);}catch{reject(409);}
    if(next.duplicate)return {rows,result:{task:view(r)},write:false};
    r={...r,progress:next.progress,updatedAt:now};
    if(r.progress.length===r.game.matches){
      const {claimHash,leaseUntil,...rest}=r;
      r={...rest,status:'completed',outcome:{status:r.game.engine==='builtin_practice'?'builtin_practice_matches':'owner_reported_matches',...gameSummary(r.progress,r.game)}};
    }
  }else if(b.action==='finish'){
    if(r.status!=='claimed'||r.claimHash!==hash(b.claim)) reject(409);
    const result=outcome(r.kind,b.outcome);
    const {claimHash,leaseUntil,...rest}=r;
    r={...rest,status:result.status==='failed'?'failed':
      result.status==='handoff_ready'?'handed_off':result.status==='tracking_stopped'?'canceled':'completed',
      outcome:result,updatedAt:now};
  }else reject(400);
  rows[i]=r;
  return {rows,result:{task:view(r),...(b.action==='claim'?{claim:nonce}:{})},write:true};
}

export async function handleTask(db,account,body,secret,now,androidEnabled=process.env.ATHENA_ANDROID_ENABLED==='true'){
  if(account?.authKind!=='discord'||!/^[0-9]{17,20}$/.test(account.owner||'')||
      typeof account.identity!=='string'||!account.identity||!key(secret)) reject(403);
  const b=parse(body);
  const devices=db.collection(COLLECTION);
  if(b.action==='devices'){
    const page=await devices.where('owner','==',account.owner).limit(50).get();
    return {devices:page.docs.map(x=>x.data()).filter(d=>eligible(d,account.owner,d.id,now??Date.now(),null,androidEnabled))
      .map(d=>({id:d.id,label:deviceView(d,now).label||'Device',platform:d.platform,profile:d.profile}))};
  }
  const scope=ledgerId(account);
  const ref=db.collection(TASKS).doc(scope);
  const nonce=hex(32);
  return db.runTransaction(async tx=>{
    const at=now??Date.now();
    const doc=await tx.get(ref);
    const rows=unseal(doc.exists?doc.data():null,secret,scope);
    let device=null;
    if(b.action==='create'){
      const d=(await tx.get(devices.doc(b.target))).data();
      if(!eligible(d,account.owner,b.target,at,b.kind,androidEnabled)) reject(403);
    }else if(['claim','decline','finish'].includes(b.action)){
      const parsed=parseDeviceToken(b.deviceToken);
      const d=(await tx.get(devices.doc(parsed.id))).data();
      if(!eligible(d,account.owner,parsed.id,at)) reject(403);
      const auth=await authenticateRegisteredDevice(b.deviceToken,account.owner,async()=>d,at);
      if(!auth) reject(403);
      device=auth.id;
    }
    const next=transition(rows,b,device,at,nonce);
    if(next.write) tx.set(ref,seal(next.rows,secret,scope));
    return next.result;
  });
}

// A registered Android device cannot create, cancel, or read another device's jobs.
// The registered bearer is verified by the existing auth middleware; recheck
// owner, scope and current enrollment inside the transaction before each use.
export function parseAndroidTask(b){
  if(exact(b,['action','id','claim','sequence','result'])&&b.action==='record_match'&&id(b.id)&&key(b.claim)&&
    Number.isInteger(b.sequence)&&b.sequence>=1&&b.sequence<=20&&gameResult(b.result))return b;
  if(exact(b,['action'])&&b.action==='list') return b;
  if(exact(b,['action','id','consent'])&&['claim','decline'].includes(b.action)&&
      id(b.id)&&b.consent===true) return b;
  if(exact(b,['action','id','claim','outcome'])&&b.action==='finish'&&id(b.id)&&key(b.claim)&&
      b.outcome&&typeof b.outcome==='object') return b;
  reject(400);
}
export async function handleAndroidTask(db,account,body,secret,now){
  const d=account?.device;
  if(!/^[0-9]{17,20}$/.test(account?.owner||'')||!account.identity||!key(secret)||
      !mobile(d)||!id(d.id)||!d.scopes?.includes('android_actions')) reject(403);
  const b=parseAndroidTask(body),scope=ledgerId(account),ref=db.collection(TASKS).doc(scope);
  const devRef=db.collection(COLLECTION).doc(d.id),nonce=hex(32);
  return db.runTransaction(async tx=>{
    const at=now??Date.now();
    const current=(await tx.get(devRef)).data();
    if(!mobile(current)||!eligible(current,account.owner,d.id,at,null,true)) reject(403);
    const doc=await tx.get(ref);
    const rows=unseal(doc.exists?doc.data():null,secret,scope);
    if(b.action==='list'){
      const own=timeRows(rows,at).filter(r=>r.target===d.id&&MOBILE_KINDS.includes(r.kind));
      return {tasks:own.map(view)};
    }
    const target=rows.find(r=>r.id===b.id);
    if(!target||target.target!==d.id||!MOBILE_KINDS.includes(target.kind)) reject(403);
    const next=transition(rows,b,d.id,at,nonce);
    if(next.write) tx.set(ref,seal(next.rows,secret,scope));
    return next.result;
  });
}

export function registerTaskHandoff(app,auth,json,db,env=process.env){
  app.post('/api/client/tasks',auth,json({limit:'4kb',inflate:false}),async(req,res)=>{
    if(env.ATHENA_TASK_HANDOFF_ENABLED!=='true'||env.ATHENA_DEVICE_REGISTRY!=='true'||
       !key(env.ATHENA_TASK_HANDOFF_KEY)) return res.sendStatus(403);
    try{
      return res.json(await handleTask(db,req.athenaClient,req.body,env.ATHENA_TASK_HANDOFF_KEY,undefined,env.ATHENA_ANDROID_ENABLED==='true'));
    }catch(e){
      return res.sendStatus(e instanceof Fault?e.code:503);
    }
  });
  const androidDiagnosticTimes=new Map();
  const androidDiagnostic=reason=>{
    const now=Date.now();
    if(now-(androidDiagnosticTimes.get(reason)??-Infinity)<60000) return;
    androidDiagnosticTimes.set(reason,now);
    console.info('[AndroidTaskService]',reason);
  };
  app.post('/api/client/android/tasks',auth,json({limit:'4kb',inflate:false}),async(req,res)=>{
    if(env.ATHENA_ANDROID_ENABLED!=='true'||env.ATHENA_DEVICE_REGISTRY!=='true'){
      androidDiagnostic('android_or_registry_disabled');
      return res.sendStatus(403);
    }
    const d=req.athenaClient?.device;
    if(!mobile(d)||!d.scopes?.includes('android_actions')){
      androidDiagnostic('task_access_denied');
      return res.sendStatus(403);
    }
    // A task service outage is not an identity rejection. The existing APK
    // preserves its authenticated state on 503, but still cannot access jobs.
    if(env.ATHENA_TASK_HANDOFF_ENABLED!=='true'){
      androidDiagnostic('handoff_disabled');
      return res.sendStatus(503);
    }
    if(!key(env.ATHENA_TASK_HANDOFF_KEY)){
      androidDiagnostic('handoff_key_missing_or_invalid');
      return res.sendStatus(503);
    }
    try{
      const result=await handleAndroidTask(db,req.athenaClient,req.body,env.ATHENA_TASK_HANDOFF_KEY);
      if(req.body.action==='claim') androidDiagnostic('task_claimed');
      if(req.body.action==='decline') androidDiagnostic('task_declined');
      if(req.body.action==='finish') androidDiagnostic('task_outcome_'+result.task.outcome.status);
      return res.json(result);
    }catch(e){
      const status=e instanceof Fault?e.code:503;
      androidDiagnostic(status===403?'task_access_denied':status===503?'task_store_unavailable':'task_request_rejected');
      return res.sendStatus(status);
    }
  });

}