// Admission mirrors the existing retained test-mode authorization before capture.
// Production non-test policies still run in bot.js; this never grants new access.
export function retainedCaptureAllowed(id,env=process.env){
  if(env.ATHENA_RETAINED_VOICE_QUEUE!=="true"||env.ATHENA_RETAINED_TEST_MODE==="false")return true;
  return typeof id==="string"&&(env.ADMIN_DISCORD_IDS||"").split(",").map(s=>s.trim()).filter(Boolean).includes(id);
}
export function createVoiceDiagnostics({now=Date.now,emit=console.log,period=60000}={}){
  const allowed=new Set(["test_mode_denied","capture_unavailable","success_local","success_cloud","unavailable","no_speech","unconfigured","stale","other","cooldown","busy","timeout"]);
  let start=now(),counts={};
  function flush(){
    if(Object.keys(counts).length)emit("[VoiceHealth]",JSON.stringify({windowMs:now()-start,counts}));
    start=now();counts={};
  }
  return {record(key){if(now()-start>=period)flush();key=allowed.has(key)?key:"other";counts[key]=(counts[key]||0)+1;},flush};
}
