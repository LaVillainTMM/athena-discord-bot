
import assert from "node:assert/strict";

import {
  buildSourceSnapshot,
  buildClaimCandidate
} from "./knowledge/evidenceInspectionPolicy.js";

import {
  requireRegistrationId,
  validateCandidateProvenance,
  canAssociateClaim,
  buildRegistrationPayload
} from "./knowledge/claimRegistrationPolicy.js";

const sourceId = "a".repeat(64);

const snapshot = {

  ...buildSourceSnapshot({

    sourceId,

    content:
      "Copper conducts electricity.",

    contentType:
      "authorized_excerpt",

    contentURL:
      "https://example.org/synthetic",

    rightsBasis:
      "Synthetic test content",

    submittedBy:
      "synthetic-operator"
  }),

  privacyReviewStatus: "approved",

  rightsReviewStatus: "approved",

  aiProcessingAllowed: true
};

const candidate = {

  ...buildClaimCandidate(snapshot, {

    claim:
      "Copper is an electrical conductor.",

    excerpt:
      "Copper conducts electricity.",

    proposedRelation: "supports"
  }),

  privacyReviewStatus: "approved"
};

const source = {

  sourceId,

  title: "Synthetic publication",

  publisher: "Synthetic publisher",

  url: "https://example.org/synthetic",

  publishedYear: 2020
};

const task = {

  knowledgeScope: "general",

  status:
    "awaiting_source_inspection",

  subject: "Physics",

  discoveredSourceIds: [
    sourceId
  ]
};

const input = {

  candidate,

  snapshot,

  source,

  task
};

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Valid registration ID accepted", () => {

  assert.equal(
    requireRegistrationId(sourceId),
    sourceId
  );
});

test("Invalid registration ID rejected", () => {

  assert.throws(() =>
    requireRegistrationId("invalid")
  );
});

test("Candidate provenance accepted", () => {

  assert.equal(
    validateCandidateProvenance(
      candidate,
      snapshot
    ),
    true
  );
});

test("Modified candidate rejected", () => {

  assert.equal(
    validateCandidateProvenance(
      {
        ...candidate,
        claim: "Modified claim"
      },
      snapshot
    ),
    false
  );
});

test("Modified snapshot rejected", () => {

  assert.equal(
    validateCandidateProvenance(
      candidate,
      {
        ...snapshot,
        content: "Modified content"
      }
    ),
    false
  );
});

test("New claim association permitted", () => {

  assert.equal(
    canAssociateClaim(
      null,
      candidate.claim
    ),
    true
  );
});

test("Identical pending claim permitted", () => {

  assert.equal(
    canAssociateClaim(
      {
        claim: candidate.claim,

        verified: false,

        verificationStatus: "pending",

        knowledgeScope: "general",

        sharedRetrievalAllowed: false
      },
      candidate.claim
    ),
    true
  );
});

test("Verified claim modification rejected", () => {

  assert.equal(
    canAssociateClaim(
      {
        claim: candidate.claim,

        verified: true,

        verificationStatus: "verified",

        knowledgeScope: "general",

        sharedRetrievalAllowed: true
      },
      candidate.claim
    ),
    false
  );
});

test("Different proposition rejected", () => {

  assert.equal(
    canAssociateClaim(
      {
        claim: "Copper is not conductive.",

        verified: false,

        knowledgeScope: "general",

        sharedRetrievalAllowed: false
      },
      candidate.claim
    ),
    false
  );
});

test("Private claim association rejected", () => {

  assert.equal(
    canAssociateClaim(
      {
        claim: candidate.claim,

        verified: false,

        knowledgeScope: "private",

        sharedRetrievalAllowed: false
      },
      candidate.claim
    ),
    false
  );
});

test("Registration payload remains unverified", () => {

  const payload =
    buildRegistrationPayload(input);

  assert.equal(
    payload.claim.verified,
    false
  );

  assert.equal(
    payload.claim.classification,
    "unverified"
  );
});

test("Evidence provenance preserved", () => {

  const payload =
    buildRegistrationPayload(input);

  assert.equal(
    payload.evidence.snapshotId,
    snapshot.snapshotId
  );

  assert.equal(
    payload.evidence.contentHash,
    snapshot.contentHash
  );

  assert.equal(
    payload.evidence.excerpt,
    candidate.excerpt
  );
});

test("Evidence relation remains unapproved", () => {

  const payload =
    buildRegistrationPayload(input);

  assert.equal(
    payload.evidence.proposedRelation,
    "supports"
  );

  assert.equal(
    payload.evidence.relation,
    "inconclusive"
  );
});

test("Subject classification preserved", () => {

  const payload =
    buildRegistrationPayload(input);

  assert.equal(
    payload.claim.subject,
    "Physics"
  );
});

test("Unapproved source processing rejected", () => {

  assert.throws(() =>
    buildRegistrationPayload({

      ...input,

      snapshot: {
        ...snapshot,
        aiProcessingAllowed: false
      }
    })
  );
});

test("Unapproved candidate privacy rejected", () => {

  assert.throws(() =>
    buildRegistrationPayload({

      ...input,

      candidate: {
        ...candidate,
        privacyReviewStatus: "pending"
      }
    })
  );
});

test("Unauthorized source association rejected", () => {

  assert.throws(() =>
    buildRegistrationPayload({

      ...input,

      task: {
        ...task,
        discoveredSourceIds: []
      }
    })
  );
});

test("Shared retrieval remains disabled", () => {

  const payload =
    buildRegistrationPayload(input);

  assert.equal(
    payload.claim.sharedRetrievalAllowed,
    false
  );

  assert.equal(
    payload.evidence.sharedRetrievalAllowed,
    false
  );

  assert.equal(
    payload.claim.cacheEligible,
    false
  );
});

console.log(
  "\nAll claim registration tests passed."
);
