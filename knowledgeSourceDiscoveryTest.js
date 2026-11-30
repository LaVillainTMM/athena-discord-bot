import assert from "node:assert/strict";

import {
  normalizeDOI,
  normalizeSourceURL,
  buildSourceCandidate,
  deduplicateSources
} from "./knowledge/sourceDiscoveryPolicy.js";

const source = {
  provider: "crossref",
  title: "Synthetic research publication",
  publisher: "Synthetic publisher",
  doi: "10.1234/synthetic",
  publishedYear: 2020,
  publicationType: "journal-article"
};

function test(name, callback) {
  callback();
  console.log(`PASS: ${name}`);
}

test("DOI normalized", () => {
  assert.equal(
    normalizeDOI(
      "https://doi.org/10.1234/TEST"
    ),
    "10.1234/test"
  );
});

test("Invalid DOI rejected", () => {
  assert.equal(
    normalizeDOI("invalid"),
    null
  );
});

test("HTTPS URL accepted", () => {
  assert.equal(
    normalizeSourceURL(
      "https://example.org/research"
    ),
    "https://example.org/research"
  );
});

test("Unsafe protocol rejected", () => {
  assert.equal(
    normalizeSourceURL(
      "javascript:alert(1)"
    ),
    null
  );
});

test("Credential-bearing URL rejected", () => {
  assert.equal(
    normalizeSourceURL(
      "https://user:pass@example.org"
    ),
    null
  );
});

test("Discovered source remains unverified", () => {
  const candidate =
    buildSourceCandidate(source);

  assert.equal(candidate.verified, false);
  assert.equal(candidate.sourceInspected, false);
  assert.equal(candidate.reviewStatus, "pending");
});

test("Discovered source cannot be shared", () => {
  assert.equal(
    buildSourceCandidate(source)
      .sharedRetrievalAllowed,
    false
  );
});

test("DOI produces canonical URL", () => {
  assert.equal(
    buildSourceCandidate(source).url,
    "https://doi.org/10.1234/synthetic"
  );
});

test("Duplicate DOI across providers", () => {
  const first =
    buildSourceCandidate(source);

  const second =
    buildSourceCandidate({
      ...source,
      provider: "pubmed"
    });

  assert.equal(
    first.sourceId,
    second.sourceId
  );

  assert.equal(
    deduplicateSources([
      first,
      second
    ]).length,
    1
  );
});

test("Unknown provider rejected", () => {
  assert.throws(() =>
    buildSourceCandidate({
      ...source,
      provider: "unknown"
    })
  );
});

test("Missing title rejected", () => {
  assert.throws(() =>
    buildSourceCandidate({
      ...source,
      title: ""
    })
  );
});

test("Discovery result limit enforced", () => {
  const candidates =
    Array.from(
      { length: 10 },
      (_, index) =>
        buildSourceCandidate({
          ...source,
          doi: `10.1234/test-${index}`
        })
    );

  assert.equal(
    deduplicateSources(
      candidates,
      10
    ).length,
    5
  );
});

console.log(
  "\nAll source discovery tests passed."
);
