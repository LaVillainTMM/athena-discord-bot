import { submitResearchProposal } from "../knowledge/researchIntakeRepository.js";

// Compatibility entry point for existing curriculum callers.
// Parent titles and arbitrary metadata are deliberately not persisted.
export async function enqueueSubject(subject, _parentTitle = null, meta = {}) {
  const result = await submitResearchProposal({
    topic: subject,
    origin: "legacy_subject",
    subjectType: meta?.subjectType === "practical" ? "practical" : "entity"
  });

  return result.created;
}

// Preserve the legacy queue without executing its unreviewed requests.
export function startDeepResearchWorker() {
  console.log("[DeepResearch] Legacy execution paused; proposals require operator review.");
}
