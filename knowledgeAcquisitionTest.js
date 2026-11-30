import assert from "node:assert/strict";

import {
  buildAcquisitionTask,
  createResearchTaskId,
  normalizeResearchTopic
} from "./knowledge/knowledgeAcquisitionPolicy.js";

const validTask = {
  topic: "Golden ratio",
  subject: "Mathematics",

  objective:
    "Investigate mathematical properties.",

  requestedBy: "synthetic-operator",

  knowledgeScope: "general"
};

function test(name, callback) {
  callback();
  console.log(`PASS: ${name}`);
}

test("Research topic normalized", () => {
  assert.equal(
    normalizeResearchTopic(
      "  Golden   ratio  "
    ),
    "Golden ratio"
  );
});

test("Valid acquisition task accepted", () => {
  const task =
    buildAcquisitionTask(validTask);

  assert.equal(task.status, "pending");
  assert.equal(task.topic, "Golden ratio");
});

test("Research starts unverified", () => {
  const task =
    buildAcquisitionTask(validTask);

  assert.equal(task.verified, false);

  assert.equal(
    task.sharedRetrievalAllowed,
    false
  );
});

test("Duplicate task ID deterministic", () => {
  const first =
    buildAcquisitionTask(validTask);

  const second =
    buildAcquisitionTask(validTask);

  assert.equal(
    first.taskId,
    second.taskId
  );
});

test("Different objectives produce different IDs", () => {
  assert.notEqual(
    createResearchTaskId(
      "Copper",
      "Physics",
      "Conductivity"
    ),

    createResearchTaskId(
      "Copper",
      "Physics",
      "Thermal expansion"
    )
  );
});

test("Empty topic rejected", () => {
  assert.throws(() =>
    buildAcquisitionTask({
      ...validTask,
      topic: ""
    })
  );
});

test("Missing objective rejected", () => {
  assert.throws(() =>
    buildAcquisitionTask({
      ...validTask,
      objective: ""
    })
  );
});

test("Invalid priority rejected", () => {
  assert.throws(() =>
    buildAcquisitionTask({
      ...validTask,
      priority: "unlimited"
    })
  );
});

test("Invalid acquisition origin rejected", () => {
  assert.throws(() =>
    buildAcquisitionTask({
      ...validTask,
      origin: "unknown"
    })
  );
});

test("Missing requester rejected", () => {
  assert.throws(() =>
    buildAcquisitionTask({
      ...validTask,
      requestedBy: ""
    })
  );
});

test("Private research scope rejected", () => {
  assert.throws(() =>
    buildAcquisitionTask({
      ...validTask,
      knowledgeScope: "private"
    })
  );
});

test("Research limits assigned", () => {
  const task =
    buildAcquisitionTask(validTask);

  assert.equal(task.maxSources, 5);
  assert.equal(task.maxAttempts, 3);
  assert.equal(task.attempts, 0);
});

console.log(
  "\nAll knowledge acquisition tests passed."
);
