// Descriptive text-only statistics, not an acoustic fingerprint, identity
// inference, personality diagnosis, or synthetic voice imitation.
export function observedCommunication(messages){
  const rows=(Array.isArray(messages)?messages:[]).filter(s=>typeof s==="string"&&s.trim().length>3).slice(-80);
  if(rows.length<5)return null;
  const sizes=rows.map(s=>(s.trim().match(/\S+/g)||[]).length).sort((a,b)=>a-b);
  const median=sizes[Math.floor(sizes.length/2)];
  const questions=rows.filter(s=>s.includes("?")).length;
  const multiline=rows.filter(s=>s.includes("\n")).length;
  return {method:"observed_message_style_v1",samples:rows.length,medianWords:median,
    questionCount:questions,multilineCount:multiline,verbosity:median<12?"brief":median<40?"moderate":"verbose",
    primaryTone:"unassessed",topics:[],summary:"Text message length and formatting only; vocal identity and personality not inferred."};
}
