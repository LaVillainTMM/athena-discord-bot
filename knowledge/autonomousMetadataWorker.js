import {metadataLead} from "./publicMetadataClassification.js";
import {cachedPublication} from "./publicPublicationPolicy.js";
import {admin,firestore} from "../firebase.js";
import {runDueJob,researchFailureCode} from "../lib/researchControl.js";
import {fetchResearchJSON} from "./sourceDiscovery.js";
import {publicationDOI,validPublication,recordPublication} from "./publicPublicationPolicy.js";
import {createHash} from "node:crypto";
import {REGISTRY,approveRegistryRecord,matchPendingMetadata,metadataApprovalEnabled} from "./autonomousMetadataApproval.js";

// Existing registry is authoritative for discovery of previously acquired
// public DOI identifiers. Never send raw legacy text or user data to providers.
export async function runAutonomousMetadata(){
  if(!metadataApprovalEnabled())return {status:"disabled"};
  return runDueJob("machine_metadata_approval_v1",300000,async checkpoint=>{
    let q=firestore.collection(REGISTRY).orderBy(admin.firestore.FieldPath.documentId()).limit(25);
    if(/^[a-f0-9]{64}$/.test(checkpoint?.after||""))q=q.startAfter(checkpoint.after);
    const page=await q.get(),counts={};
    let refreshes=0,after=null;
    const tally=k=>{counts[k]=(counts[k]||0)+1;};
    for(const doc of page.docs){
      if(!metadataApprovalEnabled())break;
      const row=doc.data(),doi=publicationDOI(row?.facts?.doi);
      if(!doi||doc.id!==createHash("sha256").update(doi).digest("hex")||
         !validPublication(doi,row,row.checkedAt)){
        tally("invalid_registry");after=doc.id;continue;
      }
      // Do not skip stale records when the refresh allocation is exhausted.
      if(!validPublication(doi,row)){
        if(refreshes>=3)break;
        refreshes++;
        try{
          const data=await fetchResearchJSON("https://api.crossref.org/works/"+encodeURIComponent(doi));
          if(!await recordPublication(firestore,doi,data)){tally("registry_not_confirmed");after=doc.id;continue;}
          tally("registry_refreshed");
        }catch(e){
          tally(researchFailureCode(e)||"registry_unavailable");
          // Terminal missing resource is revisited on a later sweep, not
          // allowed to block every subsequent record; transient failures wait.
          if([403,404,410].includes(e?.status)){after=doc.id;continue;}
          break;
        }
      }
      const status=await approveRegistryRecord(firestore,doc.id);
      tally(status);
      if(["machine_approved","already_approved"].includes(status)){
        const sources=await firestore.collection("athena_knowledge")
          .where("source","==","https://doi.org/"+doi).limit(10).get();
        for(const source of sources.docs){
          tally(await matchPendingMetadata(firestore,source.id,doc.id));
        }
        if(sources.size===10)tally("match_window_limit");
      }
      after=doc.id;
    }
    console.log("[MachineMetadataApproval]",JSON.stringify(counts));
    return {counts,checkpoint:after&&after===page.docs.at(-1)?.id&&page.size<25
      ?null:{after:after||checkpoint?.after||null}};
  },300000,300000);
}

// Discover exact public identifiers from strictly recognized autonomous
// bibliographic records, instead of only refreshing an existing registry.
export async function acquireLegacyMetadata(){
  if(!metadataApprovalEnabled()||process.env.ATHENA_SOURCE_DISCOVERY!=="true"||
    process.env.ATHENA_KNOWLEDGE_ACQUISITION!=="true")return {status:"disabled"};
  return runDueJob("machine_legacy_metadata_acquisition_v1",300000,async checkpoint=>{
    let q=firestore.collection("athena_knowledge").where("platform","==","athena_autonomous")
      .orderBy(admin.firestore.FieldPath.documentId()).limit(25);
    if(typeof checkpoint?.after==="string"&&/^[A-Za-z0-9_-]{1,1500}$/.test(checkpoint.after))q=q.startAfter(checkpoint.after);
    const page=await q.get(),counts={};let after=null,acquired=0;
    const tally=k=>{counts[k]=(counts[k]||0)+1;};
    for(const doc of page.docs){
      const doi=metadataLead(doc.data());
      if(!doi){tally("not_bibliographic");after=doc.id;continue;}
      try{
        let fact=await cachedPublication(firestore,doi);
        if(!fact){
          if(acquired>=3)break;
          acquired++;
          // Only the exact public DOI is transmitted, never a legacy body.
          fact=await recordPublication(firestore,doi,await fetchResearchJSON("https://api.crossref.org/works/"+encodeURIComponent(doi)));
        }
        if(!fact){tally("registry_not_confirmed");after=doc.id;continue;}
        const id=createHash("sha256").update(doi).digest("hex");
        const result=await approveRegistryRecord(firestore,id);
        tally(result);
        if(["machine_approved","already_approved"].includes(result))tally(await matchPendingMetadata(firestore,doc.id,id));
        after=doc.id;
      }catch(e){
        tally(researchFailureCode(e)||"registry_unavailable");
        if([403,404,410].includes(e?.status)){after=doc.id;continue;}
        break;
      }
    }
    console.log("[MachineLegacyMetadataAcquisition]",JSON.stringify(counts));
    return {counts,checkpoint:!page.size||(after===page.docs.at(-1)?.id&&page.size<25)?null:{after:after||checkpoint?.after||null}};
  },300000,300000);
}
