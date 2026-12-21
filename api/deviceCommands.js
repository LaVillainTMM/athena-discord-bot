import {createHash} from 'node:crypto';
import {handleTask} from './taskHandoff.js';

export function deviceCommand(input){
  if(typeof input!=='string'||input.length>220) return null;
  if(/^athena[, ]+devices[.!]?$/i.test(input)) return {action:'devices'};
  if(/^athena[, ]+device tasks[.!]?$/i.test(input)) return {action:'list'};
  const m=/^athena[, ]+(?:open|start|launch) (.{1,100}?) on (.{1,48})[.!]?$/i.exec(input);
  if(!m) return null;
  const app=m[1].trim(),label=m[2].trim().replace(/[.!]$/,'');
  if(!/^[\p{L}\p{N}][\p{L}\p{N} ._:+()!&'-]*$/u.test(app)||!/^[a-z0-9 _.-]{1,48}$/i.test(label)) return {action:'invalid'};
  return {action:'launch',app,label};
}

export function matchDevice(rows,label){
  const key=label.toLowerCase();
  if(/^(?:my )?(?:phone|mobile|android|tablet|xbox)$/.test(key)) return {error:'This release supports Windows launch targets only. Android or Xbox requires its own enrolled execution agent.'};
  const found=/^(?:my )?(?:desktop|pc|computer|laptop)$/.test(key)?rows:
    rows.filter(r=>r.label.toLowerCase()===key||r.label.toLowerCase()===key.replace(/^my /,'')||r.id===key);
  return found.length===1?{target:found[0].id}:{error:'No unique eligible desktop. Say Athena devices, then use its exact label or ID.'};
}

export async function handleDeviceDM(db,owner,messageId,req,identityFor,env=process.env,task=handleTask){
  if(env.ATHENA_TASK_HANDOFF_ENABLED!=='true'||env.ATHENA_DEVICE_REGISTRY!=='true') return 'Device task handoff is disabled.';
  if(!/^\d{17,20}$/.test(owner)||!(owner===env.ATHENA_DESKTOP_OWNER_ID||(env.ATHENA_DESKTOP_ALLOWED_IDS||'').split(',').map(s=>s.trim()).includes(owner))) return 'This account is not authorized for device tasks.';
  const identity=await identityFor(owner);
  if(!identity) return 'No verified Athena account.';
  const a={owner,identity,authKind:'discord'};
  const call=b=>task(db,a,b,env.ATHENA_TASK_HANDOFF_KEY);
  if(req.action==='invalid') return 'Use an exact installed application name and device label.';
  if(req.action==='list'){
    const r=await call({action:'list'});
    return r.tasks.slice(-12).map(t=>t.kind+' '+(t.app||'')+' | '+t.status+' | '+(t.outcome?.status||'')+' | '+t.id).join('\n').slice(0,1800)||'No device tasks.';
  }
  const r=await call({action:'devices'});
  if(req.action==='devices') return r.devices.map(d=>d.label+' | '+d.id).join('\n').slice(0,1800)||'No eligible Windows desktops.';
  const match=matchDevice(r.devices,req.label);
  if(match.error) return match.error;
  const requestId=createHash('sha256').update(owner+':'+messageId).digest('hex').slice(0,24);
  const result=await call({action:'create',requestId,target:match.target,kind:'application_launch',app:req.app,consent:true});
  return 'Device task '+result.task.id+' | '+result.task.status+'. Target must be running Athena, signed in, in Full System with remote app launch enabled, or receive and approve this task locally. Launch request expires in 10 minutes; it is not proof the app opened.';
}
