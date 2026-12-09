import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { investigationInput, buildInvestigationDraft, chooseInspectionLinks, authorizedInvestigationInput, buildPendingEvidenceDossier } from "./investigationPolicy.js";
import { buildInspectionQueue } from "./eventEvidencePolicy.js";
import { directWebCandidates } from "./sourceDiscoveryPolicy.js";
const snapshot = (url, excerpt) => ({url,excerpt,excerptHash:createHash("sha256").update(excerpt).digest("hex"), kind:"public_text_excerpt"});
const a = snapshot("https://isp.idaho.gov/report", "A witness reported a lane change at 10:30 AM before the collision.");
const b = snapshot("https://www.nhtsa.gov/recall", "A recall was issued for this component; incident failure has not been established.");
const input = investigationInput("Hypothetical Idaho crash",[a,b]);
const claims = [a,b].map((s,i)=>({sourceId:input.sources.find(x=>x.url===s.url).id,quote:s.excerpt,statement:s.excerpt,kind:i ? "technical_context" : "witness_statement",eventTime:i ? "yesterday" : "10:30 AM"}));
test("multi-factor explanation retains evidence references without asserting causation",()=>{
 const d=buildInvestigationDraft(input,{claims,hypotheses:[{explanation:"A lane change and component failure could interact, if failure is confirmed.",supports:[0],challenges:[1],missingEvidence:"Inspect vehicle and determine recall applicability."}]});
 assert.equal(d.claims.length,2); assert.equal(d.hypotheses.length,1); assert.equal(d.hypotheses[0].supports[0],d.claims[0].id); assert.equal(d.hypotheses[0].challenges[0],d.claims[1].id); assert.equal(d.verified,false); assert.equal(d.sharedRetrievalAllowed,false); assert.equal(d.claims[1].eventTime,null); assert.deepEqual(d.reportedTimeClaims,[d.claims[0].id]); assert.equal(d.independenceConfirmed,false);
});
test("fabricated quote and unknown source cannot support a hypothesis",()=>{
 const d=buildInvestigationDraft(input,{claims:[{...claims[0],quote:"Invented words not in the report"},{...claims[1],sourceId:"fake"}],hypotheses:[{explanation:"Fault",supports:[0],challenges:[],missingEvidence:"test"}]});assert.equal(d.claims.length,0);assert.equal(d.hypotheses.length,0);assert.equal(d.status,"insufficient_evidence");
});
test("invalid references and self-contradicting references are rejected",()=>{
 const h={explanation:"test",supports:[0],challenges:[],missingEvidence:"test"};const d=buildInvestigationDraft(input,{claims,hypotheses:[{...h,supports:[0,99]},{...h,challenges:[0]},{...h,supports:[]},{...h,challenges:[99]}]});assert.equal(d.hypotheses.length,0);
});
test("duplicate excerpts and tampering do not create new sources; revision changes input hash",()=>{
 assert.equal(investigationInput("Hypothetical Idaho crash",[b,a,a,{...b,excerpt:"tampered"}]).inputHash,input.inputHash);
 assert.notEqual(investigationInput("Hypothetical Idaho crash",[a,snapshot(b.url,"New evidence")]).inputHash,input.inputHash);
});
test("empty evidence never produces a proposed cause",()=>{const d=buildInvestigationDraft(investigationInput("crash",[]),{claims,hypotheses:[{explanation:"invented",supports:[0],challenges:[],missingEvidence:"x"}]});assert.equal(d.hypotheses.length,0);assert.equal(d.status,"insufficient_evidence");});
test("scholarly DOI candidates enter inspection queue; opaque and arbitrary hosts do not",()=>{assert.deepEqual(buildInspectionQueue(a.url,[],[{url:"https://news.google.com/rss/articles/x"}],[{url:"https://doi.org/10.1234/a"},{url:"https://bad.example/a"}]),[a.url,"https://doi.org/10.1234/a"]);});
test("inspection prefers unvisited sources over previously attempted and inspected",()=>{assert.deepEqual(chooseInspectionLinks([a.url,b.url,"new"],[a],[{url:b.url,at:1}],2),["new",b.url]);});
test("direct web results restricted to allowed hosts, reject query credentials and do not mark verified",()=>{const out=directWebCandidates({web:{results:[{title:"Report",url:a.url},{title:"Duplicate",url:a.url},{title:"Unsafe",url:"https://evil.example/a"},{title:"Token",url:b.url+"?token=x"},{title:"Recall",url:b.url}]}});assert.equal(out.length,2);assert(out.every(x=>x.verified===false&&x.sourceInspected===false&&x.provider==="public_web"));});

test("only found authorized knowledge context is adapted; pending context never goes into synthesis",()=>{
 const records=[{knowledgeId:"k",revision:1,citations:[{evidenceId:"e",url:a.url,excerpt:a.excerpt}]}];
 assert.equal(authorizedInvestigationInput("crash",{status:"no_verified_context",records}).sources.length,0);
 const v=authorizedInvestigationInput("crash",{status:"found",records});
 assert.equal(v.sources.length,1);assert.equal(v.approvedEvidenceRefs[0].evidenceId,"e");
 assert.notEqual(v.inputHash,authorizedInvestigationInput("crash",{status:"found",records:[{...records[0],revision:2}]}).inputHash);
});


test("pending dossier preserves literal cues without asserting cause or footage inspection", () => {
  const dossier = buildPendingEvidenceDossier("Idaho crash", [a,b,
    {...a,excerpt:"Tampered material"}], [
    {url:"https://isp.idaho.gov/footage.mp4",type:"video"}]);
  assert.equal(dossier.sourceCount,2);
  assert.equal(dossier.mediaLeadCount,1);
  assert.equal(dossier.actualFootageInspected,false);
  assert.equal(dossier.verified,false);
  assert.equal(dossier.aiProcessingAllowed,false);
  assert.equal(dossier.sharedRetrievalAllowed,false);
  assert(dossier.coverage.witness_account > 0);
  assert(dossier.coverage.technical_context > 0);
  assert(dossier.passages.every(p => [a,b].find(s=>s.url===p.url).excerpt.includes(p.quote)));
  assert(dossier.passages.every(p=>p.status==="unreviewed_text_cue"));
});

test("conflict pairs bind existing source claims; timeline keeps literal reported time", () => {
  const d=buildInvestigationDraft(input,{claims,conflicts:[
    {left:0,right:1,issue:"Potential disagreement",missingEvidence:"Incident inspection"},
    {left:1,right:0,issue:"Duplicate",missingEvidence:"Review"},
    {left:0,right:99,issue:"Invented",missingEvidence:"Review"}
  ]});
  assert.equal(d.conflictPairs.length,1);
  assert.equal(d.conflictPairs[0].resolved,false);
  assert.deepEqual(d.conflictPairs[0].claimIds,d.claims.map(c=>c.id));
  assert.equal(d.reportedTimeline.length,1);
  assert.equal(d.reportedTimeline[0].eventTime,"10:30 AM");
  assert.equal(d.reportedTimeline[0].status,"reported_time_unconfirmed");
});
