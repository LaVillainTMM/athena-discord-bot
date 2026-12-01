
import assert from "node:assert/strict";

import {
  parseAuthorizedUIDs,
  isAuthorizedReviewer,
  validateReviewAction,
  requireReviewNotes,
  buildSourceApproval,
  buildCandidatePrivacyApproval
} from "./knowledge/knowledgeAuthorizationPolicy.js";

const allowed =
  parseAuthorizedUIDs(
    "reviewer-1, reviewer-2"
  );

const identity = {

  uid: "reviewer-1",

  email_verified: true,

  athenaKnowledgeAdmin: true
};

const sourceReview = {

  authenticityConfirmed: true,

  privacyApproved: true,

  rightsApproved: true,

  externalAIProcessingApproved: true,

  reviewNotes:
    "Synthetic source approval test."
};

function test(name, callback) {

  callback();

  console.log(`PASS: ${name}`);
}

test("Administrator UID list parsed", () => {

  assert.equal(allowed.size, 2);

  assert.equal(
    allowed.has("reviewer-2"),
    true
  );
});

test("Empty UID list denies access", () => {

  assert.equal(
    isAuthorizedReviewer(
      identity,
      parseAuthorizedUIDs("")
    ),
    false
  );
});

test("Authorized reviewer accepted", () => {

  assert.equal(
    isAuthorizedReviewer(
      identity,
      allowed
    ),
    true
  );
});

test("Unauthorized UID rejected", () => {

  assert.equal(
    isAuthorizedReviewer(
      {
        ...identity,
        uid: "unknown-reviewer"
      },
      allowed
    ),
    false
  );
});

test("Missing administrator claim rejected", () => {

  assert.equal(
    isAuthorizedReviewer(
      {
        ...identity,
        athenaKnowledgeAdmin: false
      },
      allowed
    ),
    false
  );
});

test("Unverified email rejected", () => {

  assert.equal(
    isAuthorizedReviewer(
      {
        ...identity,
        email_verified: false
      },
      allowed
    ),
    false
  );
});

test("Missing identity rejected", () => {

  assert.equal(
    isAuthorizedReviewer(null, allowed),
    false
  );
});

test("Valid review action accepted", () => {

  assert.equal(
    validateReviewAction(
      "review_evidence"
    ),
    "review_evidence"
  );
});

test("Unknown review action rejected", () => {

  assert.throws(() =>
    validateReviewAction(
      "approve_everything"
    )
  );
});

test("Insufficient review notes rejected", () => {

  assert.throws(() =>
    requireReviewNotes("Approved")
  );
});

test("Source processing approval accepted", () => {

  const result =
    buildSourceApproval(sourceReview);

  assert.equal(
    result.aiProcessingAllowed,
    true
  );
});

test("Missing authenticity review rejected", () => {

  assert.throws(() =>
    buildSourceApproval({

      ...sourceReview,

      authenticityConfirmed: false
    })
  );
});

test("Missing usage rights rejected", () => {

  assert.throws(() =>
    buildSourceApproval({

      ...sourceReview,

      rightsApproved: false
    })
  );
});

test("Missing privacy approval rejected", () => {

  assert.throws(() =>
    buildSourceApproval({

      ...sourceReview,

      privacyApproved: false
    })
  );
});

test("External AI processing requires permission", () => {

  assert.throws(() =>
    buildSourceApproval({

      ...sourceReview,

      externalAIProcessingApproved: false
    })
  );
});

test("Processing approval is not factual approval", () => {

  const result =
    buildSourceApproval(sourceReview);

  assert.equal(result.verified, false);

  assert.equal(
    result.sourceInspected,
    false
  );

  assert.equal(
    result.sharedRetrievalAllowed,
    false
  );
});

test("Candidate privacy approval accepted", () => {

  const result =
    buildCandidatePrivacyApproval({

      privacyApproved: true,

      reviewNotes:
        "Synthetic candidate privacy review."
    });

  assert.equal(
    result.privacyReviewStatus,
    "approved"
  );

  assert.equal(result.verified, false);
});

test("Unapproved candidate privacy rejected", () => {

  assert.throws(() =>
    buildCandidatePrivacyApproval({

      privacyApproved: false,

      reviewNotes:
        "Synthetic candidate privacy review."
    })
  );
});

console.log(
  "\nAll knowledge authorization tests passed."
);
