import { createHash } from "node:crypto";

export const SOURCE_PROVIDERS = Object.freeze([
  "crossref",
  "pubmed"
]);

export const DISCOVERY_LIMITS = Object.freeze({
  maxResults: 5,
  timeoutMs: 10000,
  maxQueryLength: 250,
  maxResponseBytes: 2000000
});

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

  if (!normalizedURL) {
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
