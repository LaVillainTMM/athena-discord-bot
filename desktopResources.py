import re

PATTERNS={
    'manual':r'https://docs\.blender\.org/manual/en/(?:latest|[0-9]+\.[0-9]+)/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.html',
    'asset':r'https://(?:polyhaven\.com/a/[a-z0-9_-]+|ambientcg\.com/view\?id=[A-Za-z0-9_-]+)'
}


def resource_query(text):
    m=re.fullmatch(
        r'(?:(?:hey\s+)?athena[ ,]+)?research resources\s*:\s*(.+)',
        text.strip(),
        re.I
    )
    return m.group(1).strip() if m else None


def public_topic(text):
    if not isinstance(text,str):
        raise ValueError('Invalid public topic')

    s=re.sub(r' +',' ',text.strip())

    if (
        not 3<=len(s)<=160
        or not s[0].isalnum()
        or any(not(c.isalnum() or c in " ,.'()-") for c in s)
    ):
        raise ValueError(
            'Use a short public topic without URLs or paths'
        )

    return s


def allowed_url(url,kind):
    return (
        isinstance(url,str)
        and len(url)<=500
        and kind in PATTERNS
        and bool(re.fullmatch(PATTERNS[kind],url))
    )


def suggested_topic(plan):

    data=' '.join(
        x.get('proposal','')
        for x in plan.get('steps',[])
        if isinstance(x,dict)
    ).lower()

    for words,topic in [
        (('coat','cloth','fabric','clothing'),'cloth modeling fabric materials'),
        (('eye','iris'),'eye iris shader texture'),
        (('hair',),'hair modeling material'),
        (('accessor',),'accessory mesh modeling'),
        (('material','color','roughness'),'Principled BSDF material base color roughness')
    ]:
        if any(w in data for w in words):
            return topic

    return 'character modeling materials'


def bounded_text(value,limit):

    if (
        not isinstance(value,str)
        or len(value)>limit
        or any(not c.isprintable() for c in value)
    ):
        raise ValueError('Invalid result text')

    return value


def validate_results(result,query):

    if not isinstance(result,dict) or result.get('query')!=query:
        raise ValueError('Wrong research response')

    status=bounded_text(result.get('status'),40)
    leads=result.get('leads')

    if (
        not isinstance(leads,list)
        or len(leads)>6
        or (status!='completed' and leads)
    ):
        raise ValueError('Invalid leads')

    clean=[]

    for row in leads:

        if (
            not isinstance(row,dict)
            or not allowed_url(row.get('url'),row.get('kind'))
        ):
            raise ValueError('Disallowed resource')

        clean.append({
            'kind':row['kind'],
            'url':row['url'],
            'title':bounded_text(row.get('title'),160),
            'snippet':bounded_text(row.get('snippet'),420)
        })

    return {'status':status,'leads':clean}


def resource_call(api,request,device,owner,query,active,url=None):

    query=public_topic(query)

    if not active():
        raise PermissionError('Task canceled')

    body={
        'action':'search' if url is None else 'read',
        'query':query,
        'consent':True,
        'ownerToken':owner
    }

    if url is not None:

        if not allowed_url(url,'manual'):
            raise ValueError('Manual pages only')

        body['url']=url

    result=request(
        api+'/api/client/resources',
        body,
        device
    )

    if not active():
        raise PermissionError('Task canceled')

    if url is None:
        return validate_results(result,query)

    if (
        not isinstance(result,dict)
        or result.get('query')!=query
        or result.get('url')!=url
    ):
        raise ValueError('Wrong manual response')

    status=bounded_text(result.get('status'),40)
    excerpt=bounded_text(result.get('excerpt'),1800)

    if status!='completed' and excerpt:
        raise ValueError('Unexpected excerpt')

    return {'status':status,'excerpt':excerpt}


def format_resources(result):

    lines=[
        'PRIVATE RESOURCE LEADS - NOT VERIFIED OR DOWNLOADED',
        'Search status: '+result['status']
    ]

    for i,row in enumerate(result['leads'],1):

        lines += [
            f"{i}. {row['kind']} | {row['title']}",
            row['url'],
            row['snippet'] or 'No search excerpt.',
            'Check version, relevance, format, license, dependencies and cost before use.'
        ]

    if not result['leads']:
        lines.append(
            'No eligible leads returned. This does not mean no suitable resource exists.'
        )

    lines.append(
        'Prefer existing Blender tools if suitable; no installation or download authorized.'
    )

    return '\n\n'.join(lines)
