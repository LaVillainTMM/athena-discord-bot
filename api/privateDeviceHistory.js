import {createHash} from "node:crypto";
const saveKinds=new Set(["launch","track_mobile_game","play_mobile_game","offline_tournament","manuscript_review","cancel"]);
export function privateDeviceTurn({owner,identity,platform,requestId,request,text,reply}){
  if(!saveKinds.has(request?.action)||!/^\d{17,20}$/.test(owner||"")||typeof identity!=="string"||!identity||
    !["discord","desktop","mobile","web","xbox"].includes(platform)||typeof requestId!=="string"||requestId.length>100||
    typeof text!=="string"||text.length>4000||typeof reply!=="string"||reply.length>4000)return null;
  if(/\bathena_registered_|\bpair android\b/i.test(text+" "+reply))return null;
  const id=createHash("sha256").update(JSON.stringify(["device_turn_v1",owner,identity,platform,requestId])).digest("hex");
  return {id,record:{athena_user_id:identity,discord_user_id:owner,platform,text,response:reply,is_ai_response:true,conversation_scope:"private_dm"}};
}
export async function savePrivateDeviceTurn(db,turn,stamp){
  const row=privateDeviceTurn(turn);if(!row)return false;
  const ref=db.collection("messages").doc(row.id);
  return db.runTransaction(async tx=>{
    const old=(await tx.get(ref)).data();
    if(old)return Object.entries(row.record).every(([k,v])=>old[k]===v);
    tx.create(ref,{...row.record,createdAt:stamp()});
    return true;
  },{maxAttempts:1});
}

export function privateFailedTurn({owner,identity,platform,requestId,text,reply}){
  if(!/^\d{17,20}$/.test(owner||"")||typeof identity!=="string"||!identity||
    !["discord","desktop","mobile","web","xbox"].includes(platform)||typeof requestId!=="string"||!requestId||requestId.length>100||
    typeof text!=="string"||!text.trim()||text.length>4000||typeof reply!=="string"||reply.length>4000||
    /\bathena_registered_|\bpair android\b|BEGIN (?:RSA )?PRIVATE KEY|\b(?:api[_ -]?key|password|passphrase|token)\s*[:=]/i.test(text+" "+reply))return null;
  const id=createHash("sha256").update(JSON.stringify(["failed_conversation_v1",owner,identity,platform,requestId])).digest("hex");
  return {id,record:{athena_user_id:identity,discord_user_id:owner,platform,text,response:reply,is_ai_response:true,conversation_scope:"private_dm",replyStatus:"unavailable"}};
}
export async function savePrivateFailedTurn(db,turn,stamp){
  const row=privateFailedTurn(turn);if(!row)return false;
  const ref=db.collection("messages").doc(row.id);
  return db.runTransaction(async tx=>{
    const old=(await tx.get(ref)).data();
    if(old)return Object.entries(row.record).every(([k,v])=>old[k]===v);
    tx.create(ref,{...row.record,createdAt:stamp()});return true;
  },{maxAttempts:1});
}
