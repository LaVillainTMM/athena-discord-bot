import {
  firestore
} from "../firebase.js";

import {
  COLLECTIONS
} from "./knowledgeRepository.js";

import {
  getSynchronizedKnowledge
} from "./knowledgeSync.js";

import {
  tokenizeKnowledgeText,
  isSearchableKnowledge,
  rankKnowledgeRecords
} from "./knowledgeSearchPolicy.js";

const MAX_QUERY_TERMS = 10;
const MAX_CANDIDATES = 30;
const MAX_RESULTS = 5;

export async function searchKnowledge(
  query,
  options = {}
) {
  const startedAt = Date.now();

  const terms = tokenizeKnowledgeText(
    String(query ?? "").slice(0, 2000)
  ).slice(0, MAX_QUERY_TERMS);

  const limit = Math.max(
    1,
    Math.min(
      MAX_RESULTS,
      Math.floor(
        Number(options.limit) ||
        MAX_RESULTS
      )
    )
  );

  if (terms.length === 0) {
    return {
      status: "empty_query",
      records: [],
      durationMs: 0
    };
  }

  try {
    const snapshot = await firestore
      .collection(COLLECTIONS.knowledge)
      .where(
        "searchTerms",
        "array-contains-any",
        terms
      )
      .limit(MAX_CANDIDATES)
      .get();

    const candidates = snapshot.docs
      .map(doc => ({
        ...doc.data(),
        knowledgeId: doc.id
      }))
      .filter(isSearchableKnowledge);

    const ranked = rankKnowledgeRecords(
      query,
      candidates,
      limit
    );

    const records = [];

    for (const candidate of ranked) {
      try {
        const current =
          await getSynchronizedKnowledge(
            candidate.knowledgeId
          );

        if (
          current &&
          isSearchableKnowledge(current) &&
          current.revision ===
            candidate.revision
        ) {
          records.push({
            ...current,
            relevanceScore:
              candidate.relevanceScore
          });
        }

      } catch (error) {
        console.warn(
          "[KnowledgeSearch] Record unavailable:",
          candidate.knowledgeId,
          error.message
        );
      }
    }

    const result = {
      status:
        records.length > 0
          ? "found"
          : "no_matching_knowledge",
      candidateCount: candidates.length,
      records,
      durationMs: Date.now() - startedAt
    };

    console.log(
      "[KnowledgeSearch]",
      JSON.stringify({
        status: result.status,
        candidateCount:
          result.candidateCount,
        returned: records.length,
        durationMs: result.durationMs
      })
    );

    return result;

  } catch (error) {
    console.error(
      "[KnowledgeSearch] Failed:",
      error.message
    );

    return {
      status: "unavailable",
      records: [],
      durationMs: Date.now() - startedAt
    };
  }
}
