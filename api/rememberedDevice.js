import { COLLECTION, authenticateRegisteredDevice } from './deviceRegistryPolicy.js';

const credential=v=>typeof v==='string'&&
  /^[A-Za-z0-9._-]{10,512}$/.test(v)&&!v.startsWith('athena_');
const fingerprint=v=>v===null||
  (typeof v==='string'&&/^[a-f0-9]{64}$/.test(v));

export async function touchDevice(db,a,key,hash,stamp=true){
  if(!fingerprint(hash)||typeof key!=='string') return null;
  const id=/^athena_registered_([a-f0-9]{24})\.[a-f0-9]{64}$/.exec(key)?.[1];
  if(!id) return null;
  const ref=db.collection(COLLECTION).doc(id);
  return db.runTransaction(async tx=>{
    const stored=(await tx.get(ref)).data();
    const d=await authenticateRegisteredDevice(key,a.owner,async()=>stored);
    if(!d||d.platform!=='windows'||d.profile!=='desktop'||
      (stored.hardwareFingerprint&&hash!==null&&stored.hardwareFingerprint!==hash))
      return null;
    if(stamp) tx.update(ref,{
      ...(hash===null?{}:{hardwareFingerprint:hash}),
      lastAuthenticatedAt:Date.now()
    });
    return d;
  });
}

export function registerDeviceSessions(app,auth,json,db,env=process.env,fetcher=fetch){
  let active=0;
  app.post('/api/client/device-session',auth,json({limit:'4kb',inflate:false}),async(req,res)=>{
    const a=req.athenaClient,b=req.body;
    if(env.ATHENA_DEVICE_REGISTRY!=='true'||!a||
      !b||!fingerprint(b.hardwareFingerprint))
      return res.sendStatus(403);
    if(active>=2) return res.sendStatus(429);
    active++;
    try{
      if(b.action==='remember'){
        if(a.authKind!=='discord'||b.consent!==true||
          Object.keys(b).some(k=>!['action','deviceToken','hardwareFingerprint','consent'].includes(k)))
          return res.sendStatus(403);
        const d=await touchDevice(db,a,b.deviceToken,b.hardwareFingerprint);
        return d?res.json({id:d.id,status:'remembered'}):res.sendStatus(403);
      }
      if(b.action!=='refresh'||a.device?.platform!=='windows'||
        a.device?.profile!=='desktop'||!credential(b.refreshToken)||
        Object.keys(b).some(k=>!['action','refreshToken','hardwareFingerprint'].includes(k)))
        return res.sendStatus(403);
      const key=(req.get('authorization')||'').match(/^Bearer (athena_registered_[a-f0-9]{24}\.[a-f0-9]{64})$/i)?.[1];
      if(!await touchDevice(db,a,key,b.hardwareFingerprint,false))
        return res.sendStatus(403);
      if(!env.ATHENA_DESKTOP_CLIENT_SECRET||!/^\d{17,20}$/.test(env.ATHENA_DESKTOP_CLIENT_ID||''))
        return res.sendStatus(503);
      const r=await fetcher('https://discord.com/api/v10/oauth2/token',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:env.ATHENA_DESKTOP_CLIENT_ID,
          client_secret:env.ATHENA_DESKTOP_CLIENT_SECRET,
          grant_type:'refresh_token',refresh_token:b.refreshToken})
      });
      if(!r.ok) return res.sendStatus(r.status===429?429:r.status>=500?503:401);
      const t=await r.json();
      if(!credential(t.access_token)||!credential(t.refresh_token))
        return res.sendStatus(401);
      const check=await fetcher('https://discord.com/api/v10/oauth2/@me',{
        headers:{Authorization:'Bearer '+t.access_token},redirect:'error',
        signal:AbortSignal.timeout(8000)
      });
      if(!check.ok) return res.sendStatus(check.status===429?429:check.status>=500?503:401);
      const i=await check.json(),expiresAt=Date.parse(i.expires);
      if(i.application?.id!==env.ATHENA_DESKTOP_CLIENT_ID||
        i.user?.id!==a.owner||!Array.isArray(i.scopes)||!i.scopes.includes('identify')||
        !(expiresAt>Date.now())) return res.sendStatus(403);
      if(!await touchDevice(db,a,key,b.hardwareFingerprint))
        return res.sendStatus(403);
      return res.json({accessToken:t.access_token,refreshToken:t.refresh_token,expiresAt});
    }catch{return res.sendStatus(503);}
    finally{active--;}
  });
}
