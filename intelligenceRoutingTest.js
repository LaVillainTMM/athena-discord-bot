import assert from "node:assert/strict";

import {
  classifyIntelligenceRequest,
  assessFastKnowledge
} from "./knowledge/intelligenceRoutingPolicy.js";

function test(name, callback) {
  callback();
  console.log(`PASS: ${name}`);
}

test("Wake word uses fast conversation", () => {
  const route =
    classifyIntelligenceRequest("Athena.");

  assert.equal(route.mode, "fast");
  assert.equal(route.requiresEvidence, false);
});

test("Greeting uses fast conversation", () => {
  assert.equal(
    classifyIntelligenceRequest(
      "Athena, how are you?"
    ).requestType,
    "conversation"
  );
});

test("Simple definition uses factual candidate", () => {
  const route =
    classifyIntelligenceRequest(
      "Athena, what is copper?"
    );

  assert.equal(route.mode, "fast");
  assert.equal(route.requiresEvidence, true);
});

test("Comparison uses full intelligence", () => {
  assert.equal(
    classifyIntelligenceRequest(
      "Compare copper and aluminum."
    ).mode,
    "full"
  );
});

test("Research uses full intelligence", () => {
  assert.equal(
    classifyIntelligenceRequest(
      "What evidence supports this theory?"
    ).mode,
    "full"
  );
});

test("Current information uses full intelligence", () => {
  assert.equal(
    classifyIntelligenceRequest(
      "What is today's weather?"
    ).mode,
    "full"
  );
});

test("Personal memory uses full intelligence", () => {
  assert.equal(
    classifyIntelligenceRequest(
      "What is my name?"
    ).mode,
    "full"
  );
});

test("Ambiguous follow-up uses full intelligence", () => {
  assert.equal(
    classifyIntelligenceRequest(
      "What is that?"
    ).mode,
    "full"
  );
});

const factualRoute =
  classifyIntelligenceRequest(
    "What is copper?"
  );

const verifiedContext = {
  status: "found",
  recordCount: 1,
  records: [{
    content: "Synthetic test content.",
    classification: "established_fact",
    relevanceScore: 15,
    citations: [
      { evidenceId: "test-source-1" },
      { evidenceId: "test-source-2" }
    ]
  }]
};

test("Verified context permits fast factual response", () => {
  assert.equal(
    assessFastKnowledge(
      factualRoute,
      verifiedContext
    ).allowed,
    true
  );
});

test("Missing knowledge triggers escalation", () => {
  assert.equal(
    assessFastKnowledge(
      factualRoute,
      {
        status: "no_verified_context",
        recordCount: 0,
        records: []
      }
    ).escalate,
    true
  );
});

test("Retrieval timeout triggers escalation", () => {
  assert.equal(
    assessFastKnowledge(
      factualRoute,
      { status: "timeout" }
    ).escalate,
    true
  );
});

test("Weak relevance triggers escalation", () => {
  assert.equal(
    assessFastKnowledge(
      factualRoute,
      {
        ...verifiedContext,
        records: [{
          ...verifiedContext.records[0],
          relevanceScore: 2
        }]
      }
    ).escalate,
    true
  );
});

test("Insufficient citations trigger escalation", () => {
  assert.equal(
    assessFastKnowledge(
      factualRoute,
      {
        ...verifiedContext,
        records: [{
          ...verifiedContext.records[0],
          citations: []
        }]
      }
    ).escalate,
    true
  );
});

test("Disputed knowledge triggers escalation", () => {
  assert.equal(
    assessFastKnowledge(
      factualRoute,
      {
        ...verifiedContext,
        records: [{
          ...verifiedContext.records[0],
          classification: "disputed"
        }]
      }
    ).escalate,
    true
  );
});

test("Conversation does not require evidence", () => {
  assert.equal(
    assessFastKnowledge(
      classifyIntelligenceRequest("Hello"),
      null
    ).allowed,
    true
  );
});

console.log(
  "\nAll intelligence routing tests passed."
);
