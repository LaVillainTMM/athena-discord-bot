import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { nextBreadthPlan, BREADTH_TOPICS } from "./breadthExpansionPolicy.js";
import { extractMediaLeads, buildEventResearchPlan, chooseEventResearchDimensions, selectEvidencePassages } from "./eventEvidencePolicy.js";
import { investigationInput, buildInvestigationDraft } from "./investigationPolicy.js";
import { buildLiveInvestigationBlock, isInvestigationRequest } from "./investigationContext.js";
import { classifyIntelligenceRequest } from "./intelligenceRoutingPolicy.js";
const url="https://isp.idaho.gov/report", recall="https://www.nhtsa.gov/recall";
const snapshot=(url,excerpt)=>({url,excerpt,excerptHash:createHash("sha256").update(excerpt).digest("hex")});
const a=snapshot(url,"A witness reported a lane change and subsequent loss of control before the collision.");
const b=snapshot(recall,"The notice describes a potential component failure, not an incident-specific finding.");
const input=investigationInput("Investigate hypothetical Idaho crash",[a,b]);
const claims=[a,b].map((s,i)=>({sourceId:input.sources.find(x=>x.url===s.url).id,quote:s.excerpt,statement:s.excerpt,kind:i?"technical_context":"witness_statement"}));
const link=(from,to,extra={})=>({from,to,mechanism:"Conditional mechanism, not a finding",incidentSupports:[0],contextSupports:[],challenges:[],missingEvidence:"Incident inspection required",...extra});
const valid=[link("Lane change","Loss of control"),link("Component failure","Loss of control",{contextSupports:[1]}),link("loss of control","Collision")];
test("bounded expansion resumes from persisted cursor and rotates through every seed topic",()=>{
 let checkpoint=null; const topics=new Set();
 for(let i=0;i<BREADTH_TOPICS.length;i++){const p=nextBreadthPlan(checkpoint);topics.add(p.topic);assert.equal(p.offset,5);checkpoint=p.next;}
 assert.equal(topics.size,BREADTH_TOPICS.length);assert.equal(nextBreadthPlan(checkpoint).offset,10);
 assert.deepEqual(nextBreadthPlan({index:-1}),nextBreadthPlan(null));
});
test("breadth wraps at finite offset and never exceeds 100",()=>{const p=nextBreadthPlan({index:BREADTH_TOPICS.length*20-1});assert.equal(p.offset,100);assert.equal(p.next.index,0);});
test("media leads preserve provenance and never claim inspection",()=>{
 const m=extractMediaLeads('<a href="/crash.pdf">Idaho crash report</a><a href="/camera.mp4">Dashcam footage</a><a href="https://bad.example/cam.mp4">Idaho footage</a><a href="/secret.pdf?token=abc">Idaho report</a><nav><a href="/nav.pdf">Idaho report</a></nav>',url,"Idaho crash");
 assert.equal(m.length,2);assert.deepEqual(m.map(x=>x.type),["document","video"]);assert(m.every(x=>x.fromURL===url&&!x.inspected&&!x.verified));
});
test("causal chains and possible convergence preserve exact link IDs and remain provisional",()=>{
 const d=buildInvestigationDraft(input,{claims,causalLinks:valid});assert.equal(d.causalLinks.length,3);assert.equal(d.causalChains.length,2);assert.equal(d.convergingFactors.length,1);
 assert.deepEqual(d.convergingFactors[0].factors,["Lane change","Component failure"]);
 assert(d.causalChains.every(c=>c.linkIds.length===2&&!c.causationConfirmed&&!c.eventIdentityConfirmed));assert.equal(d.convergingFactors[0].interactionConfirmed,false);assert.equal(d.verified,false);
});
test("cycle never forms a circular causal path",()=>{const d=buildInvestigationDraft(input,{claims,causalLinks:[...valid,link("Collision","Lane change")]});assert(d.causalChains.every(c=>new Set(c.steps.map(s=>s.toLowerCase())).size===c.steps.length));});
test("technical recall without incident support cannot create a chain",()=>{const d=buildInvestigationDraft(input,{claims,causalLinks:[link("Recall","Failure",{incidentSupports:[1]}),link("Failure","Collision")]});assert.equal(d.causalLinks.length,1);assert.equal(d.causalChains.length,0);});
test("unrelated labels never manufacture the missing link",()=>{const d=buildInvestigationDraft(input,{claims,causalLinks:[link("A","B"),link("C","D")]});assert.equal(d.causalChains.length,0);});
test("cross-link contradictions retained",()=>{const d=buildInvestigationDraft(input,{claims,causalLinks:[link("A","B",{contextSupports:[1]}),link("B","C",{challenges:[1]})]});assert.deepEqual(d.causalChains[0].crossLinkConflicts,[d.claims[1].id]);});
test("live questions use full pathway; ordinary greetings avoid extraction",async()=>{assert(isInvestigationRequest("What happened in Idaho?"));assert.equal(classifyIntelligenceRequest("What happened in Idaho?").mode,"full");assert.equal(await buildLiveInvestigationBlock("Hello",{},null),"");});
test("pending context and unavailable evidence never call the model",async()=>{const fake={getGenerativeModel(){throw new Error("must not call")}};const v=await buildLiveInvestigationBlock("Investigate this",{status:"no_verified_context",records:[{citations:[{url,excerpt:a.excerpt,evidenceId:"x"}]}]},fake);assert.match(v,/No eligible reviewed excerpts/);});
const reviewed={status:"found",records:[{knowledgeId:"k",revision:1,citations:[{evidenceId:"e",url,excerpt:a.excerpt}]}]};
test("live structured analysis binds quotes and only includes current authorized excerpts",async()=>{
 const fake={getGenerativeModel(config,options){assert.equal(options.timeout,12000);return {async generateContent(raw){const i=JSON.parse(raw);assert.equal(i.sources.length,1);return {response:{text:()=>JSON.stringify({claims:[{sourceId:i.sources[0].id,quote:a.excerpt,statement:"Witness reported movement",kind:"witness_statement"},{sourceId:"invented",quote:a.excerpt,statement:"Invented",kind:"official_finding"}]})}}}}}};
 const v=await buildLiveInvestigationBlock("Investigate Idaho",reviewed,fake);assert.match(v,/PROVISIONAL INVESTIGATION DRAFT/);const draft=JSON.parse(v.split("\n")[2]);assert.equal(draft.claims.length,1);assert.equal(draft.verified,false);assert.equal(draft.approvedEvidenceRefs[0].evidenceId,"e");
});
test("live model failure cannot become a finding",async()=>{const fake={getGenerativeModel(){throw Error("unavailable")}};assert.match(await buildLiveInvestigationBlock("Investigate Idaho",reviewed,fake),/Structured analysis unavailable/);});
test("live extraction single-flight does not queue overlapping work",async()=>{
 let release;const fake={getGenerativeModel(){return {generateContent:()=>new Promise(resolve=>{release=resolve})}}};
 const first=buildLiveInvestigationBlock("Investigate Idaho",reviewed,fake);assert.match(await buildLiveInvestigationBlock("Investigate Idaho",reviewed,fake),/busy/);release({response:{text:()=>"{}"}});await first;
});

test("missing evidence changes safe follow-up priority without starving the complete rotation",()=>{
 const plan=buildEventResearchPlan("Idaho crash");
 const draft={coverage:{officialAssertions:2,witnessAssertions:1,technicalAssertions:0},reportedTimeClaims:["a"],causalLinks:[],hypotheses:[],missingEvidence:["Do not forward arbitrary generated search text"]};
 assert.equal(chooseEventResearchDimensions(plan,1,draft)[1].dimension,"technical_context");
 const seen=new Set([0,2,4,6].map(i=>chooseEventResearchDimensions(plan,i,draft)[1].dimension));assert.equal(seen.size,4);
 assert(chooseEventResearchDimensions(plan,1,draft).every(p=>!p.query.includes("Do not forward")));
});


test("public acquisition seeds remain pending, private and unsupported sources are rejected", async()=>{
 const {publicGapSeed}=await import("./sourceDiscoveryPolicy.js");
 const record={
   platform:"athena_autonomous",
   user_id:null,
   knowledgeScope:"unclassified",
   verified:false,
   sharedRetrievalAllowed:false,
   verificationStatus:"pending",
   title:"Synthetic Idaho crash",
   source:url
 };
 const id="auto_"+"a".repeat(64);
 const seed=publicGapSeed(record,id);

 assert.equal(seed.data.knowledgeId,id);
 assert.equal(seed.data.status,"pending");
 assert.equal(seed.data.verified,false);
 assert.equal(seed.data.sharedRetrievalAllowed,false);

 for(const changes of [
   {user_id:"private"},
   {knowledgeScope:"private"},
   {verified:true},
   {source:"https://evil.example/report"},
   {source:"https://isp.idaho.gov/report?token=secret"}
 ]) {
   assert.equal(publicGapSeed({...record,...changes},id),null);
 }

 assert.equal(publicGapSeed(record,"legacy"),null);
});

test("literal identity anchors and link accounting retain uncertainty across repeated quotes",()=>{
 const same=snapshot("https://www.nhtsa.gov/synthetic",a.excerpt);
 const i=investigationInput("Idaho crash",[a,same,b]);

 const all=[a,same,b].map((s,n)=>({
   sourceId:i.sources.find(x=>x.url===s.url).id,
   quote:s.excerpt,
   statement:s.excerpt,
   kind:n===2?"technical_context":"witness_statement"
 }));

 const d=buildInvestigationDraft(i,{
   claims:all,
   causalLinks:[
     link("Lane change","Loss of control",{
       incidentSupports:[0,1],
       contextSupports:[2]
     })
   ],
   identityAnchors:[
     {claim:0,type:"location",value:"Idaho"},
     {claim:0,type:"date",value:"invented"},
     {claim:2,type:"location",value:"notice"}
   ]
 });

 assert.equal(d.identityAnchors.length,0);

 const counts=d.causalLinks[0].evidenceAccounting;

 assert.equal(counts.incident.hosts,2);
 assert.equal(counts.incident.distinctQuotes,1);
 assert.equal(counts.incident.repeatedQuote,true);
 assert.equal(counts.incident.independenceConfirmed,false);
 assert.equal(counts.context.assertions,1);
 assert.equal(d.verified,false);

 assert(d.missingEvidence.some(
   x=>x.includes("independent incident-specific")
 ));
});

test("real literal anchor is retained without establishing event identity",()=>{
 const s=snapshot(
   url,
   "On December 2 a collision was reported in Idaho by investigators."
 );

 const i=investigationInput("Idaho crash",[s]);

 const d=buildInvestigationDraft(i,{
   claims:[{
     sourceId:i.sources[0].id,
     quote:s.excerpt,
     statement:s.excerpt,
     kind:"official_finding"
   }],
   identityAnchors:[
     {claim:0,type:"date",value:"December 2"},
     {claim:0,type:"location",value:"Idaho"},
     {claim:0,type:"report_identifier",value:"made up"}
   ]
 });

 assert.equal(d.identityAnchors.length,2);

 assert(d.identityAnchors.every(
   x=>x.status==="reported_unconfirmed"
 ));

 assert.equal(d.coverage.eventIdentityConfirmed,false);
});

const interaction={
 links:[0,1],
 mechanism:"A component failure during a lane change might reduce control.",
 interactionSupports:[],
 challenges:[],
 alternativeExplanation:"Road conditions alone may explain the movement.",
 missingEvidence:"Inspect the vehicle and synchronize the reported timeline.",
 disconfirmingEvidence:"Evidence that the component remained intact during the maneuver."
};

test("interaction is conditional, not established by converging links",()=>{
 const d=buildInvestigationDraft(input,{claims,causalLinks:valid,factorInteractions:[interaction]});
 assert.equal(d.factorInteractions.length,1);
 assert.equal(d.factorInteractions[0].status,"untested_conditional_interaction");
 assert.equal(d.factorInteractions[0].interactionConfirmed,false);
 assert.deepEqual(d.factorInteractions[0].linkIds,d.causalLinks.slice(0,2).map(l=>l.id));
 assert(d.missingEvidence.includes(interaction.disconfirmingEvidence));
});

test("interaction rejects invalid links, technical-only support and contradictory references",()=>{
 const d=buildInvestigationDraft(input,{claims,causalLinks:valid,factorInteractions:[{...interaction,links:[0,2]},{...interaction,interactionSupports:[1]},{...interaction,interactionSupports:[0],challenges:[0]}]});
 assert.equal(d.factorInteractions.length,0);
 const rejected=buildInvestigationDraft(input,{claims,causalLinks:[{...valid[0],incidentSupports:[1]},...valid.slice(1)],factorInteractions:[interaction]});
 assert.equal(rejected.factorInteractions.length,0);
});

test("reported interaction remains unverified even with incident assertion",()=>{
 const d=buildInvestigationDraft(input,{claims,causalLinks:valid,factorInteractions:[{...interaction,interactionSupports:[0]}]});
 assert.equal(d.factorInteractions[0].status,"unverified_reported_interaction");
 assert.equal(d.factorInteractions[0].causationConfirmed,false);
});

test("report lists, tables and quotations can supply bounded relevant excerpts",()=>{
 const html='<nav><li>Idaho crash irrelevant navigation text should not be retained.</li></nav><li>Idaho officers reported a collision near the highway junction.</li><table><tr><td>Idaho crash</td><td>Inspection of the vehicle remains incomplete.</td></tr></table><blockquote>A witness in Idaho described a lane change before the crash.</blockquote>';
 const out=selectEvidencePassages(html,"Idaho crash");
 assert.match(out,/officers reported/);
 assert.match(out,/Inspection of the vehicle/);
 assert.match(out,/witness in Idaho/);
 assert(!out.includes("navigation text"));
});
