// Recognize bounded compound requests; never grant access to another app's private data.
export function manuscriptCommand(input){
  if(typeof input!=="string"||input.length>700)return null;
  const s=input.trim().replace(/^(?:hey\s+)?athena[,\s]+/i,"");
  const m=/^(?:open|start|launch) (?:the )?Yazar(?: app)? on (?:my |the )?(?:phone|mobile phone|android phone|tablet)\s*[,.;]\s*(?:and )?(?:read|review|analyze)\b.{1,550}$/i.exec(s);
  return m?{action:"manuscript_review",app:"Yazar",label:"my phone"}:null;
}
