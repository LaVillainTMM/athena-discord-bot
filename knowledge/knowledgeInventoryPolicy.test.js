
import assert from "node:assert/strict";

import {
  classifyInventoryRecord
} from "./knowledgeInventoryPolicy.js";

const id = "a".repeat(64);

const record = {
  knowledgeId: id,

  knowledgeScope: "general",

  verified: true,

  verificationStatus: "verified",

  sharedRetrievalAllowed: true,

  sharingReviewStatus: "approved",

  approvalAuditId: "A".repeat(20),

  sharingAuditId: "B".repeat(20),

  revision: 1,

  evidenceRevision: 1,

  sharedKnowledgeRevision: 1,

  sharedEvidenceRevision: 1
};

assert.equal(
  classifyInventoryRecord(id, null),
  "invalid_record"
);

assert.equal(
  classifyInventoryRecord(id, {
    ...record,
    knowledgeScope: "private"
  }),
  "restricted"
);

assert.equal(
  classifyInventoryRecord("old-record", record),
  "legacy_identifier"
);

assert.equal(
  classifyInventoryRecord(id, {
    ...record,
    knowledgeId: "b".repeat(64)
  }),
  "identity_mismatch"
);

assert.equal(
  classifyInventoryRecord(id, {
    ...record,
    knowledgeScope: undefined
  }),
  "scope_review_required"
);

assert.equal(
  classifyInventoryRecord(id, {
    ...record,
    verified: false
  }),
  "verification_required"
);

assert.equal(
  classifyInventoryRecord(id, {
    ...record,
    sharedRetrievalAllowed: false
  }),
  "sharing_review_required"
);

assert.equal(
  classifyInventoryRecord(id, record),
  "audit_review_required"
);

console.log(
  "PASS: All 8 inventory classification checks"
);
