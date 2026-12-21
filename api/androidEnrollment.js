/* Explicit pairing via the existing authenticated private Discord DM. No raw device token in Discord. */
import {COLLECTION,newDevice} from './deviceRegistryPolicy.js';
import {sameEnrollment} from './desktopProfilePolicy.js';

const ID=/^[a-f0-9]{24}$/;
const DIGEST=/^[a-f0-9]{64}$/;
const LABEL=/^[A-Za-z0-9 _.-]{1,48}$/;

export async function androidEnrollment(db,owner,req,env=process.env,now=Date.now()){
  if(env.ATHENA_DEVICE_REGISTRY!=='true') return 'Device registry is disabled.';
  if(!/^\d{17,20}$/.test(owner)||!ID.test(req.id||''))
    return 'Invalid Android pairing request.';
  const devices=db.collection(COLLECTION),ref=devices.doc(req.id);
  if(req.action==='revoke_android'){
    const ok=await db.runTransaction(async tx=>{
      const d=(await tx.get(ref)).data();
      if(d?.owner!==owner||d.platform!=='android'||d.profile!=='mobile') return false;
      tx.update(ref,{status:'revoked',revokedAt:now});
      return true;
    });
    return ok?'Android device revoked. Pending tasks cannot run.':'No matching owned Android device.';
  }
  if(req.action!=='pair_android'||env.ATHENA_ANDROID_ENABLED!=='true')
    return 'Android pairing disabled.';
  if(!DIGEST.test(req.digest||'')||!LABEL.test(req.label||'')||!req.label.trim())
    return 'Invalid pairing code or label.';
  const entry=newDevice({id:req.id,digest:req.digest,label:req.label,owner,platform:'android',profile:'mobile'},now);
  const ok=await db.runTransaction(async tx=>{
    const existing=await tx.get(ref);
    if(existing.exists) return sameEnrollment(existing.data(),entry,now);
    const page=await tx.get(devices.where('owner','==',owner).limit(25));
    if(page.size>=25) return false;
    tx.create(ref,entry);
    return true;
  });
  return ok?'Android device '+entry.label+' registered. Open Athena on that phone and tap Verify pairing.':
    'Pairing rejected: ID already used, revoked, expired, or device limit reached. Generate a fresh pairing on the phone.';
}
