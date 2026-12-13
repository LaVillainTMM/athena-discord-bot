const manual=/^https:\/\/docs\.blender\.org\/manual\/en\/(?:latest|[0-9]+\.[0-9]+)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.html$/;
const poly=/^https:\/\/polyhaven\.com\/a\/[a-z0-9_-]+$/;
const ambient=/^https:\/\/ambientcg\.com\/view\?id=[A-Za-z0-9_-]+$/;

export function resourceURL(value) {
  if(typeof value!=='string'||value.length>500) return null;
  if(manual.test(value)) return {url:value,kind:'manual'};
  if(poly.test(value)||ambient.test(value)) return {url:value,kind:'asset'};
  return null;
}

export function publicTopic(value) {
  if(typeof value!=='string') throw Error('Invalid topic');
  const s=value.trim().replace(/ +/g,' ');
  if(s.length<3||s.length>160||!(/^[\p{L}\p{N}][\p{L}\p{N} ,.'()-]*$/u.test(s)))
    throw Error('Use a short public topic, not a file path or URL');
  return s;
}

export function resourceRequest(body) {
  if(body?.consent!==true||!['search','read'].includes(body.action))
    throw Error('Consent required');

  const query=publicTopic(body.query);

  if(body.action==='read'&&resourceURL(body.url)?.kind!=='manual')
    throw Error('Manual pages only');

  if(body.action==='search'&&body.url!==undefined)
    throw Error('Unexpected URL');

  return {
    action:body.action,
    query,
    ...(body.action==='read'?{url:body.url}:{})
  };
}

function plain(v,limit) {
  return typeof v==='string'
    ? v.replace(/<[^>]*>/g,' ')
       .replace(/[\p{Cc}\p{Cf}]/gu,' ')
       .replace(/\s+/g,' ')
       .trim().slice(0,limit)
    : '';
}

export function resourceLeads(data) {
  const rows=Array.isArray(data?.web?.results)
    ? data.web.results.slice(0,20)
    : [];

  const seen=new Set(), docs=[], assets=[];

  for(const row of rows) {
    const lead=resourceURL(row?.url),title=plain(row?.title,160);

    if(!lead||!title||seen.has(lead.url)) continue;

    seen.add(lead.url);

    (lead.kind==='manual'?docs:assets).push({
      ...lead,title,snippet:plain(row.description,420)
    });
  }

  return [...docs.slice(0,3),...assets.slice(0,3)];
}

export async function searchCreative(query,{fetchJSON,runJob}) {
  query=publicTopic(query);

  const u=new URL('https://api.search.brave.com/res/v1/web/search');

  u.searchParams.set(
    'q',
    'Blender '+query+' (site:docs.blender.org OR site:polyhaven.com OR site:ambientcg.com)'
  );

  u.searchParams.set('count','20');
  u.searchParams.set('safesearch','strict');

  const job=await runJob(async()=>({
    leads:resourceLeads(await fetchJSON(u))
  }));

  return {
    status:job.status,
    query,
    leads:job.status==='completed'?job.result.leads:[]
  };
}

export async function readCreative(query,url,{fetchPage,extract,runJob}) {
  query=publicTopic(query);

  if(resourceURL(url)?.kind!=='manual')
    throw Error('Manual pages only');

  const job=await runJob(async()=>{

    const response=await fetchPage(url,{
      redirect:'error',
      signal:AbortSignal.timeout(10000),
      headers:{Accept:'text/html'}
    });

    if(!response.ok||!/^text\/html(?:;|$)/i.test(response.headers.get('content-type')||'')) {
      await response.body?.cancel();
      throw Object.assign(
        Error('Manual unavailable'),
        {status:response.status}
      );
    }

    const reader=response.body.getReader(),chunks=[];
    let size=0;

    try {
      while(true) {
        const {done,value}=await reader.read();

        if(done) break;

        size+=value.byteLength;

        if(size>750000)
          throw Error('Manual page too large');

        chunks.push(Buffer.from(value));
      }

    } finally {
      await reader.cancel().catch(()=>{});
      reader.releaseLock();
    }

    const excerpt=extract(
      Buffer.concat(chunks).toString('utf8'),
      query
    );

    return {excerpt:plain(excerpt,1800)};
  });

  return {
    status:job.status,
    query,
    url,
    excerpt:job.status==='completed'?job.result.excerpt:''
  };
}
