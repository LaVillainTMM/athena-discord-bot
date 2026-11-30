
import { createHash } from "node:crypto";

export const ACQUISITION_ORIGINS =
  Object.freeze([
    "authorized_manual",
    "knowledge_gap",
    "scheduled_research",
    "knowledge_reassessment"
  ]);

export const ACQUISITION_PRIORITIES =
  Object.freeze({
    low: 1,
    normal: 2,
    high: 3,
    critical: 4
  });

export const ACQUISITION_LIMITS =
  Object.freeze({
    maxTopicLength: 250,
    maxObjectiveLength: 2000,
    maxSourcesPerTask: 5,
    maxTasksPerCycle: 2,
    maxAttempts: 3,
    maxDailyTasks: 10
  });

export function normalizeResearchTopic(
  value
) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

export function createResearchTaskId(
  topic,
  subject,
  objective
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        normalizeResearchTopic(topic),
        normalizeResearchTopic(subject),
        normalizeResearchTopic(objective)
      ])
    )
    .digest("hex");
}

export function buildAcquisitionTask({
  topic,
  subject = "Unclassified",
  objective = "",
  origin = "authorized_manual",
  priority = "normal",
  requestedBy,
  knowledgeScope
} = {}) {

  const normalizedTopic =
    normalizeResearchTopic(topic);

  const normalizedSubject =
    normalizeResearchTopic(subject);

  const normalizedObjective =
    normalizeResearchTopic(objective);

  if (
    !normalizedTopic ||
    normalizedTopic.length >
      ACQUISITION_LIMITS.maxTopicLength
  ) {
    throw new Error(
      "Invalid research topic"
    );
  }

  if (
    !normalizedSubject ||
    normalizedSubject.length > 150
  ) {
    throw new Error(
      "Invalid research subject"
    );
  }

  if (
    !normalizedObjective ||
    normalizedObjective.length >
      ACQUISITION_LIMITS.maxObjectiveLength
  ) {
    throw new Error(
      "Invalid research objective"
    );
  }

  if (
    !ACQUISITION_ORIGINS.includes(origin)
  ) {
    throw new Error(
      "Invalid acquisition origin"
    );
  }

  if (
    !Object.hasOwn(
      ACQUISITION_PRIORITIES,
      priority
    )
  ) {
    throw new Error(
      "Invalid research priority"
    );
  }

  if (
    typeof requestedBy !== "string" ||
    !requestedBy.trim() ||
    requestedBy.length > 250
  ) {
    throw new Error(
      "Research requester is required"
    );
  }

  if (knowledgeScope !== "general") {
    throw new Error(
      "Only general knowledge research is permitted"
    );
  }

  return {
    taskId: createResearchTaskId(
      normalizedTopic,
      normalizedSubject,
      normalizedObjective
    ),

    topic: normalizedTopic,
    subject: normalizedSubject,
    objective: normalizedObjective,

    origin,
    priority,

    priorityScore:
      ACQUISITION_PRIORITIES[priority],

    requestedBy: requestedBy.trim(),

    knowledgeScope: "general",

    status: "pending",

    verified: false,
    sharedRetrievalAllowed: false,

    attempts: 0,

    maxAttempts:
      ACQUISITION_LIMITS.maxAttempts,

    maxSources:
      ACQUISITION_LIMITS.maxSourcesPerTask,

    schemaVersion: 1
  };
}
