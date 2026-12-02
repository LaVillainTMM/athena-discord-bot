
import assert from "node:assert/strict";

import {
  classifyLegacyReview as classify
} from "./legacyReviewPolicy.js";

assert.equal(
  classify(null, true),
  "source_missing"
);

assert.equal(
  classify({}, false),
  "source_changed"
);

assert.equal(
  classify({
    knowledgeScope: "private"
  }, true),
  "restricted"
);

assert.equal(
  classify({
    source: "https://example.org"
  }, true),
  "privacy_review_required"
);

assert.equal(
  classify({
    knowledgeScope: "general",
    user_id: "x"
  }, true),
  "privacy_review_required"
);

assert.equal(
  classify({
    knowledgeScope: "general",
    source: "https://example.org"
  }, true),
  "source_inspection_required"
);

assert.equal(
  classify({
    knowledgeScope: "general",
    source: "https://a:b@example.org"
  }, true),
  "evidence_discovery_required"
);

assert.equal(
  classify({
    knowledgeScope: "general"
  }, true),
  "evidence_discovery_required"
);

console.log(
  "PASS: 8 legacy review checks"
);

import {
  inspectLegacyPrivacy
} from "./legacyReviewPolicy.js";

assert.equal(
  inspectLegacyPrivacy({}),
  "missing_scope"
);

assert.equal(
  inspectLegacyPrivacy({
    knowledgeScope: "unclassified"
  }),
  "unclassified_scope"
);

assert.equal(
  inspectLegacyPrivacy({
    knowledgeScope: "general",
    source: "user:123"
  }),
  "user_associated"
);

assert.equal(
  inspectLegacyPrivacy({
    knowledgeScope: "general",
    discordUserId: "123"
  }),
  "user_associated"
);

assert.equal(
  inspectLegacyPrivacy({
    knowledgeScope: "restricted"
  }),
  "explicitly_restricted"
);

assert.equal(
  inspectLegacyPrivacy({
    knowledgeScope: "general"
  }),
  "general_scope_declared"
);

console.log(
  "PASS: 6 additional privacy checks"
);
