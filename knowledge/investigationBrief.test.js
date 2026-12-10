import test from "node:test";
import assert from "node:assert/strict";

import {
  buildInvestigationBrief
} from "./investigationBrief.js";

import {
  investigationInput,
  buildInvestigationDraft
} from "./investigationPolicy.js";

import {
  buildEventResearchPlan
} from "./eventEvidencePolicy.js";

import { createHash } from "node:crypto";

test("empty brief does not manufacture evidence", () => {
  const b = buildInvestigationBrief({});

  assert.equal(b.status, "insufficient_evidence");
  assert.equal(b.actualFootageInspected, false);
  assert.equal(b.verified, false);
  assert.deepEqual(b.citations, []);
});

test("reviewed draft preserves incident and technical separation", () => {

  const snapshots = [
    {
      url: "https://isp.idaho.gov/report",
      excerpt:
        "A witness reported a lane change before the collision."
    },
    {
      url: "https://www.nhtsa.gov/recall",
      excerpt:
        "A recall describes a potential mechanical failure."
    }
  ].map(s => ({
    ...s,
    excerptHash: createHash("sha256")
      .update(s.excerpt)
      .digest("hex")
  }));

  const input = investigationInput(
    "Hypothetical Idaho crash",
    snapshots,
    true
  );

  const claims = snapshots.map((s, i) => ({
    sourceId: input.sources
      .find(x => x.url === s.url).id,

    quote: s.excerpt,
    statement: s.excerpt,

    kind: i
      ? "technical_context"
      : "witness_statement"
  }));

  const draft = buildInvestigationDraft(input, {
    claims,

    causalLinks: [{
      from: "Lane change",
      to: "Collision",
      mechanism: "Possible sequence only",
      incidentSupports: [0],
      contextSupports: [1],
      challenges: [],
      missingEvidence:
        "Incident-specific mechanical inspection"
    }]
  });

  assert.equal(draft.analysisVersion, 8);
  assert.equal(draft.explanation.status, "provisional");
  assert.equal(draft.explanation.citations.length, 2);

  assert.equal(
    draft.explanation.possibleCauses[0]
      .incident[0].claimId,
    draft.claims[0].id
  );

  assert.equal(
    draft.explanation.possibleCauses[0]
      .technical[0].claimId,
    draft.claims[1].id
  );

  assert.equal(
    draft.explanation.eventIdentityConfirmed,
    false
  );

  assert.equal(draft.explanation.verified, false);
});

test("transport aliases retain technical and witness dimensions", () => {

  for (const topic of [
    "Idaho rollovers",
    "Idaho wreck",
    "Idaho crashes"
  ]) {

    const plan = buildEventResearchPlan(topic);

    assert(plan.some(
      p => p.dimension === "technical_context"
    ));

    assert(plan.some(
      p => p.dimension === "observations"
    ));

    assert(plan.every(
      p => p.query.length <= 250
    ));
  }
});