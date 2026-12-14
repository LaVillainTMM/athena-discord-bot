import {publicationDOI} from './publicPublicationPolicy.js';

function candidate(row,provider){
  if(!row||row.provider!==provider) return null;

  const doi=publicationDOI(row.doi);

  if(!doi||row.url!=='https://doi.org/'+doi||
     typeof row.title!=='string'||!row.title.trim()||row.title.length>500||
     /[<>\p{Cc}\p{Cf}]/u.test(row.title)||
     !Number.isInteger(row.publishedYear)||row.publishedYear<1000||row.publishedYear>2100)
    return null;

  if(provider==='pubmed' && !/^\d{1,12}$/.test(row.registryRecordId||'')) return null;

  return {
    doi,
    title:row.title,
    publishedYear:row.publishedYear,
    registryRecordId:provider==='pubmed'?row.registryRecordId:null
  };
}

const normalize=s=>s.normalize('NFC').replace(/\s+/g,' ').trim().replace(/\.$/,'');

export function compareRegistryCandidates(rows,now=Date.now()){

  if(!Array.isArray(rows)) return [];

  const bounded=rows.slice(0,20);

  const cross=bounded.map(r=>candidate(r,'crossref')).filter(Boolean);
  const med=bounded.map(r=>candidate(r,'pubmed')).filter(Boolean);

  const out=[];

  for(const a of cross){

    if(out.some(r=>r.doi===a.doi)) continue;

    const matches=med.filter(b=>b.doi===a.doi);

    if(matches.length!==1||cross.filter(b=>b.doi===a.doi).length!==1) continue;

    const b=matches[0];

    const titleMatches=normalize(a.title)===normalize(b.title);

    const yearMatches=a.publishedYear===b.publishedYear;

    out.push({

      doi:a.doi,
      checkedAt:now,

      status:titleMatches&&yearMatches
        ?'registry_agreement'
        :'registry_discrepancy',

      titleMatches,
      yearMatches,

      crossref:{
        title:a.title,
        year:a.publishedYear,
        source:'https://api.crossref.org/works/'+encodeURIComponent(a.doi)
      },

      pubmed:{
        title:b.title,
        year:b.publishedYear,
        source:'https://pubmed.ncbi.nlm.nih.gov/'+b.registryRecordId+'/'
      },

      independentStudies:false,
      articleClaimsVerified:false,
      sharedClaimPromotion:false
    });

    if(out.length===5) break;
  }

  return out;
}
