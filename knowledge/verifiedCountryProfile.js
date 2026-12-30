// Revalidated public source fields and a transparent derived arithmetic result.
// No unrestricted general-claim promotion, private inputs, or model inference.
import {COUNTRIES,INDICATORS,STATISTICS,readStatistic,statisticId} from "./officialStatistics.js";
export function countryProfileRequest(text){
  if(typeof text!=="string"||text.length>160)return null;
  const s=text.trim().replace(/^(?:athena[, ]+)?/i,"");
  const m=/^(?:show (?:me )?|give me |what is the )?(?:verified (?:country )?(?:profile|overview)|verified statistics) (?:of|for) ([a-z ]{3,32}) (?:in|for) (\d{4})[?.!]?$/i.exec(s);
  if(!m)return null;
  const country=Object.keys(COUNTRIES).find(k=>k.toLowerCase()===m[1].toLowerCase()||COUNTRIES[k].toLowerCase()===m[1].toLowerCase());
  const year=Number(m[2]);
  return country&&year>=1960&&year<new Date().getUTCFullYear()?{kind:"country_profile",country,year}:null;
}
export async function countryProfileReply(db,request,now=Date.now()){
  if(request?.kind!=="country_profile"||!Object.hasOwn(COUNTRIES,request.country)||!Number.isInteger(request.year)||request.year<1960||request.year>=new Date(now).getUTCFullYear())return null;
  const confirmed={},missing=[];
  for(const indicator of Object.keys(INDICATORS)){
    const q={kind:"statistic",country:request.country,year:request.year,indicator};
    try{
      const row=readStatistic((await db.collection(STATISTICS).doc(statisticId(q)).get()).data(),q,now);
      if(row)confirmed[indicator]=row.current;else missing.push(INDICATORS[indicator].name);
    }catch{missing.push(INDICATORS[indicator].name);}
  }
  const lines=["Verified public statistical profile: "+COUNTRIES[request.country]+", "+request.year+"."];
  for(const [id,row] of Object.entries(confirmed)){
    lines.push(INDICATORS[id].name+": "+row.value+" "+row.unit+". Source: "+row.source);
  }
  const pop=confirmed["SP.POP.TOTL"],area=confirmed["AG.LND.TOTL.K2"];
  if(pop&&area)lines.push("Derived population density: "+(pop.value/area.value).toFixed(2)+" people per square kilometer (population divided by land area; same-year source fields).");
  if(missing.length)lines.push("Not confirmed from current retained receipts: "+missing.join(", ")+". Ask for an individual field to request acquisition.");
  lines.push("Source: World Bank World Development Indicators. This is a limited source-field profile, not a universally verified account of the country.");
  return lines.join("\n");
}
