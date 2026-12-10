// Derived from validated draft references only.
// No new factual assertions.

export function buildInvestigationBrief(draft) {
  const claims = draft.claims || [];
  const byId = new Map(claims.map(c => [c.id, c]));

  const sourceURLs = [...new Set(
    claims.map(c => c.url)
  )].sort();

  const citations = sourceURLs.map((url, i) => ({
    label: "S" + (i + 1),
    url,
    claimIds: claims
      .filter(c => c.url === url)
      .map(c => c.id)
  }));

  const labels = new Map(
    citations.map(c => [c.url, c.label])
  );

  const refs = ids => (ids || [])
    .filter(id => byId.has(id))
    .map(id => ({
      claimId: id,
      source: labels.get(byId.get(id).url)
    }));

  return {
    status: claims.length
      ? "provisional"
      : "insufficient_evidence",

    verified: false,
    actualFootageInspected: false,
    eventIdentityConfirmed: false,

    citations,

    reportedAssertions: claims.map(c => ({
      claimId: c.id,
      source: labels.get(c.url),
      kind: c.kind
    })),

    possibleCauses: (draft.causalLinks || []).map(l => ({
      linkId: l.id,
      incident: refs(l.incidentSupports),
      technical: refs(l.contextSupports),
      challenges: refs(l.challenges),
      status: "unverified_candidate_link"
    })),

    openQuestions: [
      ...new Set(draft.missingEvidence || [])
    ].slice(0, 24),

    instructions:
      "Explain reported assertions with their URLs. " +
      "Separate incident evidence, technical context, " +
      "conditional explanations, conflicts and missing evidence. " +
      "A recall is not proof of failure. " +
      "Do not claim footage was inspected, event identity " +
      "matched or causation established."
  };
}