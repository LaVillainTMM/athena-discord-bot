import {voiceTranscriptionAdmission,startLocalSpeech,stopLocalSpeech,continuityStatus,localChatHealth,localAnswer} from "../core/serviceContinuity.js";
console.log(continuityStatus());
console.log(JSON.stringify({localChat:await localChatHealth()}));
console.log(JSON.stringify({admission:voiceTranscriptionAdmission(),notice:"Separate process; does not observe the bot's current provider cooldown."}));
if(process.argv.includes("--probe")){
  try{if(!await startLocalSpeech())process.exitCode=1;}
  finally{stopLocalSpeech();}
}

if(process.argv.includes("--chat-probe")){
  const reply=await localAnswer("Reply with exactly ATHENA_READY. Do not use any external tools.");
  console.log(JSON.stringify({localGeneration:reply?.trim()==="ATHENA_READY"?"exact_probe_passed":reply?"response_received_not_exact":"unavailable"}));
  if(reply?.trim()!=="ATHENA_READY")process.exitCode=1;
}
