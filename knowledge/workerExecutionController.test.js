
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createWorkerController
} from "./workerExecutionController.js";

function fixture() {
  const records = new Map();

  let tail = Promise.resolve();

  const snapshot = id => ({
    exists: records.has(id),

    data: () =>
      structuredClone(records.get(id))
  });

  const db = {

    collection: () => ({
      doc: id => ({
        id,

        get: async () => snapshot(id)
      })
    }),

    runTransaction(fn, options) {

      assert.equal(
        options.maxAttempts,
        1
      );

      const run = tail.then(async () => {

        const writes = [];

        const tx = {

          get: async ref =>
            snapshot(ref.id),

          set: (ref, value) =>
            writes.push([ref.id, value]),

          update: (ref, value) =>
            writes.push([ref.id, value])
        };

        const result = await fn(tx);

        for (const [id, value] of writes) {

          records.set(
            id,

            structuredClone({
              ...records.get(id),
              ...value
            })
          );
        }

        return result;
      });

      tail = run.catch(() => {});

      return run;
    }
  };

  return {
    records,

    controller: () =>
      createWorkerController(
        db,
        () => 123
      )
  };
}

test(
  "only one concurrent claim succeeds",

  async () => {

    const f = fixture();

    const results = await Promise.all([
      f.controller().claim("sync"),
      f.controller().claim("sync")
    ]);

    assert.equal(
      results.filter(Boolean).length,
      1
    );
  }
);

test(
  "checkpoint survives controller recreation",

  async () => {

    const f = fixture();

    const a = f.controller();

    const id = await a.claim("sync");

    const checkpoint = {
      pendingCursor: "record-a",
      cacheCursor: null,

      statistics: {
        cycles: 1
      }
    };

    await a.finish(
      "sync",
      id,
      true,
      checkpoint
    );

    const b = f.controller();

    const next = await b.claim("sync");

    assert.notEqual(next, id);

    assert.deepEqual(
      await b.loadCheckpoint("sync", next),
      checkpoint
    );
  }
);

test(
  "wrong owner cannot read or finish",

  async () => {

    const f = fixture();

    const a = f.controller();

    await a.claim("sync");

    await assert.rejects(
      a.loadCheckpoint("sync", "wrong"),
      /ownership lost/
    );

    await assert.rejects(
      a.finish("sync", "wrong", true),
      /ownership lost/
    );

    assert.equal(
      f.records.get("sync").status,
      "running"
    );
  }
);

test(
  "interrupted execution remains blocked after restart",

  async () => {

    const f = fixture();

    await f.controller().claim("sync");

    assert.equal(
      await f.controller().claim("sync"),
      null
    );
  }
);

test(
  "failure preserves checkpoint and blocks new claims",

  async () => {

    const f = fixture();

    const a = f.controller();

    const first = await a.claim("sync");

    await a.finish(
      "sync",
      first,
      true,
      { pendingCursor: "old" }
    );

    const next = await a.claim("sync");

    await a.finish(
      "sync",
      next,
      false,
      { pendingCursor: "new" }
    );

    assert.equal(
      await f.controller().claim("sync"),
      null
    );

    assert.deepEqual(
      f.records.get("sync").checkpoint,
      { pendingCursor: "old" }
    );

    assert.equal(
      f.records.get("sync").automaticRetry,
      false
    );
  }
);

test(
  "old execution cannot finish a new execution",

  async () => {

    const f = fixture();

    const a = f.controller();

    const old = await a.claim("sync");

    await a.finish("sync", old, true);

    const next = await a.claim("sync");

    await assert.rejects(
      a.finish("sync", old, true),
      /ownership lost/
    );

    await a.finish("sync", next, true);
  }
);
