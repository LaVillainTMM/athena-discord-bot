import {createHash} from 'node:crypto';
import {gapPrivacyExclusion} from './sourceDiscoveryPolicy.js';
import {publicationDOI,cachedPublication} from './publicPublicationPolicy.js';

export const METADATA_CHECK_LIMIT=25;

// Classify public bibliographic references only.
// Do not authorize the entire original record.

export function metadataLead(record){

  if(!record||gapPrivacyExclusion(record)||
     record.platform!=='athena_autonomous'||
     record.user_id!==null||
     ![undefined,null,'','unclassified','general'].includes(record.knowledgeScope)||
     [
       record.owner,
       record.ownerId,
       record.author_id,
       record.discord_user_id,
       record.athenaUserId,
       record.source_user_id,
       record.userAssociated
     ].some(Boolean)||
     record.verified===true||
     record.sharedRetrievalAllowed===true||
     record.cacheEligible===true||
     record.approvalAuditId||
     record.sharingAuditId||
     ![undefined,null,'pending'].includes(record.verificationStatus))
       return null;

  if(typeof record.title!=='string'||
     record.title.length>500||
     typeof record.content!=='string'||
     record.content.length>1000||
     !record.content.startsWith(
       'Publication metadata (not verified claims): '+
       record.title+'\nPublisher: '
     )||
     typeof record.source!=='string'||
     record.source.length>500||
     (record.sourceKey!=null&&record.sourceKey!==record.source))
       return null;

  try{

    const u=new URL(record.source);

    if(u.protocol!=='https:'||
       u.hostname!=='doi.org'||
       u.username||
       u.password||
       u.port||
       u.search||
       u.hash||
       u.href!==record.source)
         return null;

    const doi=publicationDOI(
      decodeURIComponent(u.pathname.slice(1))
    );

    if(!doi) return null;

    if(record.contentHash!=null&&
       record.contentHash!==createHash('sha256')
         .update(
           record.content.normalize('NFC')
             .replace(/\r\n?/g,'\n').trim()
         ).digest('hex'))
           return null;

    return doi;

  }catch{

    return null;
  }
}

export async function classifyPublicMetadata(
  record,
  db,
  now=Date.now()
){

  const doi=metadataLead(record);

  if(!doi)
    return {status:'ineligible'};

  let fact;

  try{

    fact=await cachedPublication(
      db,doi,now
    );

  }catch{

    return {status:'unavailable'};
  }

  if(!fact)
    return {status:'not_confirmed'};

  const f=fact.facts;

  const expected=
    `Publication metadata (not verified claims): ${f.title}\nPublisher: ${f.publisher}\nYear: ${f.issuedYear}`;

  if(record.title!==f.title||
     record.content!==expected)
       return {status:'not_confirmed'};

  return {

    status:'source_metadata_confirmed',

    scope:'public_bibliographic_metadata',

    doi,

    checkedAt:fact.checkedAt,

    originalRecordAuthorized:false,

    articleClaimsVerified:false
  };
}
