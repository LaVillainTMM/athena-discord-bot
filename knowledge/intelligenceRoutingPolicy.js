import { isInvestigationRequest } from "./investigationContext.js";
import {
  normalizeSearchText
} from "./knowledgeSearchPolicy.js";

const CONVERSATIONAL_REQUESTS = new Set([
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

const COMPLEX_REQUEST =
  /\b(compare|contrast|analyze|analyse|evaluate|prove|derive|research|investigate|calculate|design|develop|diagnose|treat|legal|medical|financial|investment|evidence|sources|citations|why|how)\b/i;

const TIME_SENSITIVE_REQUEST =
  /\b(today|tonight|tomorrow|yesterday|latest|current|currently|recent|news|weather|price|president|now|time|date|year)\b/i;

const PERSONAL_REQUEST =
  /\b(my|mine|our|ours|your|yours|remember|memory|conversation|server|discord|said)\b/i;

const FOLLOW_UP_REQUEST =
  /\b(it|this|that|these|those|they|them|previous)\b/i;

const SIMPLE_FACTUAL_REQUEST =
  /^(what is|what are|who is|who was|define)\s+.+$/i;

export function classifyIntelligenceRequest(
  content
) {
  const original = normalizeSearchText(
    content
  );

  const text = original
    .replace(
      /\b(athena|atina|athina|athene)\b/g,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();

  const wordCount = text
    ? text.split(" ").length
    : 0;

  if (
    (!text &&
      /\b(athena|atina|athina|athene)\b/
        .test(original)) ||
    CONVERSATIONAL_REQUESTS.has(text)
  ) {
    return {
      mode: "fast",
      requestType: "conversation",
      requiresEvidence: false,
      reason: "simple_conversation"
    };
  }

  if (
    !text ||
    wordCount > 12 ||
    isInvestigationRequest(text) ||
    COMPLEX_REQUEST.test(text) ||
    TIME_SENSITIVE_REQUEST.test(text) ||
    PERSONAL_REQUEST.test(text) ||
    FOLLOW_UP_REQUEST.test(text)
  ) {
    return {
      mode: "full",
      requestType: "complex",
      requiresEvidence: true,
      reason: "full_context_required"
    };
  }

  if (SIMPLE_FACTUAL_REQUEST.test(text)) {
    return {
      mode: "fast",
      requestType: "factual",
      requiresEvidence: true,
      reason: "simple_factual_candidate"
    };
  }

  return {
    mode: "full",
    requestType: "general",
    requiresEvidence: true,
    reason: "default_full_pathway"
  };
}

export function assessFastKnowledge(
  routing,
  knowledgeResult
) {
  if (routing.mode !== "fast") {
    return {
      allowed: false,
      escalate: true,
      reason: "full_pathway_required"
    };
  }

  if (!routing.requiresEvidence) {
    return {
      allowed: true,
      escalate: false,
      reason: "conversation"
    };
  }

  if (
    !knowledgeResult ||
    knowledgeResult.status !== "found" ||
    knowledgeResult.recordCount < 1 ||
    !Array.isArray(knowledgeResult.records)
  ) {
    return {
      allowed: false,
      escalate: true,
      reason: "verified_context_unavailable"
    };
  }

  const eligible = knowledgeResult.records
    .some(record =>
      typeof record.content === "string" &&
      record.content.trim().length > 0 &&
      Number(record.relevanceScore) >= 8 &&
      Array.isArray(record.citations) &&
      record.citations.length >= 2 &&
      [
        "established_fact",
        "directly_verified",
        "strongly_supported",
        "scientific_theory"
      ].includes(record.classification)
    );

  return {
    allowed: eligible,
    escalate: !eligible,
    reason: eligible
      ? "verified_context_available"
      : "additional_evidence_required"
  };
}
