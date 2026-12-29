import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {timelineCore,saveVerification} from './verificationTimeline.js';

export function publicationDOI(s){

  if(typeof s!=='string'||s.length>300) return null;

  const v=s.trim().toLowerCase();

  return /^10\.\d{4,9}\/[a-z0-9._;()/:+\-]+$/.test(v)
    ?v:null;
}

export function publicationFact(doi,data,now=Date.now()){

  doi=publicationDOI(doi);

  const m=data?.message;

  if(!doi||
    data?.status!=='ok'||
    data?.['message-type']!=='work'||
    publicationDOI(m?.DOI)!==doi)
      return null;

  const title=m.title?.[0];
  const publisher=m.publisher;
  const year=m.issued?.['date-parts']?.[0]?.[0];

  const clean=(v,max)=>
    typeof v==='string'&&
    v.trim()===v&&
    v.length>0&&
    v.length<=max&&
    !/[<>\p{Cc}\p{Cf}]/u.test(v);

  if(!clean(title,500)||
    !clean(publisher,200)||
    !Number.isInteger(year)||
    year<1000||year>2100)
      return null;

  const facts={
    doi,title,publisher,issuedYear:year
  };

  return {
    facts,
    source:'https://api.crossref.org/works/'+encodeURIComponent(doi),
    checkedAt:now,
    scope:'public_bibliographic_metadata',
    status:'source_verified',
    verificationMethod:'crossref_exact_doi_metadata_v1',
    contentHash:createHash('sha256')
      .update(JSON.stringify(facts))
      .digest('hex'),
    articleClaimsVerified:false,
    sharedClaimPromotion:false
  };
}

export async function recordPublication(db,doi,data){

  const fact=publicationFact(doi,data);

  if(!fact) return null;

  const id=createHash('sha256')
    .update(fact.facts.doi)
    .digest('hex');

  const ref=db.collection('athena_verified_publication_metadata').doc(id);
  const saved=await saveVerification(db,ref,fact,(saved,now)=>validPublication(fact.facts.doi,saved,now));
  if(process.env.ATHENA_AUTO_PUBLIC_METADATA_APPROVAL==="true"&&
     process.env.ATHENA_KNOWLEDGE_COMPLETION==="true"){
    try{
      const {approveRegistryRecord}=await import("./autonomousMetadataApproval.js");
      await approveRegistryRecord(db,id);
    }catch{console.warn("[MachineMetadataApproval] Deferred to registry worker");}
  }
  return saved;
}

export async function cachedPublication(db,doi,now=Date.now()){

  doi=publicationDOI(doi);

  if(!doi) return null;

  const id=createHash('sha256')
    .update(doi).digest('hex');

  const saved=(await db
    .collection('athena_verified_publication_metadata')
    .doc(id).get()).data();

  return validPublication(doi,saved,now);
}

export function validPublication(doi,saved,now=Date.now()){
  const core=timelineCore(saved);
  if(!core||
    !Number.isSafeInteger(saved.checkedAt)||
    saved.checkedAt>now||
    now-saved.checkedAt>86400000)
      return null;

  const f=saved.facts;

  const rebuilt=publicationFact(doi,{
    status:'ok',
    'message-type':'work',
    message:{
      DOI:f?.doi,
      title:[f?.title],
      publisher:f?.publisher,
      issued:{'date-parts':[[f?.issuedYear]]}
    }
  },saved.checkedAt);

  if(!rebuilt||!isDeepStrictEqual(core,rebuilt)) return null;
  return saved;
}

export function formatPublication(f){

  if(!f)
    return 'Publication metadata could not be automatically verified. No claim was promoted.';

  return 'Automatically verified Crossref publication metadata (registry fields only):\n'+
    JSON.stringify(f.facts,null,2)+
    '\nSource: '+f.source+
    '\nThis verifies registered metadata, not the article findings, peer review, or truth of its conclusions.';
}
