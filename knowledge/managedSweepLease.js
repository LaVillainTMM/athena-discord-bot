// Persisted, fenced ownership. Only leases created by this policy are
// automatically recovered; a pre-upgrade running/held state needs an operator.
export const LEASE_MS=300000;
export const RETRY_MS=600000;
export const SWEEP_PAUSE_MS=3600000;
export function claimable(state,now){
  if(!state||state.status==="ready")return true;
  if(state.status==="completed")return !(state.nextRunAt>now);
  return state.leaseVersion===1&&(state.status==="running"||state.status==="held_after_failure")&&
    Number.isSafeInteger(state.leaseUntil)&&state.leaseUntil<=now&&!(state.nextRunAt>now);
}
export function owns(state,id,now){
  return state?.leaseVersion===1&&state.status==="running"&&state.executionId===id&&state.leaseUntil>now;
}
export function sweepLease(db,ref,timestamp,now=Date.now){
  async function fence(tx,id){
    const snap=await tx.get(ref);
    if(!owns(snap.data(),id,now()))throw Object.assign(Error("Worker lease lost"),{code:"lease_lost"});
    return snap.data();
  }
  return {
    fence,
    claim:(id,allow=()=>true)=>db.runTransaction(async tx=>{
      const state=(await tx.get(ref)).data();
      const at=now();
      if(!allow(state)||!claimable(state,at))return null;
      tx.set(ref,{status:"running",leaseVersion:1,executionId:id,leaseUntil:at+LEASE_MS,
        nextRunAt:0,startedAt:timestamp(),automaticRetry:true},{merge:true});
      return state||{};
    },{maxAttempts:1}),
    renew:id=>db.runTransaction(async tx=>{
      await fence(tx,id);
      tx.update(ref,{leaseUntil:now()+LEASE_MS});
    },{maxAttempts:1}),
    finish:(id,fields)=>db.runTransaction(async tx=>{
      await fence(tx,id);
      tx.update(ref,{...fields,leaseUntil:0,finishedAt:timestamp(),automaticRetry:true});
    },{maxAttempts:1})
  };
}
