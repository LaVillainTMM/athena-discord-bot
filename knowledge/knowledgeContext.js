import {
  isEvidenceSharingAuthorized
} from "./knowledgeSharingPolicy.js";

import {
  searchKnowledge
} from "./knowledgeSearch.js";

import {
  getClaimEvidence
} from "./evidenceManager.js";

import {
  evaluateEvidence
} from "./knowledgeValidator.js";

import {
  getKnowledgeRecord
} from "./knowledgeRepository.js";

import {
  isSearchableKnowledge
} from "./knowledgeSearchPolicy.js";

import {
  isUsableEvidence,
  buildKnowledgeContextEntry,
  formatKnowledgeContext,
  KNOWLEDGE_CONTEXT_INSTRUCTIONS
} from "./knowledgeContextPolicy.js";

const RETRIEVAL_PROFILES = Object.freeze({
  fast: {
    maxRecords: 2,
    maxCharacters: 6000
  },

  full: {
    maxRecords: 5,
    maxCharacters: 12000
  }
});

export async function retrieveVerifiedEvidence(
  record
) {
  if (!isSearchableKnowledge(record)) {
    return {
      status: "not_verified",
      evidence: []
    };
  }

  const evidence = await getClaimEvidence(
    record.knowledgeId,
    100
  );

  // A full page may indicate additional
  // evidence that has not been retrieved.
  if (evidence.length >= 100) {
    return {
      status: "extended_review_required",
      evidence: []
    };
  }

  const assessment = evaluateEvidence(
    evidence
  );

  if (!assessment.eligibleForApproval) {
    return {
      status: "requires_reassessment",
      evidence: [],
      reason: assessment.reason
    };
  }

  const approvedIds = new Set(
    record.evidenceIds
  );

  const reviewedIds = new Set(
    assessment.evidenceIds
  );

  const sameEvidence =
    approvedIds.size === reviewedIds.size &&
    [...approvedIds].every(id =>
      reviewedIds.has(id)
    );

  if (!sameEvidence) {
    return {
      status: "evidence_changed",
      evidence: []
    };
  }

  const supportingEvidence = evidence
  .filter(item =>

    approvedIds.has(
      item.evidenceId
    ) &&

    isEvidenceSharingAuthorized(
      item,
      record
    ) &&

    isUsableEvidence(
      item,
      record.knowledgeId
    )
  );

  const usableAssessment =
    evaluateEvidence(supportingEvidence);
if (

  !latest ||

  !isSearchableKnowledge(latest) ||

  latest.revision !== record.revision ||

  latest.evidenceRevision !==
    record.evidenceRevision ||

  latest.sharingAuditId !==
    record.sharingAuditId ||

  latest.approvalAuditId !==
    record.approvalAuditId ||

  latest.classification !==
    record.classification ||

  latest.content !== record.content ||

  JSON.stringify(
    latest.evidenceIds
  ) !== JSON.stringify(
    record.evidenceIds
  )
) {
    record.knowledgeId
  );

    if (
    !latest ||
    !isSearchableKnowledge(latest) ||
    latest.knowledgeScope !== "general" ||
    latest.sharedRetrievalAllowed !== true ||
    latest.revision !== record.revision ||
    latest.classification !== record.classification ||
    latest.content !== record.content
  ) {
    return {
      status: "revision_changed",
      evidence: []
    };
  }

  return {
    status: "verified",
    evidence: supportingEvidence
  };
}

export async function getUnifiedKnowledgeContext(
  query,
  options = {}
) {
  const startedAt = Date.now();

  const mode =
    options.mode === "fast"
      ? "fast"
      : "full";

  const profile =
    RETRIEVAL_PROFILES[mode];

  const search = await searchKnowledge(
    query,
    {
      limit: profile.maxRecords
    }
  );

  const entries = [];
  let rejected = 0;
  let failures = 0;

  for (const record of search.records) {
    try {
      // Only explicitly approved general
      // knowledge may enter shared context.
      if (
        record.knowledgeScope !== "general" ||
        record.sharedRetrievalAllowed !== true
      ) {
        rejected++;
        continue;
      }

      const result =
        await retrieveVerifiedEvidence(
          record
        );

      if (result.status !== "verified") {
        rejected++;

        console.warn(
          "[KnowledgeContext] Excluded:",
          record.knowledgeId,
          result.status
        );

        continue;
      }

      const entry =
        buildKnowledgeContextEntry(
          record,
          result.evidence
        );

      if (entry) {
        entries.push(entry);
      }

    } catch (error) {
      failures++;

      console.warn(
        "[KnowledgeContext] Retrieval failed:",
        record.knowledgeId,
        error.message
      );
    }
  }

  const context = formatKnowledgeContext(
    entries,
    profile.maxCharacters
  );

  const includedEntries =
    JSON.parse(context);

  const status =
    includedEntries.length > 0
      ? "found"
      : search.status === "unavailable" ||
          failures > 0
        ? "unavailable"
        : "no_verified_context";

  const result = {
    status,
    mode,
    recordCount: includedEntries.length,
    rejected,
    failures,
    context,
    instructions:
      KNOWLEDGE_CONTEXT_INSTRUCTIONS,

    records: includedEntries,

    durationMs: Date.now() - startedAt
  };

  console.log(
    "[KnowledgeContext]",
    JSON.stringify({
      status: result.status,
      mode: result.mode,
      recordCount: result.recordCount,
      rejected: result.rejected,
      failures: result.failures,
      durationMs: result.durationMs
    })
  );

  return result;
}
