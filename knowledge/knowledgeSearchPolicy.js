import {
  isSharedKnowledgeAuthorized
} from "./knowledgeSharingPolicy.js";

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are",
  "was", "were", "be", "been",
  "of", "to", "in", "on", "at",
  "for", "from", "and", "or",
  "with", "by", "that", "this",
  "it", "as", "can", "could",
  "would", "should", "what",
  "which", "who", "where",
  "when", "why", "how",
  "me", "you", "your", "my",
  "tell", "explain", "about",
  "please", "athena", "atina",
  "athina", "athene"
]);

const APPROVED_CLASSIFICATIONS = new Set([
  "established_fact",
  "directly_verified",
  "strongly_supported",
  "scientific_theory"
]);

export function normalizeSearchText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeKnowledgeText(value) {
  const normalized = normalizeSearchText(value);

  if (!normalized) return [];

  return [
    ...new Set(
      normalized
        .split(" ")
        .filter(word =>
          word.length >= 2 &&
          !STOP_WORDS.has(word)
        )
    )
  ];
}

export function isSearchableKnowledge(record) {
  return Boolean(
    record &&
    record.verified === true &&
    record.verificationStatus === "verified" &&
    APPROVED_CLASSIFICATIONS.has(
      record.classification
    ) &&
    Number.isSafeInteger(record.revision) &&
    record.revision >= 1 &&
    typeof record.content === "string" &&
    record.content.trim().length > 0 &&
    Array.isArray(record.evidenceIds) &&
    record.evidenceIds.length > 0
  );
}

export function buildKnowledgeSearchTerms(record) {
  const fields = [
    record.title,
    record.subject,
    record.category,
    ...(record.subjects || []),
    ...(record.domains || []),
    ...(record.concepts || []),
    record.content
  ];

  return [
    ...new Set(
      fields.flatMap(
        tokenizeKnowledgeText
      )
    )
  ].slice(0, 150);
}

export function scoreKnowledgeRelevance(
  query,
  record
) {
  if (!isSearchableKnowledge(record)) {
    return 0;
  }

  const queryTerms =
    tokenizeKnowledgeText(query);

  if (queryTerms.length === 0) {
    return 0;
  }

  const fields = [
    {
      terms: tokenizeKnowledgeText(
        record.title
      ),
      weight: 8
    },
    {
      terms: tokenizeKnowledgeText(
        (record.concepts || []).join(" ")
      ),
      weight: 6
    },
    {
      terms: tokenizeKnowledgeText(
        [
          record.subject,
          ...(record.subjects || [])
        ].join(" ")
      ),
      weight: 5
    },
    {
      terms: tokenizeKnowledgeText(
        record.category
      ),
      weight: 3
    },
    {
      terms: tokenizeKnowledgeText(
        record.content
      ),
      weight: 2
    }
  ];

  let score = 0;
  let matchedTerms = 0;

  for (const term of queryTerms) {
    let matched = false;

    for (const field of fields) {
      if (field.terms.includes(term)) {
        score += field.weight;
        matched = true;
      }
    }

    if (matched) {
      matchedTerms++;
    }
  }

  if (matchedTerms === 0) {
    return 0;
  }

  const coverage =
    matchedTerms / queryTerms.length;

  return Number(
    (score * coverage).toFixed(2)
  );
}

export function rankKnowledgeRecords(
  query,
  records,
  limit = 5
) {
  const safeLimit = Math.max(
    1,
    Math.min(
      20,
      Math.floor(Number(limit) || 5)
    )
  );

  return records
    .filter(isSearchableKnowledge)
    .map(record => ({
      ...record,
      relevanceScore:
        scoreKnowledgeRelevance(
          query,
          record
        )
    }))
    .filter(record =>
      record.relevanceScore > 0
    )
    .sort((a, b) =>
      b.relevanceScore -
      a.relevanceScore
    )
    .slice(0, safeLimit);
}
