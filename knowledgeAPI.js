// knowledgeAPI.js — Full knowledge management API for Athena Discord Bot

import { storeNewKnowledge, startAutonomousLearning } from "./lib/knowledgeUpdater.js";
import { fetchFact } from "./lib/fetchFact.js";
import {
  retrieveCognitiveKnowledge
} from "./knowledge/knowledgeBridge.js";


/**
 * Retrieve authorized knowledge relevant
 * to a specific request.
 *
 * Never return the entire knowledge
 * collection or unverified legacy data.
 */
export async function getKnowledgeBase(
  query = ""
) {

  if (
    typeof query !== "string" ||
    !query.trim()
  ) {
    return [];
  }

  try {

    const result =
      await retrieveCognitiveKnowledge(
        query.trim(),
        { mode: "full" }
      );

    if (result.status !== "found") {
      return [];
    }

    return result.records.map(
      record => JSON.stringify(record)
    );

  } catch (error) {

    console.warn(
      "[KnowledgeAPI] Retrieval unavailable:",
      error.code || "retrieval_failed"
    );

    return [];
  }
}


/**
 * Store a new knowledge entry from any source.
 */
export const knowledgeAPI = {
  storeNewKnowledge: async ({
    title,
    body,
    sourceUserId = null,
    platform = "discord",
    verified = true,
    explanation = null,
  }) => {
    try {
      await storeNewKnowledge({
        title,
        body,
        source: sourceUserId ? `user:${sourceUserId}` : "autonomous",
        verified,
        explanation,
      });
      
      console.log("[KnowledgeAPI] Stored:", title);
    } catch (err) {
      console.error("[KnowledgeAPI] Failed to store knowledge:", err.message);
    }
  },
};

/**
 * Start the autonomous learning loop.
 * Fetches a new fact every 60 seconds and stores it.
 */
export function startKnowledgeLearning() {
  console.log("[KnowledgeAPI] Starting autonomous learning...");
  startAutonomousLearning(fetchFact);
}
