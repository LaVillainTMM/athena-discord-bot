import {permittedStatisticURL} from "./officialStatistics.js";
import { researchFetch, runDirectWebJob, researchFailureCode } from "../lib/researchControl.js";
import { buildEventResearchPlan } from "./eventEvidencePolicy.js";
import {
  DISCOVERY_LIMITS,
  buildSourceCandidate,
  deduplicateSources,
  directWebCandidates,
  publicEvidenceURL
} from "./sourceDiscoveryPolicy.js";

const ALLOWED_HOSTS = new Set([
  "api.crossref.org",
  "eutils.ncbi.nlm.nih.gov",
  "api.search.brave.com",
  "api.nhtsa.gov",
  "api.worldbank.org"
]);

function validateQuery(value) {
  if (typeof value !== "string") {
    throw new Error(
      "Research query must be a string"
    );
  }

  const query = value
    .normalize("NFKC")
    .trim();

  if (
    !query ||
    query.length >
      DISCOVERY_LIMITS.maxQueryLength
  ) {
    throw new Error(
      "Invalid research query"
    );
  }

  return query;
}

function normalizeLimit(value) {
  return Math.max(
    1,
    Math.min(
      DISCOVERY_LIMITS.maxResults,
      Math.floor(Number(value) || 5)
    )
  );
}

export async function fetchResearchJSON(url) {
  const target = new URL(url);

  if (
    target.protocol !== "https:" ||
    !ALLOWED_HOSTS.has(target.hostname) ||
    target.username ||
    target.password ||
    target.port
  ) {
    throw new Error(
      "Research endpoint not permitted"
    );
  }

  if (target.hostname === "api.nhtsa.gov" &&
      (target.pathname !== "/recalls/campaignNumber" ||
       !/^\?campaignNumber=\d{2}V\d{6}$/.test(target.search) || target.hash)) {
    throw new Error("NHTSA endpoint not permitted");
  }

  if(target.hostname==="api.worldbank.org"&&!permittedStatisticURL(target.href))throw Error("Statistics endpoint not permitted");

  const brave = target.hostname === "api.search.brave.com";
  if (brave && (target.pathname !== "/res/v1/web/search" || !process.env.ATHENA_BRAVE_SEARCH_API_KEY)) {
    throw new Error("Direct web discovery not configured");
  }

  const response = await researchFetch(
    target,
    {
      method: "GET",

      redirect: "error",

      signal: AbortSignal.timeout(
        DISCOVERY_LIMITS.timeoutMs
      ),

      headers: {
        Accept: "application/json",
        ...(brave ? { "X-Subscription-Token": process.env.ATHENA_BRAVE_SEARCH_API_KEY } : {}),
        "User-Agent":
          "AthenaAI-Research/1.0"
      }
    }
  );

  if (!response.ok) {
    await response.body?.cancel();

    throw Object.assign(
      new Error(`Research HTTP ${response.status}`),
      {status:response.status}
    );
  }

  const reader =
    response.body.getReader();

  const chunks = [];

  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } =
        await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (
        totalBytes >
        DISCOVERY_LIMITS.maxResponseBytes
      ) {
        await reader.cancel();

        throw new Error(
          "Research response too large"
        );
      }

      chunks.push(Buffer.from(value));
    }

  } finally {
    reader.releaseLock();
  }

  return JSON.parse(
    Buffer.concat(chunks)
      .toString("utf8")
  );
}

export async function discoverCrossrefSources(
  query,
  limit = 5,
  offset = 0
) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100) {
    throw new Error("Invalid bounded research offset");
  }
  const url = new URL(
    "https://api.crossref.org/works"
  );

  url.searchParams.set(
    "query.bibliographic",
    validateQuery(query)
  );

  url.searchParams.set(
    "rows",
    String(normalizeLimit(limit))
  );

  if (offset) url.searchParams.set("offset", String(offset));

  const email =
    process.env.ATHENA_RESEARCH_EMAIL;

  if (email) {
    url.searchParams.set(
      "mailto",
      email
    );
  }

  const data =
    await fetchResearchJSON(url);

  const candidates = [];

  for (
    const item of
    data?.message?.items || []
  ) {
    try {
      candidates.push(
        buildSourceCandidate({
          provider: "crossref",

          title: item.title?.[0],

          publisher: item.publisher,

          url: item.URL,

          doi: item.DOI,

          publishedYear:
            item.published?.["date-parts"]
              ?.[0]?.[0],

          publicationType: item.type
        })
      );

    } catch {
      // Skip malformed source metadata.
    }
  }

  return deduplicateSources(
    candidates,
    limit
  );
}

export async function discoverPubMedSources(
  query,
  limit = 5
) {
  const base =
    "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";

  const searchURL = new URL(
    "esearch.fcgi",
    base
  );

  searchURL.searchParams.set(
    "db",
    "pubmed"
  );

  searchURL.searchParams.set(
    "term",
    validateQuery(query)
  );

  searchURL.searchParams.set(
    "retmode",
    "json"
  );

  searchURL.searchParams.set(
    "retmax",
    String(normalizeLimit(limit))
  );

  const search =
    await fetchResearchJSON(searchURL);

  const ids = (
    search?.esearchresult?.idlist || []
  )
    .filter(id =>
      /^\d+$/.test(String(id))
    )
    .slice(0, normalizeLimit(limit));

  if (ids.length === 0) {
    return [];
  }

  const summaryURL = new URL(
    "esummary.fcgi",
    base
  );

  summaryURL.searchParams.set(
    "db",
    "pubmed"
  );

  summaryURL.searchParams.set(
    "id",
    ids.join(",")
  );

  summaryURL.searchParams.set(
    "retmode",
    "json"
  );

  const data =
    await fetchResearchJSON(summaryURL);

  const candidates = [];

  for (const id of ids) {
    const item = data?.result?.[id];

    if (!item) continue;

    const doi = item.articleids
      ?.find(entry =>
        entry.idtype === "doi"
      )?.value;

    try {
      candidates.push({
        ...buildSourceCandidate({
          provider: "pubmed",

          title: item.title,

          publisher:
            item.fulljournalname ||
            item.source,

          url:
            `https://pubmed.ncbi.nlm.nih.gov/${id}/`,

          doi,

          publishedYear:
            String(item.pubdate || "")
              .match(/\b\d{4}\b/)?.[0],

          publicationType:
            item.pubtype?.[0]
        }),
        registryRecordId:String(id)
      });

    } catch {
      // Skip malformed source metadata.
    }
  }

  return deduplicateSources(
    candidates,
    limit
  );
}

export async function discoverResearchSources(
  task
) {
  if (
    process.env.ATHENA_SOURCE_DISCOVERY
      !== "true"
  ) {
    return {
      status: "disabled",
      sources: []
    };
  }

  if (
    !task ||
    task.knowledgeScope !== "general" ||
    task.status !== "pending" ||
    task.origin !== "authorized_manual"
  ) {
    throw new Error(
      "Research task not eligible"
    );
  }

  const query =
    validateQuery(task.topic);

  const limit =
    normalizeLimit(task.maxSources);

  const biomedical =
    /\b(medicine|biology|neuroscience|health|biochemistry|pharmacology)\b/i
      .test(`${task.subject || ""} ${query}`);

  const providers = biomedical
    ? [
        ["crossref", discoverCrossrefSources],
        ["pubmed", discoverPubMedSources]
      ]
    : [
        ["crossref", discoverCrossrefSources]
      ];

  const sources = [];
  const failures = [];

  // The task has already passed the explicit external-query approval gate.
  // Preserve slots for primary records as well as scientific context.
  if (process.env.ATHENA_BRAVE_SEARCH_API_KEY) {
    const plan = buildEventResearchPlan(query);
    const primary = plan.find(p => p.dimension === "official_findings") || plan[1] || plan[0];
    try {
      const result = await runDirectWebJob("interactive", async () => ({
        sources: await discoverDirectWebSources(primary?.query || query, Math.min(3, limit))
      }));
      sources.push(...(result.result?.sources || []));
    } catch { failures.push("public_web"); }
  }

  for (const [name, discover] of providers) {
    try {
      sources.push(
        ...await discover(query, limit)
      );

    } catch (error) {
      failures.push(name);

      console.warn(
        "[SourceDiscovery] Provider failed:",
        name,
        researchFailureCode(error)
      );
    }
  }

  // Interleave provider groups before applying the total cap, so a
  // single publisher search cannot consume every slot.
  const groups = [...new Set(sources.map(s=>s.provider))].map(provider=>sources.filter(s=>s.provider===provider));
  const interleaved = [];
  for (let i=0;i<limit;i++) for (const group of groups) if (group[i]) interleaved.push(group[i]);
  const uniqueSources = deduplicateSources(interleaved, limit);

  const status =
    uniqueSources.length > 0
      ? "discovered"
      : failures.length > 0
        ? "unavailable"
        : "no_sources";

  console.log(
    "[SourceDiscovery]",
    JSON.stringify({
      status,
      sourceCount: uniqueSources.length,
      failedProviders: failures
    })
  );

  return {
    status,
    sources: uniqueSources,
    failedProviders: failures
  };
}

// Opt-in direct publisher link discovery. Never treat search snippets as inspected evidence.
export async function discoverDirectWebSources(query, limit = 5) {
  if (!process.env.ATHENA_BRAVE_SEARCH_API_KEY) return [];
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", validateQuery(query));
  url.searchParams.set("count", "10");
  url.searchParams.set("safesearch", "strict");
  try {

    const data = await fetchResearchJSON(url);

    const raw = Array.isArray(data?.web?.results)
      ? data.web.results.slice(0,20)
      : [];

    const sources = directWebCandidates(
      data,limit
    );

    const policyEligible = raw.filter(r=>
      publicEvidenceURL(r?.url) &&
      typeof r.title === "string" &&
      r.title.trim()
    ).length;

    console.log(
      "[DirectWebDiscovery]",
      JSON.stringify({

        status:sources.length
          ? "leads_found"
          : "no_eligible_leads",

        rawCount:raw.length,
        policyEligible,
        accepted:sources.length
      })
    );

    return sources;

  } catch(error) {

    console.warn(
      "[DirectWebDiscovery]",
      JSON.stringify({
        status:researchFailureCode(error)
      })
    );

    throw error;
  }
}
