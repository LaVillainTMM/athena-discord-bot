import {countryProfileRequest,countryProfileReply} from "./verifiedCountryProfile.js";
import {statisticRequest,statisticReply} from "./officialStatistics.js";
// Shared exact public registry commands; safe without a conversation provider.
// Machine verification is restricted to registry fields, never publication
// findings, applicability, incident causation, or arbitrary legacy claims.
import {lookupRecall,formatRecall,recallId} from "./officialRecallPolicy.js";
import {publicationDOI,cachedPublication,recordPublication,formatPublication} from "./publicPublicationPolicy.js";

export function structuredFactRequest(text){
  if(typeof text!=="string"||text.length>350)return null;
  const s=text.trim().replace(/^(?:(?:hey|ok|okay)\s+)?(?:athena|atina|athina|athene)[,\s]+/i,"");
  const r=/^(?:research\s+verify\s+recall:\s*|(?:verify|what is|tell me about|explain)\s+(?:nhtsa\s+)?(?:recall|campaign)\s+)(\d{2}V\d{6})[?.!]?$/i.exec(s);
  if(r)return {kind:"recall",id:recallId(r[1])};
  const p=/^(?:research\s+verify\s+publication:\s*|(?:verify|look up|what is)\s+(?:publication|doi)\s+)(.+)$/i.exec(s);
  const doi=p&&publicationDOI(p[1]);
  return doi?{kind:"publication",id:doi}:statisticRequest(text)||countryProfileRequest(text);
}
export async function structuredFactReply(db,req,{fetchJSON,runJob}){
  try{
    if(req.kind==="country_profile")return countryProfileReply(db,req);
    if(req.kind==="statistic")return statisticReply(db,req,{fetchJSON,runJob});
    if(req.kind==="recall")return formatRecall(await lookupRecall(req.id,{db,fetchJSON,
      runJob:work=>runJob("official_recall_lookup",60000,work,30000,60000)}));
    if(req.kind==="publication"){
      const prior=await cachedPublication(db,req.id);
      if(prior)return formatPublication(prior);
      const job=await runJob("official_publication_lookup",60000,async()=>{
        const data=await fetchJSON("https://api.crossref.org/works/"+encodeURIComponent(req.id));
        return recordPublication(db,req.id,data);
      },30000,60000);
      return job.status==="completed"&&job.result?formatPublication(job.result):
        "Publication verification: "+job.status+". No current confirmed registry record returned.";
    }
  }catch{return "Official registry lookup unavailable. No new fact has been verified.";}
  return null;
}
