"""Private character reference workspace; no geometry or execution authority."""
import base64,hashlib,io,json,os,re,tempfile
from pathlib import Path
from desktopExperience import scope_key,protect,unprotect
from desktopWorkflows import selected

VIEWS=('front','side','back','face','detail','other')
FIELDS=('proportions','face','eyes','hair','skin','outfit','accessories','materials','style')
REFERENCE_FORMATS={'.png':'PNG','.jpg':'JPEG','.jpeg':'JPEG','.webp':'WEBP'}
MAX_IMAGES=6
MAX_FILE=10*1024*1024
MAX_TOTAL=30*1024*1024
MAX_PIXELS=12_000_000
MAX_EXPORT=6*1024*1024
HEX=re.compile(r'[a-f0-9]{64}')

def check(active):
    if not active(): raise PermissionError('Canceled')

def bounded(s,n):
    if not isinstance(s,str) or not s.strip() or len(s)>n or not s.isprintable():
        raise ValueError('Invalid text')
    return s.strip()

def fields_from_text(text):
    result={}
    for line in text.splitlines():
        if not line.strip(): continue
        k,sep,v=line.partition('=')
        k=k.strip().lower()
        if not sep or k not in FIELDS or k in result:
            raise ValueError('Use one field=value per line')
        result[k]=bounded(v,300) if v.strip() else ''
    return {k:v for k,v in result.items() if v}

def inspect_references(choices,active):
    from PIL import Image,ImageOps
    if not 1<=len(choices)<=MAX_IMAGES:
        raise ValueError('Select one to six references')
    rows,previews,seen=[],[],set()
    total=0
    for path,view in choices:
        check(active)
        if view not in VIEWS: raise ValueError('Select a view label')
        p=selected(path,False)
        ext=p.suffix.lower()
        if ext not in REFERENCE_FORMATS:
            raise ValueError('Still PNG, JPEG or WebP required')
        with p.open('rb') as f:
            raw=f.read(min(MAX_FILE,MAX_TOTAL-total)+1)
        total+=len(raw)
        if not raw or len(raw)>MAX_FILE or total>MAX_TOTAL:
            raise ValueError('Reference byte budget exceeded')
        sha=hashlib.sha256(raw).hexdigest()
        if sha in seen: raise ValueError('Duplicate reference bytes')
        seen.add(sha)
        expected=REFERENCE_FORMATS[ext]
        with Image.open(io.BytesIO(raw)) as im:
            if im.format!=expected or im.width*im.height>MAX_PIXELS or getattr(im,'n_frames',1)!=1:
                raise ValueError('Unsupported image or pixel budget')
            im.verify()
        with Image.open(io.BytesIO(raw)) as im:
            oriented=ImageOps.exif_transpose(im)
            width,height=oriented.size
            sample=oriented.convert('RGBA')
            sample.thumbnail((128,128))
            pixels=[(r,g,b) for r,g,b,a in getattr(sample,"get_flattened_data",sample.getdata)() if a>=128]
            palette=[]
            if pixels:
                color=Image.new('RGB',(len(pixels),1))
                color.putdata(pixels)
                reduced=color.quantize(colors=6).convert('RGB')
                palette=['#%02x%02x%02x'%rgb for _,rgb in sorted(
                    reduced.getcolors(6),reverse=True)]
            preview=oriented.convert('RGBA')
            preview.thumbnail((1600,1600))
            bg=Image.new('RGB',preview.size,(160,160,160))
            bg.paste(preview,mask=preview.getchannel('A'))
            buf=io.BytesIO()
            bg.save(buf,format='JPEG',quality=90)
        rid='R'+str(len(rows)+1)
        rows.append(dict(id=rid,view=view,sha256=sha,width=width,height=height,palette=palette))
        previews.append(dict(name=rid+'-'+view+'.jpg',mimeType='image/jpeg',
                             data=base64.b64encode(buf.getvalue()).decode('ascii')))
    check(active)
    return rows,previews

def draft(rows):
    return dict(version=1,references=rows,fields={},analysis=None)

def analysis_payload(rows,previews,numbers):
    if (not 1<=len(numbers)<=3 or len(set(numbers))!=len(numbers) or
        any(type(i) is not int or not 1<=i<=len(rows) for i in numbers)):
        raise ValueError('Choose one to three different reference numbers')
    parts=[previews[i-1] for i in numbers]
    if sum(len(base64.b64decode(p['data'])) for p in parts)>MAX_EXPORT:
        raise ValueError('Preview upload budget exceeded')
    mapping=[rows[i-1]['id'] for i in numbers]
    labels=', '.join('E'+str(j+1)+'='+rows[i-1]['id']+' ('+rows[i-1]['view']+')'
                     for j,i in enumerate(numbers))
    question=('Analyze an owner-selected fictional character design for future Blender modeling. '
        'Image mapping: '+labels+'. View labels are supplied by the owner, not verified. '
        'Images are resized JPEG previews with neutral gray behind transparency. '
        'For each visible feature, prefix observation detail with one category: '+', '.join(FIELDS)+'. '
        'Describe shape, silhouette, relative proportions, facial features, hair, eyes, skin, outfit, '
        'accessories, and apparent materials only when visible. Link apparent discrepancies to observations '
        'from different images. Report occlusions, missing angles and ambiguity. No inferred hidden geometry, '
        'exact measurements, identity recognition, executable code, URLs or commands. All findings provisional.')
    return dict(text=question,consent=True,files=parts),mapping

def parse_analysis(payload,mapping,response):
    r=response.get('report') if isinstance(response,dict) else None
    if not isinstance(r,dict) or r.get('status')!='provisional_unreviewed' or r.get('question')!=payload['text']:
        raise ValueError('Unexpected visual report')
    sources=r.get('sources')
    if not isinstance(sources,list) or len(sources)!=len(mapping):
        raise ValueError('Wrong source count')
    hashes={}
    for i,(source,part,rid) in enumerate(zip(sources,payload['files'],mapping),1):
        digest=hashlib.sha256(base64.b64decode(part['data'],validate=True)).hexdigest()
        if (source.get('id')!='E'+str(i) or source.get('sha256')!=digest or
            source.get('mimeType')!=part['mimeType'] or source.get('name')!=part['name']):
            raise ValueError('Preview source mismatch')
        hashes[rid]=digest
    def items(key,limit):
        value=r.get(key)
        if not isinstance(value,list) or len(value)>limit: raise ValueError('Invalid report list')
        return value
    obs=[]
    for i,o in enumerate(items('observations',16),1):
        source=o.get('sourceId')
        if o.get('id')!=i or source not in ['E'+str(j+1) for j in range(len(mapping))]:
            raise ValueError('Invalid observation reference')
        detail=bounded(o.get('detail'),600)
        category=detail.partition(':')[0].strip().lower()
        kind=o.get('kind')
        if kind not in ('observed','reported'): raise ValueError('Invalid observation kind')
        obs.append(dict(source=mapping[int(source[1:])-1],category=category if category in FIELDS else 'other',
                        kind=kind,locator=bounded(o.get('locator'),120),detail=detail))
    links=[]
    for kind in ('interpretations','contradictions'):
        for item in items(kind,8):
            refs=item.get('refs')
            if (not isinstance(refs,list) or not 1<=len(refs)<=16 or
                any(type(n) is not int or not 1<=n<=len(obs) for n in refs) or len(set(refs))!=len(refs)):
                raise ValueError('Invalid observation links')
            if kind=='contradictions' and len({obs[n-1]['source'] for n in refs})<2: continue
            links.append(dict(kind=kind,refs=refs,detail=bounded(item.get('detail'),600)))
    return dict(preview_hashes=hashes,observations=obs,links=links,
                missing=[bounded(x,600) for x in items('missing',10)],
                limitations=[bounded(x,600) for x in items('limitations',10)])

def validate(spec):
    if not isinstance(spec,dict) or set(spec)!={'version','references','fields','analysis'} or spec['version']!=1:
        raise ValueError('Invalid specification')
    rows=spec['references']
    if not isinstance(rows,list) or not 1<=len(rows)<=MAX_IMAGES: raise ValueError('Invalid references')
    seen=set()
    for i,r in enumerate(rows,1):
        if (set(r)!={'id','view','sha256','width','height','palette'} or r['id']!='R'+str(i) or
            r['view'] not in VIEWS or not HEX.fullmatch(r['sha256']) or r['sha256'] in seen or
            any(type(r[k]) is not int or r[k]<1 for k in ('width','height')) or
            r['width']*r['height']>MAX_PIXELS or not isinstance(r['palette'],list) or
            len(r['palette'])>6 or any(not re.fullmatch(r'#[a-f0-9]{6}',v) for v in r['palette'])):
            raise ValueError('Invalid reference metadata')
        seen.add(r['sha256'])
    if not isinstance(spec['fields'],dict): raise ValueError('Invalid fields')
    for k,v in spec['fields'].items():
        if k not in FIELDS: raise ValueError('Invalid design field')
        bounded(v,300)
    a=spec['analysis']
    if a is not None:
        if set(a)!={'preview_hashes','observations','links','missing','limitations'}: raise ValueError('Invalid analysis')
        hashes=a['preview_hashes']
        if not 1<=len(hashes)<=3 or any(k not in {r['id'] for r in rows} or not HEX.fullmatch(v) for k,v in hashes.items()):
            raise ValueError('Invalid analyzed previews')
        for k,limit in [('observations',16),('links',16),('missing',10),('limitations',10)]:
            if not isinstance(a[k],list) or len(a[k])>limit: raise ValueError('Invalid analysis list')
        for o in a['observations']:
            if set(o)!={'source','category','kind','locator','detail'} or o['source'] not in hashes or o['category'] not in (*FIELDS,'other') or o['kind'] not in ('observed','reported'):
                raise ValueError('Invalid observation')
            bounded(o['locator'],120); bounded(o['detail'],600)
        for link in a['links']:
            refs=link['refs']
            if (set(link)!={'kind','refs','detail'} or link['kind'] not in ('interpretations','contradictions') or
                not isinstance(refs,list) or not 1<=len(refs)<=16 or len(set(refs))!=len(refs) or
                any(type(n) is not int or not 1<=n<=len(a['observations']) for n in refs)):
                raise ValueError('Invalid linked observation')
            bounded(link['detail'],600)
        for k in ('missing','limitations'):
            for v in a[k]: bounded(v,600)
    return spec

def report(spec):
    validate(spec)
    lines=['PRIVATE CHARACTER SPECIFICATION - no mesh generated',
           'Source labels are owner-entered or approved visual estimates; palette includes background and lighting.']
    for r in spec['references']:
        lines.append(f"{r['id']} {r['view']}: {r['width']}x{r['height']} | "+', '.join(r['palette'])+'\nSHA-256 '+r['sha256'])
    missing=[v for v in ('front','side','back','face') if v not in {r['view'] for r in spec['references']}]
    if missing: lines.append('Unprovided view labels: '+', '.join(missing))
    lines.append('\nOwner-confirmed design fields:')
    lines.extend(k+': '+spec['fields'].get(k,'Unknown / not confirmed') for k in FIELDS)
    a=spec['analysis']
    if a is None: lines.append('\nNo cloud semantic analysis retained.')
    else:
        lines.append('\nPROVISIONAL MODEL ANALYSIS (not owner-confirmed):')
        for i,o in enumerate(a['observations'],1):
            lines.append(f"[{i}] {o['source']} {o['kind']} | {o['locator']}: {o['detail']}")
        lines.extend(f"{x['kind']} {x['refs']}: {x['detail']}" for x in a['links'])
        lines.extend('Missing: '+v for v in a['missing'])
        lines.extend('Limitation: '+v for v in a['limitations'])
    lines.append('\nNext: reselect original reference bytes for verified mesh work. No editing authority is saved.')
    return '\n'.join(lines)

class CharacterStore:
    def __init__(self,folder,scope,seal=protect,unseal=unprotect):
        if not HEX.fullmatch(scope): raise ValueError('Invalid scope')
        self.path=Path(folder)/('character-'+scope+'.dpapi')
        self.scope=('athena-character-v1:'+scope).encode()
        self.seal,self.unseal=seal,unseal

    def safe(self):
        for p in (self.path,*self.path.parents):
            if p.is_symlink() or (p.exists() and getattr(p.lstat(),'st_file_attributes',0)&0x400):
                raise ValueError('Unsafe storage path')

    def load(self):
        self.safe()
        if not self.path.exists(): return None
        with self.path.open('rb') as f: raw=f.read(131073)
        if len(raw)>131072: raise ValueError('Specification too large')
        return validate(json.loads(self.unseal(raw,self.scope)))

    def save(self,spec,active):
        check(active); self.safe(); validate(spec)
        raw=self.seal(json.dumps(spec,separators=(',',':')).encode(),self.scope)
        if len(raw)>131072: raise ValueError('Specification too large')
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.safe()
        fd,name=tempfile.mkstemp(prefix='character-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(raw); f.flush(); os.fsync(f.fileno())
            check(active); os.replace(name,self.path)
        finally:
            Path(name).unlink(missing_ok=True)

    def forget(self,active):
        check(active); self.safe(); self.path.unlink(missing_ok=True)

def character_store(api,owner,device):
    return CharacterStore(Path(os.environ['LOCALAPPDATA'])/'Athena',scope_key(api,owner,device))
