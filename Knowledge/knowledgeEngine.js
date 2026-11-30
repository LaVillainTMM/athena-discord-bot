import {
  registerClaim,
  getKnowledgeRecord,
  getPendingClaims
} from "./knowledgeRepository.js";

import {
  classifyNewClaim
} from "./knowledgeClassifier.js";

export async function learnKnowledge({
  title,
  content,
  subject,
  category,
  source = "unknown",
  evidence = []
}) {
  const classification = classifyNewClaim({
    subject,
    category
  });

  const result = await registerClaim({
    title,
    claim: content,
    subject: classification.subject,
    category: classification.category,
    source,
    evidence
  });

  console.log(
    `[KnowledgeEngine] Claim ${result.status}: ` +
    result.knowledgeId
  );

  return result;
}

export async function retrieveKnowledge(knowledgeId) {
  return getKnowledgeRecord(knowledgeId);
}

export async function getLearningQueue(limit = 10) {
  return getPendingClaims(limit);
}

export {
  registerEvidence,
  getClaimEvidence
} from "./evidenceManager.js";

export {
  validateKnowledge,
  evaluateEvidence
} from "./knowledgeValidator.js";

export {
  promoteKnowledge
} from "./knowledgeRevision.js";

export {
  getPendingLearningTasks,
  processLearningQueue
} from "./knowledgeLearningQueue.js";



