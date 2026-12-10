import {
  getUnifiedKnowledgeContext
} from "./knowledgeContext.js";

import {
  tokenizeKnowledgeText,
  normalizeSearchText
} from "./knowledgeSearchPolicy.js";

const FAST_WAIT_MS = 2500;
const FULL_WAIT_MS = 8000;

const CONVERSATIONAL_REQUESTS = new Set([
  "",
  "hello",
  "hi",
  "hey",
  "good morning",
  "good evening",
  "good night",
  "how are you",
  "how are you doing",
  "how is it going",
  "can you hear me",
  "are you there",
  "are you listening",
  "tell me a joke",
  "what is your name",
  "what s your name"
]);

export function shouldRetrieveKnowledge(
  content
) {
  const normalized = normalizeSearchText(
    content
  )
    .replace(
      /\b(athena|atina|athina|athene)\b/g,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();

  if (
    CONVERSATIONAL_REQUESTS.has(
      normalized
    )
  ) {
    return false;
  }

  return tokenizeKnowledgeText(
    normalized
  ).length > 0;
}

function emptyResult(status, mode) {
  return {
    status,
    mode,
    recordCount: 0,
    context: "[]",
    records: [],
    instructions: ""
  };
}

let activeRetrieval = null;

export async function retrieveCognitiveKnowledge(
  content,
  options = {}
) {
  const mode =
    options.mode === "fast"
      ? "fast"
      : "full";

  if (
    process.env.ATHENA_UNIFIED_KNOWLEDGE !==
      "true"
  ) {
    return emptyResult(
      "disabled",
      mode
    );
  }

  if (!shouldRetrieveKnowledge(content)) {
    return emptyResult(
      "not_required",
      mode
    );
  }

  if (activeRetrieval) {
    return emptyResult(
      "busy",
      mode
    );
  }

  let timeout;

  const retrieval = Promise.resolve()
    .then(() =>
      getUnifiedKnowledgeContext(
        content,
        { mode }
      )
    );

  activeRetrieval = retrieval;

  const release = () => {
    if (activeRetrieval === retrieval) {
      activeRetrieval = null;
    }
  };

  retrieval.then(release, release);

  try {
    const result = await Promise.race([
      retrieval,

      new Promise(resolve => {
        timeout = setTimeout(
          () => resolve(
            emptyResult(
              "timeout",
              mode
            )
          ),
          mode === "fast" ? FAST_WAIT_MS : FULL_WAIT_MS
        );
      })
    ]);

    console.log(
      "[KnowledgeBridge]",
      JSON.stringify({
        mode,
        status: result.status,
        recordCount: result.recordCount
      })
    );

    return result;

  } catch (error) {
    console.warn(
      "[KnowledgeBridge] Retrieval failed:",
      error.message
    );

    return emptyResult(
      "unavailable",
      mode
    );

  } finally {
    clearTimeout(timeout);
  }
}

export function buildCognitiveKnowledgeBlock(
  result
) {
  if (
    !result ||
    result.status === "not_required"
  ) {
    return "";
  }

  if (
    result.status !== "found" ||
    result.recordCount === 0
  ) {
    return (
      "\n[KNOWLEDGE RETRIEVAL STATUS]\n" +
      "Status: " + result.status + "\n" +
      "No verified repository context was " +
      "supplied for this request.\n" +
      "Do not claim that the answer was " +
      "verified by the repository.\n" +
      "Use other available information " +
      "carefully and acknowledge uncertainty.\n" +
      "[END KNOWLEDGE RETRIEVAL STATUS]\n\n"
    );
  }

  return (
    "\n[VERIFIED KNOWLEDGE CONTEXT]\n" +
    result.instructions +
    "\n\n" +
    result.context +
    "\n[END VERIFIED KNOWLEDGE CONTEXT]\n\n"
  );
}
