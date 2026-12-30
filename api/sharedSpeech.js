// Registered owner-chat devices only; bounded work and no automatic local voice substitution.
export function speechText(body){
  if(!body||Object.keys(body).length!==1||typeof body.text!=='string') return null;
  const s=body.text.trim();
  return s&&s.length<=600&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)?s:null;
}
export function registerSharedSpeech(app,auth,json,render){
  let inFlight=0;
  const last=new Map();
  app.post('/api/client/speech',auth,json({limit:'4kb',inflate:false}),async(req,res)=>{
    res.set('Cache-Control','no-store');
    const a=req.athenaClient;
    if(!a?.device?.scopes?.includes('owner_chat')) return res.sendStatus(403);
    const s=speechText(req.body);
    if(!s) return res.sendStatus(400);
    const now=Date.now();
    for(const [k,t] of last) if(now-t>60000) last.delete(k);
    if(inFlight>=2||now-(last.get(a.owner)||0)<2000) return res.sendStatus(429);
    last.set(a.owner,now);
    inFlight++;
    try {return res.json(await render(s));}
    catch(e) {
      const reason=["speech_size","speech_unavailable","speech_io"].includes(e?.code)?e.code:"render_failed";
      console.warn("[SharedSpeech]",reason);
      return res.sendStatus(503);
    }
    finally {inFlight--;}
  });
}
