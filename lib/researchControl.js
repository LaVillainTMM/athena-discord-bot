import { createHash, randomUUID } from "node:crypto";
import { firestore } from "../firebase.js";
export const HOUR = 3600000, DAY = 24 * HOUR;
const hash = s => createHash("sha256").update(s).digest("hex");
const jobs = firestore.collection("athena_research_jobs");
export async function runDueJob(name, interval, work, lease = 2 * HOUR) {
  const ref = jobs.doc(name), token = randomUUID();
  const claim = await firestore.runTransaction(async tx => {
    const d = (await tx.get(ref)).data() || {}, now = Date.now();
    if (d.leaseUntil > now) return { status: "busy" };
    if (name === "regional_history" && d.checkpoint?.blockedUntil > now) return { status: "provider_cooldown" };
    if (d.lastSuccessAt && now - d.lastSuccessAt < interval) return { status: "recent" };
    if (d.lastAttemptAt && now - d.lastAttemptAt < HOUR) return { status: "retry_wait" };
    tx.set(ref, { token, leaseUntil: now + lease, lastAttemptAt: now }, { merge: true });
    return { status: "claimed", checkpoint: d.checkpoint ?? null };
  });
  if (claim.status !== "claimed") {
    if (name.startsWith("regional_")) console.log(`[ResearchSchedule] ${name}: ${claim.status}`);
    return claim;
  }
  async function update(fields) {
    await firestore.runTransaction(async tx => {
      const d = (await tx.get(ref)).data();
      if (d?.token !== token) throw new Error("Research lease lost");
      tx.update(ref, fields);
    });
  }
  try {
    const result = await work(claim.checkpoint, checkpoint => update({ checkpoint, leaseUntil: Date.now() + lease }));
    await update({ lastSuccessAt: Date.now(), leaseUntil: 0, checkpoint: result?.checkpoint ?? null });
    console.log(`[ResearchSchedule] ${name}: completed`);
    return { status: "completed", result };
  } catch (err) {
    await update({ leaseUntil: 0 }).catch(() => {});
    console.warn(`[ResearchSchedule] ${name}: incomplete`, err.code || err.status || "failed");
    throw err;
  }
}
function researchURL(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("Invalid research URL");
  url.hash = "";
  const key = new URL(url);
  // Hash only: never store API keys or query URLs in the ledger.
  for (const k of [...key.searchParams.keys()]) {
    if (/^(utm_.*|gclid|fbclid|mailto|appid|api_key)$/i.test(k)) key.searchParams.delete(k);
  }
  key.searchParams.sort();
  const ref = firestore.collection("athena_research_url_attempts").doc(hash(key.href));
  return {url, ref};
}
const recentAttempts = (d,now) => (Array.isArray(d?.attempts) ? d.attempts : []).filter(t=>Number.isFinite(t) && now-t<DAY);

// Advisory only: actual fetch still reserves an attempt transactionally.
// Bound the read batch, deduplicate ledger keys and never expose URL secrets.
export async function availableResearchURLs(values) {
  const candidates = [...new Set(values)].slice(0,12).map(value=>({value,...researchURL(value)}));
  if (!candidates.length) return [];
  const refs = [...new Map(candidates.map(c=>[c.ref.path,c.ref])).values()];
  const snapshots = await firestore.getAll(...refs);
  const now=Date.now();
  const allowed = new Set(refs.filter((r,i)=>recentAttempts(snapshots[i].data(),now).length<2).map(r=>r.path));
  return candidates.filter(c=>allowed.has(c.ref.path)).map(c=>c.value);
}
export async function researchFetch(value, options = {}) {
  const {url, ref} = researchURL(value);
  const allowed = await firestore.runTransaction(async tx => {
    const now = Date.now(), d = (await tx.get(ref)).data() || {};
    const times = recentAttempts(d,now);
    if (times.length >= 2) return false;
    tx.set(ref, { attempts: [...times, now], host: url.hostname, updatedAt: now });
    return true;
  });
  if (!allowed) throw Object.assign(new Error("24h source attempt limit"), { code: "SOURCE_LIMIT" });
  return fetch(url, { ...options, redirect: "error", signal: options.signal || AbortSignal.timeout(15000) });
}
export async function regionalSweep(name, interval, regions, visit) {
  return runDueJob(name, interval, async (checkpoint, save) => {
    const done = new Set(checkpoint?.regions || []);
    for (const region of regions) {
      if (done.has(region.name)) continue;
      try { await visit(region); }
      catch (err) {
        console.warn(`[ResearchSchedule] ${name}: ${region.name} incomplete`, err.code || err.status || "failed");
        if ([401,403,429].includes(err.status)) {
          if (name === "regional_history") await save({regions:[...done],blockedUntil:Date.now()+DAY});
          break;
        }
        continue;
      }
      done.add(region.name);
      await save({ regions: [...done] });
      console.log(`[ResearchSchedule] ${name}: ${done.size}/${regions.length}`);
    }
    if (done.size !== regions.length) throw new Error("Regional sweep incomplete");
    return { checkpoint: null, visited: done.size };
  });
}
