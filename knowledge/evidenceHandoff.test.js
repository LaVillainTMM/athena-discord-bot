import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { buildEventResearchPlan, chooseEventResearchDimensions, selectEvidencePassages } from "./eventEvidencePolicy.js";
import { authorizedInvestigationInput, investigationInput, chooseInspectionLinks } from "./investigationPolicy.js";
import { formatKnowledgeContext } from "./knowledgeContextPolicy.js";
import { validateReviewAction } from "./knowledgeAuthorizationPolicy.js";
const hash=s=>createHash("sha256").update(s).digest("hex");
const url="https://isp.idaho.gov/report", other="https://www.nhtsa.gov/recall";
const topic="Synthetic Idaho crash", key=hash(topic.toLowerCase());
const excerpt="Synthetic witness reported a lane change before the collision.";
const rev={url,excerpt,excerptHash:hash(excerpt),responseHash:hash("sample"),kind:"public_text_excerpt",reviewStatus:"pending",verified:false,sharedRetrievalAllowed:false};
const revisionId=hash(JSON.stringify([url,rev.excerptHash,rev.responseHash]));
test("unrelated paragraphs are not retained as evidence",()=>assert.equal(selectEvidencePassages("<p>Completely unrelated boilerplate of sufficient length for extraction.</p>",topic),""));
test("pending local cues guide missing dimensions without forwarding model text",()=>{
 const plan=buildEventResearchPlan(topic);
 const pending={coverage:{official_record:1,witness_account:1,reported_timing:1,media_reference:1,technical_context:0,environmental_context:1,uncertainty:0}};
 assert.equal(chooseEventResearchDimensions(plan,1,null,pending)[1].dimension,"technical_context");
 assert.equal(new Set([0,2,4,6].map(i=>chooseEventResearchDimensions(plan,i,null,pending)[1].dimension)).size,4);
});
test("successful and exhausted source inspections are not retried that day",()=>{
 const now=Date.now(), alt="https://isp.idaho.gov/another", third="https://www.ntsb.gov/report";
 assert.deepEqual(chooseInspectionLinks([url,other,alt,third],[rev],[{url,at:now,status:"excerpt_obtained"},{url:other,at:now,status:"source_limit"}],3),[alt,third]);
 assert.deepEqual(chooseInspectionLinks([url,other],[rev],[{url,at:now-86400001,status:"excerpt_obtained"}]),[other,url]);
});
test("inspection batches diversify hosts but do not override attempt limits",()=>{
 const alt="https://isp.idaho.gov/another", now=Date.now();
 assert.deepEqual(chooseInspectionLinks([url,alt,other],[],[],2),[url,other]);
 assert.deepEqual(chooseInspectionLinks([url,other],[],[{url,at:now-100,status:"unavailable"},{url,at:now,status:"unavailable"}]),[other]);
});
test("already authorized HTTPS citations outside fetch allowlist can be analyzed, pending cannot",()=>{
 const outside="https://example.org/reviewed-report";
 const s={url:outside,excerpt,excerptHash:hash(excerpt)};
 assert.equal(investigationInput(topic,[s]).sources.length,0);
 const records=[{knowledgeId:"k",revision:1,citations:[{url:outside,excerpt,evidenceId:"e",publisher:"Synthetic publisher",sourceType:"official_report"},{url:outside+"?secret=x",excerpt,evidenceId:"bad"}]}];
 const approved=authorizedInvestigationInput(topic,{status:"found",records});
 assert.equal(approved.sources.length,1);assert.equal(approved.sources[0].publisher,"Synthetic publisher");assert.equal(approved.approvedEvidenceRefs[0].evidenceId,"e");
 assert.equal(authorizedInvestigationInput(topic,{status:"disabled",records}).sources.length,0);
});
test("citation-heavy claims cannot crowd out other claims within a bounded context",()=>{
 const mk=id=>({knowledgeId:id,content:"a".repeat(600),citations:Array.from({length:20},(_,i)=>({url:`https://example.org/${i}`,excerpt:"b".repeat(500)}))});
 const v=formatKnowledgeContext([mk("a"),mk("b")],5000), rows=JSON.parse(v);
 assert(v.length<=5000);assert.equal(rows.length,2);assert(rows.every(r=>r.citations.length>=2&&r.omittedCitationCount===20-r.citations.length));
});
test("review directory requires a recognized reviewer action",()=>assert.doesNotThrow(()=>validateReviewAction("view_gap_review")));
test("review directory preserves exact archived pointers and hides altered/private material",async()=>{
 const root=fileURLToPath(new URL("../",import.meta.url)),dir=await mkdtemp(join(tmpdir(),"athena-gap-review-"));
 try {
  await mkdir(join(dir,"knowledge"));await writeFile(join(dir,"package.json"),'{"type":"module"}');
  for(const f of ["gapReviewDirectory.js","eventEvidencePolicy.js","sourceDiscoveryPolicy.js"]) await copyFile(join(root,"knowledge",f),join(dir,"knowledge",f));
  await writeFile(join(dir,"firebase.js"),`export const rows=new Map();export const admin={firestore:{FieldPath:{documentId:()=>"id"}}};function collection(path){return {doc(id){return {id,collection:n=>collection(path+"/"+id+"/"+n),get:async()=>({data:()=>rows.get(path+"/"+id)})}},orderBy(){return this},limit(){return this},startAfter(){return this},async get(){const docs=[...rows].filter(([k])=>k.startsWith(path+"/")&&!k.slice(path.length+1).includes("/")).map(([k,v])=>({id:k.slice(path.length+1),data:()=>v}));return {docs,size:docs.length}}}}export const firestore={collection};`);
  const {rows}=await import(pathToFileURL(join(dir,"firebase.js")).href);
  const {listGapReviews,getGapReview}=await import(pathToFileURL(join(dir,"knowledge/gapReviewDirectory.js")).href);
  const p="a".repeat(64),t="b".repeat(64),k="auto_"+"c".repeat(64),uid="reviewer";
  rows.set("athena_gap_targets/"+key,{topic,source:url,knowledgeId:k,proposalId:p,evidenceIntake:[rev]});
  rows.set("athena_knowledge/"+k,{title:topic,source:url,platform:"athena_autonomous",user_id:null,knowledgeScope:"unclassified"});
  rows.set("athena_research_proposals/"+p,{topic,approvedBy:uid,taskId:t});
  rows.set("athena_acquisition_queue/"+t,{requestedBy:uid,taskId:t,proposalId:p,status:"awaiting_source_inspection",discoveredSourceIds:[hash("url:"+url)]});
  rows.set(`athena_gap_targets/${key}/source_revisions/${revisionId}`,rev);
  rows.set(`athena_gap_targets/${key}/source_revisions/${"d".repeat(64)}`,{...rev,excerpt:"altered"});
  assert.equal((await listGapReviews()).records.length,1);
  const detail=await getGapReview(key,undefined,uid);
  assert.equal(detail.revisions.length,1);assert.equal(detail.revisions[0].registration.expectedContentHash,rev.excerptHash);
  assert.equal(detail.revisions[0].registration.gapRevisionId,revisionId);assert.equal(detail.verified,false);
  assert.equal((await getGapReview(key,undefined,"other-reviewer")).revisions[0].registration,null);
  rows.get("athena_knowledge/"+k).user_id="private";
  assert.equal((await listGapReviews()).records.length,0);assert.equal(await getGapReview(key,undefined,uid),null);
 }finally{await rm(dir,{recursive:true,force:true});}
});
