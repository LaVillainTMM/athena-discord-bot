// Preserve first recorded verification, not a claim about first learning.
export function timelineCore(saved){
  if(!saved || typeof saved!=='object' || Array.isArray(saved)) return null;
  const {firstVerifiedAt,...core}=saved;
  if(!Number.isSafeInteger(core.checkedAt)||core.checkedAt<0) return null;
  if(Object.hasOwn(saved,'firstVerifiedAt') && firstVerifiedAt!==null &&
     (!Number.isSafeInteger(firstVerifiedAt)||firstVerifiedAt<0||firstVerifiedAt>core.checkedAt)) return null;
  return core;
}

export async function saveVerification(db,ref,fact,validate){
  return db.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    const prior=snap.data();
    const valid=prior && validate(prior,prior.checkedAt);

    // Do not let a delayed concurrent response replace a newer check.

    if(valid && valid.checkedAt>fact.checkedAt) return valid;

    const firstVerifiedAt=snap.exists
      ? (valid?.firstVerifiedAt ?? null)
      : fact.checkedAt;

    const next={...fact,firstVerifiedAt};
    tx.set(ref,next);
    return next;
  });
}

export function newOnDay(record,today,day){
  return Number.isSafeInteger(record.firstVerifiedAt) &&
    record.firstVerifiedAt>=0 && record.firstVerifiedAt<=record.checkedAt &&
    day(record.firstVerifiedAt)===today;
}
