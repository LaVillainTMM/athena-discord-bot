import {createHash} from 'node:crypto';
import {handleTask} from './taskHandoff.js';
import {androidEnrollment} from './androidEnrollment.js';
import {COLLECTION} from './deviceRegistryPolicy.js';
import {deviceView} from './desktopProfilePolicy.js';

export function deviceCommand(input){
  if(typeof input!=='string'||input.length>220) return null;
  if(/^athena[, ]+devices[.!]?$/i.test(input)) return {action:'devices'};
  if(/^athena[, ]+android status[.!]?$/i.test(input)) return {action:'android_status'};
  if(/^athena[, ]+device tasks[.!]?$/i.test(input)) return {action:'list'};
  const pair=/^athena[, ]+pair android ([a-f0-9]{24}) ([a-f0-9]{64}) ([A-Za-z0-9 _.-]{1,48})$/i.exec(input);
  if(pair) return {action:'pair_android',id:pair[1].toLowerCase(),digest:pair[2].toLowerCase(),label:pair[3].trim()};
  const revoke=/^athena[, ]+revoke android ([a-f0-9]{24})$/i.exec(input);
  if(revoke) return {action:'revoke_android',id:revoke[1].toLowerCase()};
  if(/^athena[, ]+(?:pair|revoke) android\b/i.test(input)) return {action:'invalid'};
  const m=/^athena[, ]+(?:open|start|launch) (.{1,100}?) on (.{1,48})[.!]?$/i.exec(input);
  if(!m) return null;
  const app=m[1].trim(),label=m[2].trim().replace(/[.!]$/,'');
  if(!/^[\p{L}\p{N}][\p{L}\p{N} ._:+()!&'-]*$/u.test(app)||!/^[a-z0-9 _.-]{1,48}$/i.test(label)) return {action:'invalid'};
  return {action:'launch',app,label};
}

export function matchDevice(rows,label){
  const key=label.toLowerCase();
  if(/^(?:my )?xbox$/.test(key)) return {error:'Xbox execution agent is not available.'};
  const found=/^(?:my )?(?:phone|mobile|android|tablet)$/.test(key)?rows.filter(r=>r.platform==='android'):
    /^(?:my )?(?:desktop|pc|computer|laptop)$/.test(key)?rows.filter(r=>!r.platform||r.platform==='windows'):
    rows.filter(r=>r.label.toLowerCase()===key||r.label.toLowerCase()===key.replace(/^my /,'')||r.id===key);
  return found.length===1?{target:found[0].id,platform:found[0].platform||'windows'}:{error:'No unique eligible device. Say Athena devices, then use its exact label or ID.'};
}

export async function handleDeviceDM(db,owner,messageId,req,identityFor,env=process.env,task=handleTask){
  if(!/^\d{17,20}$/.test(owner)||!(owner===env.ATHENA_DESKTOP_OWNER_ID||(env.ATHENA_DESKTOP_ALLOWED_IDS||'').split(',').map(s=>s.trim()).includes(owner))) return 'This account is not authorized for device tasks.';
  const identity=await identityFor(owner);
  if(!identity) return 'No verified Athena account.';
  if(['pair_android','revoke_android'].includes(req.action)) return androidEnrollment(db,owner,req,env);
  if(req.action==='android_status'){
    const flag=k=>env[k]==='true'?'enabled':'disabled';
    const keyStatus=!env.ATHENA_TASK_HANDOFF_KEY?'missing':
      /^[a-f0-9]{64}$/.test(env.ATHENA_TASK_HANDOFF_KEY)?'configured':'invalid format';
    const lines=[
      'Android authorization diagnostics (private):',
      'Device registry: '+flag('ATHENA_DEVICE_REGISTRY'),
      'Android access: '+flag('ATHENA_ANDROID_ENABLED'),
      'Task handoff: '+flag('ATHENA_TASK_HANDOFF_ENABLED'),
      'Task encryption key: '+keyStatus
    ];
    if(env.ATHENA_DEVICE_REGISTRY==='true'){
      const page=await db.collection(COLLECTION).where('owner','==',owner).limit(25).get();
      const phones=page.docs.map(x=>x.data()).filter(d=>d.platform==='android')
        .map(d=>deviceView(d)).filter(Boolean);
      lines.push(...phones.map(d=>(d.label||'Android')+' | '+d.status+' | '+(d.authorized?'registry eligible':'registry blocked')));
      if(!phones.length) lines.push('No Android device records found.');
      if(page.docs.length===25) lines.push('Device listing limited to 25 records.');
    }
    return lines.join('\n').slice(0,1800);
  }
  if(env.ATHENA_TASK_HANDOFF_ENABLED!=='true'||env.ATHENA_DEVICE_REGISTRY!=='true') return 'Device task handoff is disabled.';
  const a={owner,identity,authKind:'discord'};
  const call=b=>task(db,a,b,env.ATHENA_TASK_HANDOFF_KEY,undefined,env.ATHENA_ANDROID_ENABLED==='true');
  if(req.action==='invalid') return 'Use an exact installed application name and device label.';
  if(req.action==='list'){
    const r=await call({action:'list'});
    const active=r.tasks.filter(t=>['queued','claimed'].includes(t.status)).length;
    const summary='Task records: '+r.tasks.length+'/32 | Active: '+active+
      ' | Retained terminal: '+(r.tasks.length-active);
    return (summary+'\n'+(r.tasks.slice(-12).map(t=>t.kind+' '+(t.app||'')+' | '+t.status+' | '+(t.outcome?.status||'')+' | '+t.id).join('\n')||'No device tasks.')).slice(0,1800);
  }
  const r=await call({action:'devices'});
  if(req.action==='devices') return r.devices.map(d=>d.label+' | '+(d.platform||'windows')+' | '+d.id).join('\n').slice(0,1800)||'No eligible devices.';
  const match=matchDevice(r.devices,req.label);
  if(match.error) return match.error;
  const requestId=createHash('sha256').update(owner+':'+messageId).digest('hex').slice(0,24);
  const result=await call({action:'create',requestId,target:match.target,kind:'application_launch',app:req.app,consent:true});
  if(match.platform==='android'&&result.task.status==='queued')
    return 'Device task '+result.task.id+' | queued. approve, to execute task. Request expires in 10 minutes.';
  if(result.task.status!=='queued')
    return 'Device task '+result.task.id+' | '+result.task.status+'. '+(result.task.outcome?.status||'No new launch requested.');
  return 'Device task '+result.task.id+' | '+result.task.status+'. Keep Athena running and approve the task locally or enable authorized remote app launching. Launch request expires in 10 minutes; it is not proof the app opened.';
}
