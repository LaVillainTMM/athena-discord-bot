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

import { getKnowledgeRelationships } from "./knowledgeGraph.js";
import { createRelationship } from "./knowledgeRelationships.js";
import { createKnowledgeId } from "./knowledgeRepository.js";
import { getAuthorizedKnowledgeRecord } from "./knowledgeDistributionGateRepository.js";
import { tokenizeKnowledgeText } from "./knowledgeSearchPolicy.js";

// Add only connections between records already included in the context.

function attachConnection(entries, sourceId, connection, maxCharacters) {

  const next = entries.map(entry => entry.knowledgeId === sourceId
    ? {
        ...entry,
        connections: [...(entry.connections || []), connection]
      }
    : entry);

  return JSON.stringify(next, null, 2).length <= maxCharacters
    ? next : entries;
}

function addConceptHints(entries, maxCharacters) {

  let result = entries;
  let count = 0;

  const terms = entries.map(entry => new Set(
    tokenizeKnowledgeText(`${entry.title} ${entry.content}`)
      .filter(term => term.length >= 5)
      .slice(0, 100)
  ));

  for (let i = 0; i < entries.length && count < 3; i++) {

    for (let j = i + 1; j < entries.length && count < 3; j++) {

      const shared = [...terms[i]].filter(
        term => terms[j].has(term)
      );

      if (shared.length < 2) continue;

      const next = attachConnection(
        result,
        entries[i].knowledgeId,
        {
          type: "lexical_overlap_hint",
          targetId: entries[j].knowledgeId,
          sharedTerms: shared.slice(0, 5)
        },
        maxCharacters
      );

      if (next !== result) count++;

      result = next;
    }
  }

  return result;
}

// REVALIDATE KNOWLEDGE AND EVIDENCE REVISIONS

function sameContextRecord(current, original) {

  return isSearchableKnowledge(current) &&
    current.knowledgeId === original.knowledgeId &&
    current.revision === original.revision &&
    current.evidenceRevision === original.evidenceRevision &&
    current.approvalAuditId === original.approvalAuditId &&
    current.sharingAuditId === original.sharingAuditId &&
    current.classification === original.classification &&
    current.content === original.content &&
    current.claim === original.claim &&
    JSON.stringify(current.evidenceIds) ===
      JSON.stringify(original.evidenceIds);
}

// READ REVIEWED KNOWLEDGE RELATIONSHIPS

async function readContextRelationship(entries, records, deadline) {

  const byId = new Map(
    records.map(record => [record.knowledgeId, record])
  );

  const included = new Set(
    entries.map(entry => entry.knowledgeId)
  );

  if (included.size < 2 || Date.now() >= deadline) {
    return null;
  }

  const edges = await getKnowledgeRelationships(
    entries[0].knowledgeId,
    3
  );

  for (const edge of edges) {

    if (Date.now() >= deadline) return null;

    if (
      !included.has(edge.sourceId) ||
      !included.has(edge.targetId) ||
      edge.sourceId === edge.targetId ||
      !byId.has(edge.sourceId) ||
      !byId.has(edge.targetId)
    ) continue;

    const canonical = createRelationship(edge);

    if (
      canonical.relationshipId !== edge.relationshipId ||
      canonical.sourceId !== edge.sourceId ||
      canonical.targetId !== edge.targetId ||
      canonical.type !== edge.type
    ) continue;

    const [source, target, claim] = await Promise.all([
      getAuthorizedKnowledgeRecord(edge.sourceId),
      getAuthorizedKnowledgeRecord(edge.targetId),
      getAuthorizedKnowledgeRecord(edge.claimId)
    ]);

    if (Date.now() >= deadline) return null;

    if (
      !sameContextRecord(source, byId.get(edge.sourceId)) ||
      !sameContextRecord(target, byId.get(edge.targetId)) ||
      !isSearchableKnowledge(claim) ||
      claim.knowledgeId !== edge.claimId ||
      source.revision !== edge.sourceRevision ||
      target.revision !== edge.targetRevision ||
      claim.revision !== edge.claimRevision
    ) continue;

    const expected = JSON.stringify({
      relationshipId: canonical.relationshipId,
      sourceId: source.knowledgeId,
      sourceClaim: source.claim || source.content,
      relationship: canonical.type,
      targetId: target.knowledgeId,
      targetClaim: target.claim || target.content,
      description: canonical.description,
      context: canonical.context
    });

    if (
      claim.content !== expected ||
      createKnowledgeId(expected) !== edge.claimId
    ) continue;

    const evidence = await retrieveVerifiedEvidence(claim);

    if (
      Date.now() >= deadline ||
      evidence.status !== "verified"
    ) return null;

    const entry = buildKnowledgeContextEntry(
      claim,
      evidence.evidence
    );

    if (!entry) continue;

    return {
      sourceId: source.knowledgeId,
      connection: {
        type: "reviewed_graph_relationship",
        relationship: canonical.type,
        targetId: target.knowledgeId,
        claimId: claim.knowledgeId,
        classification: claim.classification,
        description: canonical.description,
        context: canonical.context,
        citations: entry.citations.slice(0, 2)
      }
    };
  }

  return null;
}

// BOUNDED CONCEPT AND GRAPH ENRICHMENT

async function enrichKnowledgeConnections(
  entries,
  records,
  maxCharacters,
  startedAt
) {

  if (entries.length < 2) return entries;

  let result = entries;

  const budget = Math.min(
    350,
    2100 - (Date.now() - startedAt)
  );

  if (budget > 0) {

    let timer;

    try {

      const edge = await Promise.race([

        readContextRelationship(
          entries,
          records,
          Date.now() + budget
        ),

        new Promise(resolve => {
          timer = setTimeout(
            () => resolve(null),
            budget
          );
        })

      ]);

      if (edge) {

        result = attachConnection(
          result,
          edge.sourceId,
          edge.connection,
          maxCharacters
        );
      }

    } catch {

      console.warn(
        "[KnowledgeContext] Optional relationship lookup unavailable"
      );

    } finally {

      clearTimeout(timer);
    }
  }

  return addConceptHints(
    result,
    maxCharacters
  );
}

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
  if (!usableAssessment.eligibleForApproval) {
    return {
      status: "insufficient_usable_evidence",
      evidence: []
    };
  }

  const latest = await getKnowledgeRecord(record.knowledgeId);

  if (
    !latest ||
    !isSearchableKnowledge(latest) ||
    latest.revision !== record.revision ||
    latest.evidenceRevision !== record.evidenceRevision ||
    latest.sharingAuditId !== record.sharingAuditId ||
    latest.approvalAuditId !== record.approvalAuditId ||
    latest.classification !== record.classification ||
    latest.content !== record.content ||
    JSON.stringify(latest.evidenceIds) !== JSON.stringify(record.evidenceIds)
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

  let context = formatKnowledgeContext(
    entries,
    profile.maxCharacters
  );

  let includedEntries = JSON.parse(context);

  if (mode === "full") {

    includedEntries = await enrichKnowledgeConnections(
      includedEntries,
      search.records,
      profile.maxCharacters,
      startedAt
    );

    context = JSON.stringify(
      includedEntries,
      null,
      2
    );
  }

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
      KNOWLEDGE_CONTEXT_INSTRUCTIONS +
      "\nConnections labeled lexical_overlap_hint are search hints only, not evidence of a relationship. " +
      "Reviewed graph relationships retain direction, scope and classification; cite their own evidence. " +
      "Do not infer causation from association or infer unsupported transitive relationships.",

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
