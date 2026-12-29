"use strict";
const $=id=>document.getElementById(id),base="/api/admin/knowledge";
let token="",cursor=null,rows=[],busy=false;
const ops={
 "Classify selected legacy record":["POST","/legacy/ID/classify",{decision:"defer",privacyApproved:false,generalKnowledgeConfirmed:false,reviewNotes:""}],
 "Register retained source excerpt":["POST","/sources/snapshots",{taskId:"",sourceId:"",gapTargetId:"",gapRevisionId:"",expectedContentHash:"",rightsBasis:""}],
 "Discover approved task":["POST","/acquisition/ID/discover",{}],
 "List linked evidence targets":["GET","/gaps",{}],
 "Inspect linked evidence target":["GET","/gaps/ID",{}],
 "Register source snapshot":["POST","/sources/snapshots",{taskId:"",sourceId:"",content:"",contentURL:"",contentType:"authorized_excerpt",rightsBasis:""}],
 "Inspect own snapshot":["GET","/workbench/snapshot/ID",{}],
 "Approve source processing":["POST","/sources/snapshots/ID/approve",{expectedContentHash:"",expectedRightsBasis:"",authenticityConfirmed:false,privacyApproved:false,rightsApproved:false,externalAIProcessingApproved:false,reviewNotes:""}],
 "Extract approved snapshot":["POST","/sources/snapshots/ID/extract",{}],
 "Inspect candidate":["GET","/candidates/ID",{}],
 "Approve candidate privacy":["POST","/candidates/ID/approve-privacy",{expectedCandidateHash:"",privacyApproved:false,reviewNotes:""}],
 "Register approved candidate":["POST","/candidates/ID/register",{}],
 "Inspect evidence":["GET","/evidence/ID",{}],
 "Review evidence":["POST","/evidence/ID/review",{expectedEvidenceHash:"",decision:"requires_investigation",relation:"inconclusive",sourceType:"",authenticityConfirmed:false,sourceInspected:false,privacyApproved:false,rightsApproved:false,researchOrigin:"",independenceConfirmed:false,independenceNotes:"",methodologyNotes:"",limitations:"",reviewNotes:""}],
 "Inspect claim":["GET","/claims/ID",{}],
 "Promote assessed claim":["POST","/claims/ID/promote",{expectedEvidenceRevision:0,evidenceReviewed:false,limitationsReviewed:false,generalKnowledgeConfirmed:false,reviewNotes:""}],
 "Authorize verified sharing":["POST","/claims/ID/share",{expectedKnowledgeRevision:0,expectedEvidenceRevision:0,generalKnowledgeConfirmed:false,privacyApproved:false,distributionRightsApproved:false,evidenceDistributionApproved:false,reviewNotes:""}]
};
for(const name of Object.keys(ops))$("operation").add(new Option(name,name));
function template(){$("payload").value=JSON.stringify(ops[$("operation").value][2],null,2);}
$("operation").onchange=template;template();
const show=data=>$("result").textContent=JSON.stringify(data,null,2);
async function api(path,method="GET",body){
 if(!token)throw Error("Sign in first");
 const r=await fetch(base+path,{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:method==="POST"?JSON.stringify(body):undefined,cache:"no-store",redirect:"error"});
 if(!r.ok)throw Error("HTTP "+r.status+" — inspect authorization, record and service; do not blindly retry.");
 return r.json();
}
function clearSession(){token="";cursor=null;rows=[];$("records").replaceChildren();$("result").textContent="";template();$("notes").value="";$("confirmBatch").checked=false;$("discoverNow").checked=false;$("id").value="";$("next").disabled=true;}
async function task(fn){if(busy)return;busy=true;for(const b of document.querySelectorAll("button"))b.disabled=true;
 try{await fn();}catch(e){$("status").textContent=e.message;}finally{busy=false;for(const b of document.querySelectorAll("button"))b.disabled=false;$("next").disabled=!cursor;}}
$("login").onclick=()=>task(async()=>{
 const password=$("password").value;$("password").value="";
 clearSession();
 if(location.protocol!=="https:")throw Error("Use the trusted HTTPS service address");
 const r=await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key="+encodeURIComponent($("key").value.trim()),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("email").value,password,returnSecureToken:true}),redirect:"error"});
 if(!r.ok)throw Error("Firebase sign-in failed. Check email/password sign-in and verified account.");
 token=(await r.json()).idToken;await load();
});
$("useToken").onclick=()=>task(async()=>{const supplied=$("token").value.trim();$("token").value="";clearSession();if(location.protocol!=="https:")throw Error("Use HTTPS");token=supplied;await load();});
$("logout").onclick=()=>{clearSession();$("status").textContent="Signed out.";};
$("lane").onchange=()=>{cursor=null;rows=[];$("records").replaceChildren();$("next").disabled=true;};
async function load(after){
 const lane=$("lane").value;
 const page=await api("/workbench/queue?lane="+lane+(after?"&after="+after:""));
 if($("lane").value!==lane)return;
 cursor=page.nextCursor;rows=page.records;const list=$("records");list.replaceChildren();
 rows.forEach((row,i)=>{
  const el=document.createElement("article"),pre=document.createElement("pre");
  pre.textContent=JSON.stringify(row,null,2);el.append(pre);
  const b=document.createElement("button");b.textContent="Use record ID";b.onclick=()=>{$("id").value=row.id;};el.append(b);
  if(lane==="proposals"){const label=document.createElement("label"),c=document.createElement("input");c.type="checkbox";c.dataset.row=i;label.append(c,"Select this exact topic");el.append(label);}
  list.append(el);
 });
 $("status").textContent=rows.length+" records loaded."; $("confirmBatch").checked=false;
}
$("load").onclick=()=>task(()=>load());$("next").onclick=()=>task(()=>load(cursor));
$("batch").onclick=()=>task(async()=>{
 if($("lane").value!=="proposals"||!$("confirmBatch").checked)throw Error("Select and explicitly approve public topics");
 const selected=[...$("records").querySelectorAll("input:checked")].map(c=>rows[Number(c.dataset.row)]);
 if(!selected.length||selected.length>5||$("notes").value.trim().length<20)throw Error("Select 1–5 and enter review notes");
 const discoverNow=$("discoverNow").checked;
 if(discoverNow&&selected.length>2)throw Error("Select at most 2 for immediate discovery");
 if(!confirm("Approve these exact topics for public research and external search?"))return;
 show(await api("/workbench/approve","POST",{discoverNow,items:selected.map(r=>({proposalId:r.id,expectedTopic:r.topic,generalResearchApproved:true,externalQueryApproved:true,reviewNotes:$("notes").value}))}));
 await load();
});
$("run").onclick=()=>task(async()=>{
 const [method,path]=ops[$("operation").value],id=$("id").value.trim();
 if(path.includes("ID")&&!/^[a-f0-9]{64}$/.test(id))throw Error("Enter the exact record ID");
 const body=method==="POST"?JSON.parse($("payload").value):undefined;
 if(method==="POST"&&!confirm("Perform this exact operation? Review the input first."))return;
 show(await api(path.replace("ID",id),method,body));
 $("status").textContent="Operation returned. Inspect the result before continuing.";
});
