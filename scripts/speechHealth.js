import {voiceTranscriptionAdmission,startLocalSpeech,stopLocalSpeech,continuityStatus} from "../core/serviceContinuity.js";
console.log(continuityStatus());
console.log(JSON.stringify({admission:voiceTranscriptionAdmission(),notice:"Separate process; does not observe the bot's current provider cooldown."}));
if(process.argv.includes("--probe")){
  try{if(!await startLocalSpeech())process.exitCode=1;}
  finally{stopLocalSpeech();}
}
