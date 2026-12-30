import { createHash, randomUUID } from "node:crypto";
import { firestore } from "../firebase.js";
export const HOUR = 3600000, DAY = 24 * HOUR;
const hash = s => createHash("sha256").update(s).digest("hex");
const jobs = firestore.collection("athena_research_jobs");
export async function runDueJob(name, interval, work, lease = 2 * HOUR, retryInterval = HOUR) {
  const ref = jobs.doc(name), token = randomUUID();
  const claim = await firestore.runTransaction(async tx => {
    const d = (await tx.get(ref)).data() || {}, now = Date.now();
    if (d.leaseUntil > now) return { status: "busy" };
    if (["regional_history","regional_deep"].includes(name) && d.checkpoint?.blockedUntil > now) return { status: "provider_cooldown" };
    if (d.lastSuccessAt && now - d.lastSuccessAt < interval) return { status: "recent" };
    if (name === "regional_news") {
      const provider = providerRef(new URL("https://news.google.com/rss/search"));
      if ((await tx.get(provider)).data()?.blockedUntil > now) return { status: "provider_cooldown" };
    }
    if (d.lastAttemptAt && now - d.lastAttemptAt < retryInterval) return { status: "retry_wait" };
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
    const outcome = [
      "sources_discovered_pending_review",
      "existing_leads_pending_review",
      "sources_unavailable",
      "no_sources_yet"
    ].includes(result?.outcome)
      ? result.outcome : "job_completed";

    await update({
      lastSuccessAt:Date.now(),
      leaseUntil:0,
      checkpoint:result?.checkpoint ?? null,
      lastOutcome:outcome
    });

    console.log(
      `[ResearchSchedule] ${name}: completed (${outcome})`
    );
    return { status: "completed", result };
  } catch (err) {
    await update({ leaseUntil: 0 }).catch(() => {});
    console.warn(`[ResearchSchedule] ${name}: incomplete`, err.code || err.status || "failed");
    throw err;
  }
}
// Separate autonomous and interactive research allowances.

export function runDirectWebJob(lane, work) {

  if (!['background','interactive'].includes(lane)) {
    throw Error('Invalid search lane');
  }

  const name = lane === 'background'
    ? 'direct_web_discovery'
    : 'direct_web_interactive';

  return runDueJob(
    name, 2*HOUR, work, 2*HOUR, 2*HOUR
  );
}

// Never expose provider response bodies,
// credentials or raw error messages.

export function researchFailureCode(error) {

  if (
    Number.isInteger(error?.status) &&
    error.status >= 400 &&
    error.status <= 599
  ) {
    return 'http_' + error.status;
  }

  if (
    ['SOURCE_LIMIT','PROVIDER_COOLDOWN','PROVIDER_PACED']
      .includes(error?.code)
  ) {
    return error.code.toLowerCase();
  }

  if (
    ['TimeoutError','AbortError']
      .includes(error?.name)
  ) {
    return 'timeout';
  }

  return 'unavailable';
}

function providerRef(url) {

  const key =
    url.hostname === 'api.search.brave.com' &&
    url.pathname === '/res/v1/web/search'
      ? 'brave_search'

      : url.hostname === 'news.google.com' &&
        url.pathname === '/rss/search'
          ? 'google_news_rss'
          : url.hostname === 'api.nhtsa.gov' &&
            url.pathname === '/recalls/campaignNumber'
              ? 'nhtsa_recalls' : url.hostname === 'api.worldbank.org' ? 'world_bank_statistics' : null;

  return key
    ? firestore
        .collection('athena_research_provider_state')
        .doc(key)
    : null;
}

export function providerBlockedUntil(
  status,retryAfter,now
) {

  const delay =
    status === 429 ? 15*60000 :
    status === 503 ? 5*60000 :
    [401,403].includes(status) ? DAY : 0;

  if (!delay) return 0;

  const header =
    String(retryAfter ?? '').trim();

  const time = /^\d+$/.test(header)
    ? now + Number(header)*1000
    : Date.parse(header);

  return Math.max(
    now+delay,
    Number.isSafeInteger(time) ? time : 0
  );
}

export function gapRetryPlan(
  previous,count,allFailed
) {

  const prior =
    Number.isSafeInteger(previous) && previous >= 0
      ? Math.min(30,previous)
      : 0;

  const quietPasses =
    count > 0
      ? 0
      : allFailed
        ? prior
        : Math.min(30,prior+1);

  return {
    quietPasses,
    delay: allFailed
      ? HOUR
      : quietPasses >= 3
        ? 3*DAY
        : DAY
  };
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
  const provider = providerRef(url);

  const news =
    url.hostname==="news.google.com" &&
    url.pathname==="/rss/search";

  const allowed = await firestore.runTransaction(async tx => {

    const now = Date.now();
    const d = (await tx.get(ref)).data() || {};

    const state=provider
      ? (await tx.get(provider)).data()||{} : {};

    if (state.blockedUntil > now) return "cooldown";
    if (news && state.nextAllowedAt > now) return "paced";

    const times = recentAttempts(d,now);

    if (times.length >= 2) return "limit";

    tx.set(ref,{
      attempts:[...times,now],
      host:url.hostname,
      updatedAt:now
    });

    if (news)
      tx.set(provider,{
        nextAllowedAt:now+5000
      },{merge:true});

    return "ready";
  });

  if (allowed === "cooldown") {
    throw Object.assign(
      Error("Provider cooldown"),
      {code:"PROVIDER_COOLDOWN"}
    );
  }

  if (allowed === "paced") {
    throw Object.assign(
      Error("Provider pacing"),
      {code:"PROVIDER_PACED"}
    );
  }

  if (allowed === "limit") {
    throw Object.assign(
      Error("24h source attempt limit"),
      {code:"SOURCE_LIMIT"}
    );
  }

  const response = await fetch(url,{
    ...options,
    redirect:"error",
    signal:options.signal || AbortSignal.timeout(15000)
  });

  const until = provider && providerBlockedUntil(
    response.status,
    response.headers.get("retry-after"),
    Date.now()
  );

  if (until) {
    let effectiveUntil=until;

    try {

      await firestore.runTransaction(async tx=>{

        const previous=(await tx.get(provider)).data()||{};
        const now=Date.now();

        const strikes=response.status===429
          ? Math.min(8,(
              now-(previous.lastRateLimitAt||0)<DAY
                ? (Number(previous.rateLimitStrikes)||0)
                : 0
            )+1)
          : 0;

        const adaptive=strikes
          ? now+Math.min(DAY,900000*2**(strikes-1))
          : 0;

        const blockedUntil=Math.max(previous.blockedUntil||0,until,adaptive);
        tx.set(provider,{
          blockedUntil,
          ...(strikes ? {
            rateLimitStrikes:strikes,
            lastRateLimitAt:now
          } : {}),
          lastStatus:response.status,
          updatedAt:Date.now()
        },{merge:true});
        return blockedUntil;
      }).then(value=>{effectiveUntil=value;});

    } catch(error) {

      await response.body?.cancel().catch(()=>{});
      throw error;
    }

    console.warn(
      "[ResearchProviderCooldown]",
      JSON.stringify({
        host:url.hostname,
        status:response.status,
        blockedUntil:effectiveUntil
      })
    );
  }

  return response;
}
export async function regionalSweep(name, interval, regions, visit) {
  return runDueJob(name, interval, async (checkpoint, save) => {
    const done = new Set(checkpoint?.regions || []);
    for (const region of regions) {
      if (done.has(region.name)) continue;
      try { await visit(region); }
      catch (err) {
        console.warn(`[ResearchSchedule] ${name}: ${region.name} incomplete`, err.code || err.status || "failed");
        if (["PROVIDER_COOLDOWN","PROVIDER_PACED"].includes(err.code) || [401,402,403,429,503].includes(err.status)) {
          if (name === "regional_history") await save({regions:[...done],blockedUntil:Date.now()+DAY});

          if (name === "regional_deep" && err.status===402)
            await save({
              regions:[...done],
              blockedUntil:Date.now()+DAY,
              blockedReason:"payment_required"
            });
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
