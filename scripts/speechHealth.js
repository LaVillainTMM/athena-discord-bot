import {voiceTranscriptionAdmission,startLocalSpeech,stopLocalSpeech,continuityStatus,localChatHealth,localAnswer,localChatProfile} from "../core/serviceContinuity.js";
console.log(continuityStatus());
console.log(JSON.stringify({localChat:await localChatHealth()}));
console.log(JSON.stringify({localProfile:localChatProfile(),voiceProfile:localChatProfile(process.env,{voice:true})}));
console.log(JSON.stringify({admission:voiceTranscriptionAdmission(),notice:"Separate process; does not observe the bot's current provider cooldown."}));
if(process.argv.includes("--probe")){
  try{if(!await startLocalSpeech())process.exitCode=1;}
  finally{stopLocalSpeech();}
}

if(process.argv.includes("--chat-probe")){
  const started=Date.now();
  const reply=await localAnswer("Reply with exactly ATHENA_READY. Do not use any external tools.");
  console.log(JSON.stringify({localGeneration:reply?.trim()==="ATHENA_READY"?"exact_probe_passed":reply?"response_received_not_exact":"unavailable",elapsedMs:Date.now()-started}));
  if(reply?.trim()!=="ATHENA_READY")process.exitCode=1;
}

if(process.argv.includes("--speech-probe")){
  try{
    const {renderAssistantSpeech}=await import("../audioMessage.js");
    const audio=await renderAssistantSpeech("Athena voice service diagnostic.");
    console.log(JSON.stringify({speechGeneration:"passed",engine:audio.engine,voice:audio.voice,bytes:Buffer.from(audio.audio,"base64").length}));
  }catch(e){console.log(JSON.stringify({speechGeneration:"failed",reason:e?.code==="speech_size"?"speech_size":"render_failed"}));process.exitCode=1;}
}

if(process.argv.includes("--voice-admission")){
  const {retainedCaptureAllowed}=await import("../core/voiceDiagnostics.js");
  const owner=process.env.ATHENA_DESKTOP_OWNER_ID;
  console.log(JSON.stringify({retainedQueue:process.env.ATHENA_RETAINED_VOICE_QUEUE==="true",
    retainedTestMode:process.env.ATHENA_RETAINED_TEST_MODE!=="false",
    ownerConfigured:Boolean(owner),ownerEligible:Boolean(owner&&retainedCaptureAllowed(owner)),
    notice:"Test-mode admission only; voice channel and consent policies still apply."}));
}
