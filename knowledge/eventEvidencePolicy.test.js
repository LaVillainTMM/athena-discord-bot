import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const hash = s => createHash("sha256").update(s).digest("hex");
import { buildEventResearchPlan, buildInspectionQueue, mergeEvidenceIntake, EVENT_REASONING_INSTRUCTIONS, groundedSourceLinks } from "./eventEvidencePolicy.js";
import { gapReviewSources } from "./sourceDiscoveryPolicy.js";

test("transport event separates official, observation and technical leads", () => {
  const plans = buildEventResearchPlan("Idaho crash on US 95 December 7");
  assert.deepEqual(plans.map(p => p.dimension), ["general_coverage", "official_findings", "observations", "technical_context", "alternative_causes"]);
  assert(plans.every(p => p.query.includes("Idaho crash on US 95 December 7")));
});
test("non-event does not manufacture accident hypotheses", () => {
  assert.equal(buildEventResearchPlan("photosynthesis").length, 2);
});
test("research query bounds and removes query operators", () => {
  const p = buildEventResearchPlan("Idaho crash: \"hello\" " + "x".repeat(500));
  assert(p.every(x => x.query.length <= 250 && !x.query.includes('"') && !x.query.includes(':')));
  assert.deepEqual(buildEventResearchPlan(null), []);
});
test("inspection rejects opaque redirects, arbitrary hosts, credentials and query parameters", () => {
  assert.deepEqual(buildInspectionQueue("https://isp.idaho.gov/report", ["https://isp.idaho.gov/report#x", "https://news.google.com/rss/articles/123", "https://evil.example/a", "https://u:p@isp.idaho.gov/report", "https://isp.idaho.gov/report?token=secret", "https://doi.org/10.1234/test"], [{url:"https://www.nhtsa.gov/recall"}]), ["https://isp.idaho.gov/report", "https://doi.org/10.1234/test", "https://www.nhtsa.gov/recall"]);
});
test("snapshots preserve different revisions without promoting evidence", () => {
  const a = {url:"https://isp.idaho.gov/report", excerpt:"old", excerptHash:hash("old"), verified:true};
  const b = {...a, excerpt:"new", excerptHash:hash("new")};
  const result = mergeEvidenceIntake([a], [a,b]);
  assert.equal(result.length, 2);
  assert(result.every(x => !x.verified && !x.sharedRetrievalAllowed && x.reviewStatus === "pending"));
});
test("snapshot intake rejects invalid and caps retention", () => {
  const items = Array.from({length:20}, (_,i) => ({url:`https://www.nhtsa.gov/report/${i}`, excerpt:"text", excerptHash:hash("text")}));
  assert.equal(mergeEvidenceIntake([], [...items,{url:"https://evil.example/", excerpt:"x", excerptHash:"a".repeat(64)}]).length,12);
});
test("approved discovery can use alternate direct sources but not opaque news redirects", () => {
  const topic="Idaho crash";
  const task={proposalId:"p",topic,maxSources:5};
  const record={title:topic,source:"https://isp.idaho.gov/report",platform:"athena_autonomous",user_id:null,knowledgeScope:"unclassified",alternateSources:["https://www.nhtsa.gov/recall"]};
  const target={topic,proposalId:"p",source:record.source,news:[{title:"report",url:"https://news.google.com/rss/articles/abc"},{title:"official record",url:"https://www.ntsb.gov/report"}]};
  assert.equal(gapReviewSources(task,target,record).length,3);
  assert.deepEqual(gapReviewSources(task,target,{...record,user_id:"private"}),[]);
});
test("grounding references use only actual supported provider links", () => {
  const response = {candidates:[{groundingMetadata:{groundingChunks:[{web:{uri:"https://isp.idaho.gov/report"}}, {web:{uri:"https://www.ntsb.gov/unused"}}, {web:{uri:"http://unsafe.example/x"}}, {web:{uri:"https://u:p@www.nhtsa.gov/x"}}],groundingSupports:[{groundingChunkIndices:[0,0,2,3,99]}]}}]};
  assert.deepEqual(groundedSourceLinks(response),["https://isp.idaho.gov/report"]);
  assert.deepEqual(groundedSourceLinks({}),[]);
});
test("causal instructions require actual incident evidence and footage", () => {
  assert.match(EVENT_REASONING_INSTRUCTIONS,/incident-specific failure/);
  assert.match(EVENT_REASONING_INSTRUCTIONS,/actual frames/);
  assert.match(EVENT_REASONING_INSTRUCTIONS,/alternative explanations/);
});
