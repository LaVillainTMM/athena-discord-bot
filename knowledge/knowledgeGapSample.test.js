import assert from "node:assert/strict";
import { test } from "node:test";

import {
  collectAuthorizedGapSample,
  normalizeGapReport
} from "./knowledgeGapSample.js";

const id = "a".repeat(64);
const other = "b".repeat(64);

const approved = knowledgeId => ({
  authorized: true,

  record: {
    knowledgeId,
    title: "T".repeat(200),
    content: "C".repeat(400),
    privateField: "not exported"
  }
});

test("gap sample uses only bounded authorized excerpts", async () => {
  assert.deepEqual(
    await collectAuthorizedGapSample(
      [id], async () => approved(id)
    ),
    [{
      title: "T".repeat(180),
      body: "C".repeat(280)
    }]
  );
});

test("gap sample excludes denied knowledge", async () => {
  assert.deepEqual(
    await collectAuthorizedGapSample(
      [id], async () => ({ authorized: false })
    ),
    []
  );
});

test("legacy identifiers are skipped and duplicates checked once", async () => {
  let calls = 0;

  const rows = await collectAuthorizedGapSample(
    ["legacy", id, id],
    async key => {
      calls++;
      return approved(key);
    }
  );

  assert.equal(calls, 1);
  assert.equal(rows.length, 1);
});

test("gap sample rejects identity mismatch", async () => {
  await assert.rejects(
    collectAuthorizedGapSample(
      [id], async () => approved(other)
    )
  );
});

test("gap sample fails closed on unknown authorization", async () => {
  await assert.rejects(
    collectAuthorizedGapSample(
      [id], async () => null
    )
  );
});

test("gap sample propagates database errors without partial return", async () => {
  await assert.rejects(
    collectAuthorizedGapSample(
      [id, other],
      async key => {
        if (key === other) {
          throw new Error("database unavailable");
        }
        return approved(key);
      }
    ),
    /database unavailable/
  );
});

test("gap sample rejects oversized batch", async () => {
  await assert.rejects(
    collectAuthorizedGapSample(
      Array(11).fill(id),
      async () => approved(id)
    )
  );
});

test("gap reports bound model output and discard extra fields", () => {
  const gap = {
    researchTopic: "x".repeat(300),
    extra: true
  };

  const cluster = {
    cluster: "topic",
    gaps: Array(5).fill(gap)
  };

  const result = normalizeGapReport({
    clusters: Array(9).fill(cluster)
  });

  assert.equal(result.clusters.length, 6);
  assert.equal(result.clusters[0].gaps.length, 3);

  assert.equal(
    result.clusters[0].gaps[0].researchTopic.length,
    250
  );

  assert.equal(
    result.clusters[0].gaps[0].extra,
    undefined
  );

  assert.deepEqual(
    normalizeGapReport(null),
    { clusters: [] }
  );
});
