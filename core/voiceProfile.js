export const AZURE_VOICE="en-GB-SoniaNeural";
export const AZURE_OUTPUT_FORMAT="audio-24khz-160kbitrate-mono-mp3";

export function speechSSML(text){
  const escaped=String(text)
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;")
    .replace(/'/g,"&apos;");

  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-GB'>
  <voice name='${AZURE_VOICE}'>
    <prosody rate='-5%' pitch='+2%'>${escaped}</prosody>
  </voice>
</speak>`;
}

export function voiceProfileStatus(env=process.env){
  const cloud=Boolean(env.AZURE_SPEECH_KEY);
  const local=env.ATHENA_LOCAL_TTS==="true";

  if(env.ATHENA_STRICT_VOICE==="true")return "Strict preferred voice: "+AZURE_VOICE+". "+(cloud?"Azure configured; playback not tested.":"Azure not configured; speech unavailable. No alternate voice.");
  const order=local&&env.ATHENA_LOCAL_TTS_FIRST==="true"
    ? ["configured local",...(cloud?[AZURE_VOICE]:[])]
    : [...(cloud?[AZURE_VOICE]:[]),...(local?["configured local"]:[])];

  return "Preferred voice: "+AZURE_VOICE+
    ". Configured synthesis order: "+(order.join(" then ")||"gtts-en")+
    ". Fallback voices can sound different; no playback test performed.";
}
