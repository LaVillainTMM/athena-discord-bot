
import assert from "node:assert/strict";

import { test } from "node:test";

import {
  createWorkerLifecycle
} from "./workerLifecycle.js";

test(
  "shutdown waits for active execution",

  async () => {

    const lifecycle =
      createWorkerLifecycle();

    let release;

    const task = lifecycle.run(
      () => new Promise(resolve => {
        release = resolve;
      })
    );

    await Promise.resolve();

    const draining =
      lifecycle.drain(1000);

    release();

    await task;

    assert.equal(
      await draining,
      true
    );
  }
);

test(
  "shutdown rejects new execution",

  async () => {

    const lifecycle =
      createWorkerLifecycle();

    await lifecycle.drain();

    const result =
      await lifecycle.run(() => {
        throw new Error(
          "Worker should not execute"
        );
      });

    assert.equal(result, false);
  }
);

test(
  "shutdown timeout preserves unfinished work",

  async () => {

    const lifecycle =
      createWorkerLifecycle();

    lifecycle.run(
      () => new Promise(() => {})
    );

    assert.equal(
      await lifecycle.drain(5),
      false
    );
  }
);
