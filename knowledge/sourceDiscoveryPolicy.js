import { createHash } from "node:crypto";

export const SOURCE_PROVIDERS = Object.freeze([
  "crossref",
  "pubmed",
  "public_web"
]);

export const DISCOVERY_LIMITS = Object.freeze({
  maxResults: 5,
  timeoutMs: 10000,
  maxQueryLength: 250,
  maxResponseBytes: 2000000
});

// Direct evidence retrieval is restricted to known public hosts.
// Other discovered links remain leads for manual inspection.
const evidenceHosts = new Set([
  "www.britannica.com", "www.justice.gov", "www.nasa.gov",
  "science.nasa.gov", "www.census.gov", "www.noaa.gov",
  "www.loc.gov", "www.npr.org", "apnews.com", "www.space.com",
  "www.nhtsa.gov", "www.ntsb.gov", "www.faa.gov", "www.usgs.gov",
  "www.weather.gov", "isp.idaho.gov", "itd.idaho.gov",
  "www.reuters.com", "www.bbc.com", "www.cbsnews.com",
  "www.nbcnews.com", "www.pbs.org", "www.cdc.gov", "www.nih.gov",
  "pubmed.ncbi.nlm.nih.gov"
]);

export function normalizeGapURL(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password ||
        u.port || u.href.length > 1500) return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_.*|gclid|fbclid|oc)$/i.test(k)) u.searchParams.delete(k);
    }
    return u.search ? null : u.href;
  } catch { return null; }
}

export function publicEvidenceURL(value) {
  const url = normalizeGapURL(value);
  if (!url) return null;
  const u = new URL(url);
  return evidenceHosts.has(u.hostname) && u.pathname !== "/" ? url : null;
}

export function normalizeDOI(value) {
  const doi = String(value ?? "")
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .toLowerCase();

  if (
    doi.length > 500 ||
    !/^10\.\d{4,9}\/[^\s]+$/.test(doi)
  ) {
    return null;
  }

  return doi;
}

export function normalizeSourceURL(value) {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      return null;
    }

    url.hash = "";

    return url.toString();

  } catch {
    return null;
  }
}

export function createSourceId({
  doi,
  url
}) {
  const identity = doi
    ? `doi:${doi}`
    : `url:${url}`;

  return createHash("sha256")
    .update(identity)
    .digest("hex");
}

export function buildSourceCandidate({
  provider,
  title,
  publisher,
  url,
  doi,
  publishedYear,
  publicationType
} = {}) {

  if (!SOURCE_PROVIDERS.includes(provider)) {
    throw new Error(
      "Unsupported research provider"
    );
  }

  const normalizedTitle =
    String(title ?? "").trim();

  if (!normalizedTitle) {
    throw new Error(
      "Source title required"
    );
  }

  const normalizedDOI =
    normalizeDOI(doi);

  const normalizedURL =
    normalizeSourceURL(
      normalizedDOI
        ? `https://doi.org/${normalizedDOI}`
        : url
    );

  if (!normalizedURL || (provider === "public_web" &&
      (normalizedDOI || publicEvidenceURL(normalizedURL) !== normalizedURL))) {
    throw new Error(
      "Invalid source URL"
    );
  }

  const year = Number(publishedYear);

  const validYear =
    Number.isInteger(year) &&
    year >= 1000 &&
    year <= new Date().getUTCFullYear() + 1;

  return {
    sourceId: createSourceId({
      doi: normalizedDOI,
      url: normalizedURL
    }),

    provider,

    title: normalizedTitle.slice(0, 500),

    publisher: String(
      publisher || "Unknown publisher"
    ).slice(0, 250),

    url: normalizedURL,

    doi: normalizedDOI,

    publishedYear:
      validYear ? year : null,

    publicationType: String(
      publicationType || "unknown"
    ).slice(0, 100),

    discoveryStatus: "discovered",

    reviewStatus: "pending",

    verified: false,

    sourceInspected: false,

    authenticityConfirmed: false,

    sharedRetrievalAllowed: false,

    schemaVersion: 1
  };
}

export function deduplicateSources(
  sources,
  limit = 5
) {
  const unique = new Map();

  for (const source of sources) {
    if (
      source?.sourceId &&
      !unique.has(source.sourceId)
    ) {
      unique.set(
        source.sourceId,
        source
      );
    }
  }

  const safeLimit = Math.max(
    1,
    Math.min(
      DISCOVERY_LIMITS.maxResults,
      Math.floor(Number(limit) || 5)
    )
  );

  return [...unique.values()]
    .slice(0, safeLimit);
}


// Separate deliberately excluded records from unresolved public review.

export function gapPrivacyExclusion(record){

  if(["private","restricted"].includes(record?.knowledgeScope))
    return "restricted";

  if(record&&(
      record.owner||record.ownerId||record.author_id||record.discord_user_id||
      record.athenaUserId||record.source_user_id||record.userAssociated||
      record.user_id||
      record.sourceUserId||
      record.userId||
      record.discordUserId||
      record.athena_user_id||
      (typeof record.source==="string"&&/^user:/i.test(record.source.trim()))
    )) return "user_associated";

  return null;
}

// A queue seed is discovery metadata, not verified knowledge.
export function publicGapSeed(record, knowledgeId) {
  if (gapPrivacyExclusion(record) || record?.platform !== "athena_autonomous" ||
      record.user_id !== null ||
      record.knowledgeScope !== "unclassified" ||
      record.verified !== false ||
      record.sharedRetrievalAllowed !== false ||
      record.verificationStatus !== "pending" ||
      !/^auto_[a-f0-9]{64}$/.test(knowledgeId)) return null;

  const source = normalizeGapURL(record.source);

  if (!source) return null;

  const u = new URL(source);

  if (!publicEvidenceURL(source) &&
      !(u.hostname === "doi.org" && normalizeDOI(source)) &&
      !(u.hostname === "news.google.com" &&
        /^\/(rss\/)?articles\//.test(u.pathname)) &&
      !(u.hostname === "spacenews.com" &&
        u.pathname !== "/")) return null;

  const topic = typeof record.title === "string"
    ? record.title.normalize("NFKC")
        .replace(/\s+/g," ").trim().slice(0,250)
    : "";

  if (topic.length < 3 ||
      /[\u0000-\u001f\u007f]/u.test(topic)) return null;

  return {
    key: createHash("sha256")
      .update(topic.toLowerCase()).digest("hex"),

    data: {
      topic,
      source,
      knowledgeId,
      status:"pending",
      nextAttemptAt:0,
      verified:false,
      sharedRetrievalAllowed:false
    }
  };
}

// Only reuse leads from the same public autonomous record and approved proposal.
export function gapReviewSources(task, target, record) {
  if (!target || !record || gapPrivacyExclusion(record) || target.proposalId !== task.proposalId ||
      target.topic !== task.topic || record.platform !== "athena_autonomous" ||
      record.user_id !== null ||
      !["general", "unclassified"].includes(record.knowledgeScope) ||
      typeof record.title !== "string" ||
      record.title.normalize("NFKC").replace(/\s+/g, " ").trim().slice(0,250) !== task.topic ||
      !normalizeGapURL(record.source) || normalizeGapURL(record.source) !== target.source) return [];

  const sources = [];

  const direct = (url, title) => {
    const clean = publicEvidenceURL(url);
    if (!clean) return;

    try {
      sources.push(buildSourceCandidate({
        provider: "public_web",
        title,
        publisher: new URL(clean).hostname,
        url: clean,
        publicationType: "public_document"
      }));
    } catch { /* invalid lead */ }
  };

  direct(target.source, target.topic);

  // Direct alternate leads are pending candidates, not corroboration.
  for (const url of (Array.isArray(record.alternateSources) ? record.alternateSources : []).slice(0, 5)) {
    direct(url, target.topic);
  }

  // Linked documents are leads, not verified corroboration. The parent must
  // also be a permitted public document; inspection still requires approval.
  for (const n of (Array.isArray(target.relatedLeads) ? target.relatedLeads : []).slice(0,12)) {
    if (publicEvidenceURL(n?.fromURL) && n?.title) direct(n.url,n.title);
  }

  for (const n of (Array.isArray(target.news) ? target.news : []).slice(0,12)) {
    if (n?.url && n?.title) direct(n.url, n.title);
  }

  for (const s of (Array.isArray(target.candidates) ? target.candidates : []).slice(0,8)) {
    if (!["crossref", "pubmed", "public_web"].includes(s?.provider)) continue;

    try {
      sources.push(buildSourceCandidate(s));
    } catch { /* invalid lead */ }
  }

  // Prioritize acquired text over uninspected search-result metadata.
  // The excerpt is still pending and does not prove source authenticity.
  const retained = new Set((Array.isArray(target.evidenceIntake) ? target.evidenceIntake.slice(-12) : [])
    .filter(s => s && typeof s.excerpt === "string" && s.excerpt.trim() &&
      s.excerpt.length <= 1800 && createHash("sha256").update(s.excerpt).digest("hex") === s.excerptHash)
    .map(s => s.url));
  for (const url of retained) direct(url, target.topic);
  return deduplicateSources(sources.sort((a,b) =>
    Number(retained.has(b.url)) - Number(retained.has(a.url))), task.maxSources);
}

// Only direct allowlisted result URLs become inspectable candidates.
export function directWebCandidates(data, limit = 5) {
  const candidates = [];
  for (const r of (Array.isArray(data?.web?.results) ? data.web.results.slice(0,20) : [])) {
    const url = publicEvidenceURL(r?.url);
    if (!url || typeof r.title !== "string" || !r.title.trim()) continue;
    try { candidates.push(buildSourceCandidate({ provider: "public_web", url,
      title: r.title, publisher: new URL(url).hostname, publicationType: "public_document" })); }
    catch { /* invalid search result */ }
  }
  return deduplicateSources(candidates, limit);
}
