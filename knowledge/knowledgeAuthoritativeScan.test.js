import assert from "node:assert/strict";
import { test } from "node:test";

import {
  scanAuthoritativeBatch
} from "./knowledgeAuthoritativeScan.js";

const ID = "a".repeat(64);

function fixture(overrides = {}) {
  return {
    records: [{ id: ID }],
    batchSize: 5,

    verify: async id => ({
      authorized: true,
      record: {
        knowledgeId: id,
        cacheEligible: true
      }
    }),

    readCache: async () => null,

    synchronize: async () => ({
      status: "synced"
    }),

    ...overrides
  };
}

test("missing authorized cache restored", async () => {
  const result =
    await scanAuthoritativeBatch(fixture());

  assert.equal(result.statistics.restored, 1);
  assert.equal(result.statistics.inspected, 1);
  assert.equal(result.automaticRetry, false);
});

test("existing cache preserved", async () => {
  let writes = 0;

  const result = await scanAuthoritativeBatch(
    fixture({
      readCache: async () => ({ revision: 3 }),
      synchronize: async () => {
        writes++;
      }
    })
  );

  assert.equal(result.statistics.existing, 1);
  assert.equal(writes, 0);
});

test("revoked sharing skipped", async () => {
  const result = await scanAuthoritativeBatch(
    fixture({
      verify: async () => ({
        authorized: false,
        reason: "sharing_not_authorized"
      })
    })
  );

  assert.equal(result.statistics.skipped, 1);
  assert.equal(result.statistics.restored, 0);
});

test("missing authoritative knowledge skipped", async () => {
  const result = await scanAuthoritativeBatch(
    fixture({
      verify: async () => ({
        authorized: false,
        reason: "knowledge_missing"
      })
    })
  );

  assert.equal(result.statistics.skipped, 1);
});

test("legacy identifier skipped", async () => {
  const result = await scanAuthoritativeBatch(
    fixture({
      records: [{ id: "legacy-record" }]
    })
  );

  assert.equal(result.statistics.skipped, 1);
});

test("full batch preserves cursor", async () => {
  const result = await scanAuthoritativeBatch(
    fixture({ batchSize: 1 })
  );

  assert.equal(result.nextCursor, ID);
});

test("short batch resets cursor", async () => {
  const result =
    await scanAuthoritativeBatch(fixture());

  assert.equal(result.nextCursor, null);
});

test("empty batch resets cursor", async () => {
  const result = await scanAuthoritativeBatch(
    fixture({ records: [] })
  );

  assert.equal(result.nextCursor, null);
  assert.equal(result.statistics.inspected, 0);
});

test("oversized batch rejected", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({ batchSize: 6 })
    ),
    { code: "invalid_scan_batch" }
  );
});

test("database authorization failure holds", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        verify: async () => {
          throw new Error("Database unavailable");
        }
      })
    ),
    { code: "scan_authorization_failed" }
  );
});

test("audit conflict holds without cache access", async () => {
  let reads = 0;

  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        verify: async () => ({
          authorized: false,
          reason: "promotion_audit_invalid"
        }),

        readCache: async () => {
          reads++;
          return null;
        }
      })
    ),
    { code: "promotion_audit_invalid" }
  );

  assert.equal(reads, 0);
});

test("restoration failure receives one attempt", async () => {
  let attempts = 0;

  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        synchronize: async () => {
          attempts++;
          throw new Error("Write failed");
        }
      })
    ),
    { code: "scan_restoration_failed" }
  );

  assert.equal(attempts, 1);
});

test("unconfirmed restoration holds", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        synchronize: async () => ({
          status: "changed_during_sync"
        })
      })
    ),
    { code: "scan_restoration_unconfirmed" }
  );
});

test("cache read failure holds", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        readCache: async () => {
          throw new Error("Read failed");
        }
      })
    ),
    { code: "scan_cache_read_failed" }
  );
});

test("undefined cache is not confirmed absence", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        readCache: async () => undefined
      })
    ),
    { code: "scan_cache_read_unconfirmed" }
  );
});

test("duplicate scan records rejected", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        records: [{ id: ID }, { id: ID }]
      })
    ),
    { code: "invalid_scan_record" }
  );
});

test("authorization identity mismatch holds", async () => {
  await assert.rejects(
    scanAuthoritativeBatch(
      fixture({
        verify: async () => ({
          authorized: true,
          record: {
            knowledgeId: "b".repeat(64),
            cacheEligible: true
          }
        })
      })
    ),
    { code: "scan_identity_mismatch" }
  );
});

test("cache ineligible knowledge skipped", async () => {
  const result = await scanAuthoritativeBatch(
    fixture({
      verify: async () => ({
        authorized: true,
        record: {
          knowledgeId: ID,
          cacheEligible: false
        }
      })
    })
  );

  assert.equal(result.statistics.skipped, 1);
  assert.equal(result.statistics.restored, 0);
});


test("restoration forwards restoreOnly", async () => {
  let calls = 0;

  await scanAuthoritativeBatch(fixture({
    synchronize: async (id, options) => {
      calls++;
      assert.equal(id, ID);
      assert.deepEqual(options, { restoreOnly: true });
      return { status: "synced", knowledgeId: id };
    }
  }));

  assert.equal(calls, 1);
});

test("concurrent restoration preserves existing cache", async () => {
  const result = await scanAuthoritativeBatch(fixture({
    synchronize: async () => ({
      status: "cache_already_exists"
    })
  }));

  assert.equal(result.statistics.existing, 1);
  assert.equal(result.statistics.restored, 0);
});
