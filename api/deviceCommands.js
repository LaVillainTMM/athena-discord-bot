import {manuscriptCommand} from "./compoundDeviceIntent.js";
import {TOURNAMENT_KIND,tournamentCommand} from "./offlineTournament.js";
import {GAME_KIND,mobileGameCommand} from "./mobileGamePolicy.js";
import {createHash} from 'node:crypto';
import {handleTask} from './taskHandoff.js';
import {androidEnrollment} from './androidEnrollment.js';
import {COLLECTION} from './deviceRegistryPolicy.js';
import {deviceView} from './desktopProfilePolicy.js';

export function deviceCommand(input){
  if(typeof input!=='string'||input.length>700) return null;
  const manuscript=manuscriptCommand(input);if(manuscript)return manuscript;
  if(input.length>350)return null;
  const game=mobileGameCommand(input);if(game)return game;
  const tournament=tournamentCommand(input);if(tournament)return tournament;
  if(/^(?:(?:hey +)?athena[, ]+)?(?:open|start|launch)\s+and\s+(?:play|track|prepare)\b/i.test(input))return {action:'invalid'};
  const cancel=/^athena[, ]+cancel device task ([a-f0-9]{24})[.!]?$/i.exec(input);
  if(cancel)return {action:'cancel',id:cancel[1].toLowerCase()};
  if(/^athena[, ]+devices[.!]?$/i.test(input)) return {action:'devices'};
  if(/^athena[, ]+android status[.!]?$/i.test(input)) return {action:'android_status'};
  if(/^athena[, ]+(?:device tasks|game status)[.!]?$/i.test(input)) return {action:'list'};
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
  const found=/^(?:my )?(?:phone|mobile(?: phone)?|android(?: phone)?|tablet)$/.test(key)?rows.filter(r=>r.platform==='android'):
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
  if(req.action==='play_mobile_game'){
    const mode=req.game.mode==="unspecified"?"":req.game.mode.replace('_',' ')+" ";
    const matches=req.game.matches+(req.game.matches===1?" "+mode+"match":" "+mode+"matches");
    const trackMode=req.game.mode==="unspecified"?"casual":req.game.mode.replace('_',' ');
    return 'No autonomous game adapter is installed for this game. I cannot play '+matches+' on your behalf. To request opening it and tracking your own results, specify a supported mode, for example: Athena track '+req.game.matches+' '+trackMode+' '+(req.game.matches===1?'match':'matches')+' of '+req.app+' on '+req.label+'.';
  }
  if(req.action==='cancel'){const r=await call({action:'cancel',id:req.id,consent:true});return 'Device task '+r.task.id+' | '+r.task.status;}
  if(req.action==='list'){
    const r=await call({action:'list'});
    const active=r.tasks.filter(t=>['queued','claimed'].includes(t.status)).length;
    const summary='Task records: '+r.tasks.length+'/32 | Active: '+active+
      ' | Retained terminal: '+(r.tasks.length-active);
    return (summary+'\n'+(r.tasks.slice(-12).map(t=>t.kind+' '+(t.app||'')+' | '+t.status+' | '+(t.progress?t.progress.reported+'/'+t.progress.requested+(t.progress.evidence==='deterministic_practice_receipt'?' built-in practice; W ':' owner-reported; W ')+t.progress.wins+' L '+t.progress.losses+' D '+t.progress.draws:(t.outcome?.status||''))+' | '+t.id).join('\n')||'No device tasks.')).slice(0,1800);
  }
  const r=await call({action:'devices'});
  if(req.action==='devices') return r.devices.map(d=>d.label+' | '+(d.platform||'windows')+' | '+d.id).join('\n').slice(0,1800)||'No eligible devices.';
  const match=matchDevice(r.devices,req.label);
  if(match.error) return match.error;
  const requestId=createHash('sha256').update(owner+':'+messageId).digest('hex').slice(0,24);
  if(req.action==='offline_tournament'){
    if(match.platform!=='windows')return 'Offline Steam tournament preparation requires an authenticated Windows device.';
    const result=await call({action:'create',requestId,target:match.target,kind:TOURNAMENT_KIND,app:req.app,consent:true,tournament:req.tournament});
    return 'Device task '+result.task.id+' | '+result.task.status+'. Offline Steam tournament: Player 1, maximum participants, Very Hard. On the target Windows Athena app, enter Receive device task to approve opening the installed game and viewing the plan. Tournament menu navigation and automatic combat are not installed; no match is claimed complete.';
  }
  if(req.action==='track_mobile_game'){
    if(match.platform!=='android')return 'Game tracking requires a registered Android device.';
    const result=await call({action:'create',requestId,target:match.target,kind:GAME_KIND,app:req.app,consent:true,game:req.game});
    return 'Device task '+result.task.id+' | '+result.task.status+'. '+req.game.matches+' '+req.game.mode.replace('_',' ')+' matches. '+(req.game.engine==='builtin_practice'?'Athena built-in take-token exercise, no external title. ':'Owner-played and reported. ')+(result.task.status==='queued'?(req.game.engine==='builtin_practice'?'Approve the phone notification within 10 minutes to run the built-in practice.':'Approve the phone notification within 10 minutes; no autonomous play.'):'Check game status; no new session queued.');
  }
  if(req.action==='manuscript_review'&&match.platform!=='android')return 'Yazar manuscript review requires the registered Android device.';
  const result=await call({action:'create',requestId,target:match.target,kind:'application_launch',app:req.app,consent:true});
  if(req.action==='manuscript_review')return 'Device task '+result.task.id+' | '+result.task.status+'. This is approval to open Yazar only, not permission or proof of reading your manuscript. Export the complete draft as TXT, DOCX or PDF and provide it explicitly for private chapter-by-chapter review. I have not read or analyzed any of its pages.';
  if(match.platform==='android'&&result.task.status==='queued')
    return 'Device task '+result.task.id+' | queued. approve, to execute task. Request expires in 10 minutes.';
  if(result.task.status!=='queued')
    return 'Device task '+result.task.id+' | '+result.task.status+'. '+(result.task.outcome?.status||'No new launch requested.');
  return 'Device task '+result.task.id+' | '+result.task.status+'. Keep Athena running and approve the task locally or enable authorized remote app launching. Launch request expires in 10 minutes; it is not proof the app opened.';
}
