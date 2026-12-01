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
  relatedSubjects = [],
  concepts = [],
  source = "unknown",
  evidence = []
}) {

  const classification = classifyNewClaim({
    subject,
    category,
    relatedSubjects,
    concepts
  });

  const result = await registerClaim({
    title,
    claim: content,
    subject: classification.subject,
    category: classification.category,
    domains: classification.domains,
    subjects: classification.subjects,
    concepts: classification.concepts,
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

export {
  RELATIONSHIP_TYPES,
  normalizeRelationshipType,
  createRelationship
} from "./knowledgeRelationships.js";

export {
  registerKnowledgeRelationship,
  refreshRelationshipVerification,
  getKnowledgeRelationships
} from "./knowledgeGraph.js";

export {
  KNOWLEDGE_TAXONOMY,
  getAllSubjects,
  getSubjectDomains,
  getSubjectHierarchy
} from "./knowledgeTaxonomy.js";
export {
  CACHE_SCHEMA_VERSION,
  KNOWLEDGE_CACHE_PATH,
  CACHE_TTL_MS,
  isCacheEligible,
  createIntegrityHash,
  buildCacheRecord,
  validateCacheRecord
} from "./knowledgeSyncPolicy.js";

export {
  synchronizeKnowledgeRecord,
  getSynchronizedKnowledge,
  synchronizePendingKnowledge
} from "./knowledgeSync.js";
export {
  invalidateKnowledgeCache
} from "./knowledgeSync.js";
export {
  runKnowledgeSyncCycle,
  startKnowledgeSyncWorker,
  stopKnowledgeSyncWorker,
  getKnowledgeSyncStatus
} from "./knowledgeSyncWorker.js";
export {
  normalizeSearchText,
  tokenizeKnowledgeText,
  isSearchableKnowledge,
  buildKnowledgeSearchTerms,
  scoreKnowledgeRelevance,
  rankKnowledgeRecords
} from "./knowledgeSearchPolicy.js";

export {
  searchKnowledge
} from "./knowledgeSearch.js";
export {
  isUsableEvidence,
  buildEvidenceCitation,
  buildKnowledgeContextEntry,
  formatKnowledgeContext,
  KNOWLEDGE_CONTEXT_INSTRUCTIONS
} from "./knowledgeContextPolicy.js";

export {
  retrieveVerifiedEvidence,
  getUnifiedKnowledgeContext
} from "./knowledgeContext.js";
export {
  shouldRetrieveKnowledge,
  retrieveCognitiveKnowledge,
  buildCognitiveKnowledgeBlock
} from "./knowledgeBridge.js";
export {
  classifyIntelligenceRequest,
  assessFastKnowledge
} from "./intelligenceRoutingPolicy.js";
export {
  ACQUISITION_ORIGINS,
  ACQUISITION_PRIORITIES,
  ACQUISITION_LIMITS,
  normalizeResearchTopic,
  createResearchTaskId,
  buildAcquisitionTask
} from "./knowledgeAcquisitionPolicy.js";

export {
  enqueueResearchTask,
  getPendingResearchTasks,
  cancelResearchTask
} from "./knowledgeAcquisition.js";
export {
  SOURCE_PROVIDERS,
  DISCOVERY_LIMITS,
  normalizeDOI,
  normalizeSourceURL,
  createSourceId,
  buildSourceCandidate,
  deduplicateSources
} from "./sourceDiscoveryPolicy.js";

export {
  discoverCrossrefSources,
  discoverPubMedSources,
  discoverResearchSources
} from "./sourceDiscovery.js";

export {
  discoverAuthorizedTask
} from "./sourceDiscoveryRepository.js";
export {
  INSPECTION_LIMITS,
  SOURCE_CONTENT_TYPES,
  PROPOSED_RELATIONS,
  hashSourceContent,
  buildSourceSnapshot,
  validateSourceSnapshot,
  buildClaimCandidate
} from "./evidenceInspectionPolicy.js";

export {
  registerSourceSnapshot,
  registerExtractedClaims
} from "./evidenceInspection.js";
export {
  EXTRACTION_LIMITS,
  CLAIM_EXTRACTION_INSTRUCTIONS,
  buildExtractionPrompt,
  parseExtractionResponse,
  validateExtractedClaims
} from "./claimExtractionPolicy.js";

export {
  extractAuthorizedSnapshot
} from "./claimExtraction.js";
export {
  requireRegistrationId,
  validateCandidateProvenance,
  canAssociateClaim,
  buildRegistrationPayload
} from "./claimRegistrationPolicy.js";

export {
  registerResearchCandidate
} from "./claimRegistration.js";
export {
  REVIEW_ACTIONS,
  parseAuthorizedUIDs,
  isAuthorizedReviewer,
  validateReviewAction,
  requireReviewNotes,
  buildSourceApproval,
  buildCandidatePrivacyApproval
} from "./knowledgeAuthorizationPolicy.js";

export {
  requireKnowledgeReviewer
} from "./knowledgeAuthorization.js";

export {
  approveSourceProcessing,
  approveCandidatePrivacy
} from "./knowledgeSourceApproval.js";
export {
  REVIEW_SOURCE_TYPES,
  REVIEW_RELATIONS,
  REVIEW_DECISIONS,
  createIndependenceGroup,
  buildEvidenceReview,
  validateEvidenceProvenance
} from "./evidenceReviewPolicy.js";

export {
  reviewKnowledgeEvidence
} from "./evidenceReview.js";
export {
  PROMOTION_CLASSIFICATIONS,
  buildPromotionApproval,
  validatePromotionClaim,
  validateEvidenceReviewAudit,
  buildPromotionState
} from "./knowledgePromotionPolicy.js";
export {
  isSharedKnowledgeAuthorized,
  buildSharingApproval,
  isEvidenceSharingAuthorized
} from "./knowledgeSharingPolicy.js";
export {
  sameEvidenceIds,
  validateDistributionRecord,
  validatePromotionAudit,
  buildDistributionState,
  buildEvidenceDistributionState,
  buildRevocationApproval,
  buildRevokedDistributionState
} from "./knowledgeDistributionPolicy.js";

export {
  authorizeKnowledgeSharing,
  revokeKnowledgeSharing
} from "./knowledgeDistribution.js";
