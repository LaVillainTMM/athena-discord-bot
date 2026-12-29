import {
  buildKnowledgeSearchTerms,
  isSearchableKnowledge,
  rankKnowledgeRecords
} from "./knowledgeSearchPolicy.js";

export function canonicalSearchCandidate(doc) {
  const row = doc.data();
  return /^[a-f0-9]{64}$/.test(doc.id) &&
    row?.knowledgeId === doc.id &&
    isSearchableKnowledge(row)
      ? row : null;
}

export async function approvedFallback(query, text, size=30) {
  let page = await query.get(), raw = page.size;

  const candidates = page.docs
    .map(canonicalSearchCandidate)
    .filter(Boolean);

  let incomplete = false;

  if (
    page.size === size &&
    !rankKnowledgeRecords(text,candidates,1).length
  ) {
    try {
      page = await query.startAfter(page.docs.at(-1)).get();
      raw += page.size;

      candidates.push(
        ...page.docs.map(canonicalSearchCandidate).filter(Boolean)
      );
    } catch {
      incomplete = true;
    }
  }

  return {
    candidates,
    raw,
    incomplete,
    truncated: page.size === size
  };
}

export async function recoverSearchIndex(
  tx, ref, verify, apply=false
) {
  const result = await verify(tx,ref.id);
  const row = result.record;

  if (
    result.authorized !== true ||
    row?.knowledgeId !== ref.id ||
    !isSearchableKnowledge(row)
  ) return "held";

  const terms = buildKnowledgeSearchTerms(row);

  if (!terms.length) return "held";

  if (
    JSON.stringify(terms) ===
    JSON.stringify(row.searchTerms)
  ) return "already_indexed";

  if (apply) tx.update(ref,{searchTerms:terms});

  return apply ? "repaired" : "needs_index";
}

export function evidenceIntakeStatus(count, retained, failures) {
  return count > 0
    ? "sources_discovered_pending_review"
    : retained > 0
      ? "existing_leads_pending_review"
      : failures > 0
        ? "sources_unavailable"
        : "no_sources_yet";
}

export function proposalLink(current, proposal, actualStatus) {
  if (
    current.proposalId &&
    current.proposalId !== proposal.proposalId
  ) throw Error("Existing proposal link conflict");

  if (
    current.proposalId === proposal.proposalId
  ) return null;

  return {
    proposalId:proposal.proposalId,
    reviewStatus:actualStatus
  };
}
