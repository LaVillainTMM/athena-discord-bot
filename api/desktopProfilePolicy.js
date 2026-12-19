import {deviceScopes,newDevice} from './deviceRegistryPolicy.js';

export const PERSONAL=[
  'firstName','lastName','preferredName','city','state'
];

const clean=(v,n=80)=>typeof v==='string'&&
  v.length<=n&&!/[\p{Cc}\p{Cf}]/u.test(v)?v.trim():null;

export function personalFields(fields){

  if(!fields||typeof fields!=='object'||Array.isArray(fields)||
     !Object.keys(fields).length) throw Error('Invalid fields');

  const result={};

  for(const [k,v] of Object.entries(fields)){
    if(!PERSONAL.includes(k)||
       (v!==null&&(typeof v!=='string'||!clean(v))))
      throw Error('Invalid field');

    result[k]=v===null?null:clean(v);
  }

  return result;
}

export function deviceView(d,now=Date.now()){

  if(!d||!(/^[a-f0-9]{24}$/).test(d.id||'')) return null;

  let valid=false;

  try{
    valid=JSON.stringify(d.scopes)===
      JSON.stringify(deviceScopes(d.platform,d.profile));
  }catch{}

  return {
    id:d.id,
    label:clean(d.label,48),
    platform:clean(d.platform),
    profile:clean(d.profile),

    status:d.status==='revoked'?'revoked':
      d.status==='active'?(d.expiresAt<=now?'expired':'active'):'unknown',

    authorized:valid&&/^[a-f0-9]{64}$/.test(d.digest||'')&&
      d.status==='active'&&Number.isSafeInteger(d.expiresAt)&&
      d.expiresAt>now,

    hardwareFingerprint:/^[a-f0-9]{64}$/.test(d.hardwareFingerprint||"")?d.hardwareFingerprint:null,
    lastAuthenticatedAt:Number.isSafeInteger(d.lastAuthenticatedAt)?d.lastAuthenticatedAt:null,
    expiresAt:Number.isSafeInteger(d.expiresAt)?d.expiresAt:null
  };
}

export function profileView(account,core,devices,current,truncated=false){

  return {
    athenaUserId:account.identity,
    discordId:account.owner,
    discordUsername:account.discordUsername,
    displayName:account.name,

    ...Object.fromEntries(PERSONAL.map(k=>[k,clean(core[k])])),

    savedLocationLabel:clean(core.location?.label,160),
    nation:clean(core.nation),
    voiceProfile:core.voiceProfile?{
      profileId:clean(core.voiceProfile.profileId,128),
      totalVoiceSeconds:Number.isFinite(core.voiceProfile.totalVoiceSeconds)
        ?core.voiceProfile.totalVoiceSeconds:null,
      totalSessions:Number.isSafeInteger(core.voiceProfile.totalSessions)
        ?core.voiceProfile.totalSessions:null
    }:null,

    linkedDevices:(Array.isArray(core.linkedDevices)?
      core.linkedDevices:[]).slice(0,50).map(d=>({

        deviceId:clean(d?.deviceId,128),
        platform:clean(d?.platform),
        os:clean(d?.os),
        appVersion:clean(d?.appVersion)
    })),

    registeredDevices:devices.filter(Boolean),
    currentDevice:current,
    deviceListTruncated:truncated
  };
}

export function enrollmentRecord(body,owner,now=Date.now()){

  if(body?.consent!==true||
     Object.keys(body).some(k=>
       !['consent','id','digest','label'].includes(k)))
    throw Error('Explicit device consent required');

  return newDevice({
    id:body.id,
    digest:body.digest,
    label:body.label,
    owner,
    platform:'windows',
    profile:'desktop'
  },now);
}

export function sameEnrollment(old,entry,now=Date.now()){

  return old&&['id','digest','owner','label','platform','profile']
    .every(k=>old[k]===entry[k])&&
    deviceView(old,now)?.authorized===true;
}
