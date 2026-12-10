import test from "node:test";
import assert from "node:assert/strict";

import {
  buildInspectionQueue,
  selectEvidencePassages
} from "./eventEvidencePolicy.js";

const official = "https://isp.idaho.gov/report";
const doi = "https://doi.org/10.1234/example";

test("Direct publisher leads receive first inspection opportunity", () => {
  assert.deepEqual(
    buildInspectionQueue(doi, [], [], [], [
      {url: official},
      {url: "https://evil.example/report"}
    ]),
    [official, doi]
  );
});

test("Article fallback retains only topic-matching bounded text", () => {
  const html = "<article><div>Idaho police described the vehicle leaving the roadway after a lane change.</div></article>";

  assert.match(
    selectEvidencePassages(html, "Idaho crash"),
    /Idaho police/
  );

  assert.equal(
    selectEvidencePassages(html, "Mars astronomy"),
    ""
  );

  assert.equal(
    selectEvidencePassages(
      "<script>Idaho police described the vehicle leaving the roadway after a lane change.</script>",
      "Idaho crash"
    ),
    ""
  );
});