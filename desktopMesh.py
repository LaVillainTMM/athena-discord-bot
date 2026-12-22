"""Bounded Blender character blockout; source images are never modified."""
import base64,hashlib,json,math,re,subprocess,tempfile,time
from pathlib import Path
from desktopCharacter import validate,inspect_references,VIEWS
from desktopEditing import current,fingerprint,linear_color,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected
from desktopFidelityFields import FIELDS as FIDELITY
from desktopStudioFields import FIELDS as STUDIO
from desktopAtelier import FIELDS as ATELIER

MEASURES={
    'height':(1.4,2.2,1.7),'heads':(5.5,9,7),
    'shoulders':(.19,.29,.24),'hips':(.15,.26,.20),
    'legs':(.44,.55,.49),'depth':(.09,.16,.12)
}
# Optional absolute construction multipliers. Legacy plans remain valid and unchanged.
FEATURES={
    'jaw_width':(.85,1.15,1.),'cheek_width':(.85,1.15,1.),
    'eye_width':(.85,1.15,1.),'eye_height':(.85,1.15,1.),
    'eye_spacing':(.90,1.10,1.),'nose_width':(.85,1.15,1.),
    'nose_depth':(.85,1.15,1.),'mouth_width':(.85,1.15,1.),
    'brow_width':(.85,1.15,1.),'waist_width':(.85,1.15,1.),
    'arm_width':(.85,1.15,1.),'leg_width':(.85,1.15,1.),
    'hair_volume':(.90,1.10,1.),'hair_length':(.90,1.10,1.)
}
COLORS={'skin':'#C89477','hair':'#30232A','eyes':'#6B93AD',
        'top':'#385269','bottom':'#293746','shoes':'#262832'}
STYLES=('short','long','none')
HEX=re.compile(r'[a-f0-9]{64}')
FIXED={'white':'#F6F2EE','dark':'#17151B','mouth':'#80544F'}

def checked_plan(plan):
    legacy=set(MEASURES)|set(COLORS)|{'hair_style'}
    if not isinstance(plan,dict) or set(plan) not in (legacy,legacy|set(FEATURES),legacy|set(FEATURES)|set(FIDELITY),
            legacy|set(FEATURES)|set(FIDELITY)|set(STUDIO),
            legacy|set(FEATURES)|set(FIDELITY)|set(STUDIO)|set(ATELIER)):
        raise ValueError('Invalid mesh plan fields')
    p=dict(plan)
    measures=MEASURES if set(p)==legacy else MEASURES|FEATURES
    if set(FIDELITY)<=set(p): measures=measures|FIDELITY
    if set(STUDIO)<=set(p): measures=measures|STUDIO
    if set(ATELIER)<=set(p): measures=measures|ATELIER
    for k,(lo,hi,_) in measures.items():
        v=p[k]
        if type(v) not in (int,float) or not math.isfinite(v) or not lo<=v<=hi:
            raise ValueError('Invalid '+k)
        p[k]=float(v)
    for k in COLORS:
        if not isinstance(p[k],str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',p[k]):
            raise ValueError('Invalid '+k+' color')
        p[k]=p[k].upper()
    if p['hair_style'] not in STYLES: raise ValueError('Invalid hair style')
    if p['legs']+(.16 if set(STUDIO)<=set(p) else .15)>=1-1/p['heads']-.045:
        raise ValueError('Insufficient torso length')
    return p

def suggested_plan(spec):
    validate(spec)
    p={k:v[2] for k,v in MEASURES.items()}
    p.update(COLORS,hair_style='short')
    f=spec['fields']
    for key,value in [('skin','skin'),('hair','hair'),('eyes','eyes'),
                      ('top','outfit')]:
        v=f.get(value,'')
        m=re.match(r'^(#[0-9a-fA-F]{6})(?:;|$)',v)
        if m: p[key]=m.group(1)
    for item in f.get('hair','').lower().split(';'):
        if item.strip() in STYLES: p['hair_style']=item.strip()
    bottom=re.search(r'(?:^|; )bottom=(#[0-9a-fA-F]{6})(?:;|$)',f.get('outfit',''))
    if bottom: p['bottom']=bottom.group(1)
    candidates={}
    for item in f.get('proportions','').split(';'):
        k,sep,v=item.strip().partition('=')
        if sep and k in MEASURES and re.fullmatch(r'\d+(?:\.\d+)?',v):
            number=float(v)
            if MEASURES[k][0]<=number<=MEASURES[k][1]:
                candidates[k]=number
    try: return checked_plan(dict(p,**candidates))
    except ValueError: return checked_plan(p)

def plan_text(p):
    return '\n'.join(k+'='+str(v) for k,v in checked_plan(p).items())

def parse_plan(text):
    p={}
    for line in text.splitlines():
        if not line.strip(): continue
        k,sep,v=line.strip().partition('=')
        if not sep or k in p: raise ValueError('Use one field=value per line')
        p[k]=float(v) if k in MEASURES or k in FEATURES or k in FIDELITY or k in STUDIO or k in ATELIER else v.strip()
    return checked_plan(p)

def bind_references(spec,paths,active):
    validate(spec)
    rows,previews=inspect_references([(p,'other') for p in paths],active)
    by_hash={r['sha256']:(r,b) for r,b in zip(rows,previews)}
    if set(by_hash)!={r['sha256'] for r in spec['references']}:
        raise ValueError('Select exactly the saved original reference images')
    refs,images=[],{}
    for saved in spec['references']:
        row,part=by_hash[saved['sha256']]
        if (row['width'],row['height'])!=(saved['width'],saved['height']):
            raise ValueError('Reference dimensions changed')
        raw=base64.b64decode(part['data'],validate=True)
        rid=saved['id']
        refs.append(dict(id=rid,view=saved['view'],sha256=saved['sha256'],
                         preview_hash=hashlib.sha256(raw).hexdigest(),
                         width=row['width'],height=row['height']))
        images[rid]=raw
    current(active)
    return refs,images

def checked_request(req):
    if not isinstance(req,dict) or set(req)!={'plan','references','spec_hash'} or not HEX.fullmatch(req['spec_hash']):
        raise ValueError('Invalid build request')
    p=checked_plan(req['plan']); refs=req['references']
    if not isinstance(refs,list) or not 1<=len(refs)<=6:
        raise ValueError('Invalid reference count')
    seen=set()
    for i,r in enumerate(refs,1):
        if (set(r)!={'id','view','sha256','preview_hash','width','height'} or
            r['id']!='R'+str(i) or r['view'] not in VIEWS or
            not HEX.fullmatch(r['sha256']) or r['sha256'] in seen or
            not HEX.fullmatch(r['preview_hash']) or
            any(type(r[k]) is not int or r[k]<1 for k in ('width','height')) or
            r['width']*r['height']>12_000_000):
            raise ValueError('Invalid reference record')
        seen.add(r['sha256'])
    return dict(plan=p,references=refs,spec_hash=req['spec_hash'])

def part_roles(plan):
    roles={'Torso':'top','Pelvis':'bottom','Neck':'skin','Head':'skin',
           'Nose':'skin','Mouth':'mouth'}
    for side in ('L','R'):
        for part,role in [('UpperArm','top'),('Forearm','skin'),('Hand','skin'),
                          ('Thigh','bottom'),('Shin','bottom'),('Foot','shoes'),
                          ('Eye','white'),('Iris','eyes'),('Pupil','dark'),
                          ('Brow','hair'),('Ear','skin')]:
            roles[part+'.'+side]=role
    if plan['hair_style']!='none': roles['HairCap']='hair'
    if plan['hair_style']=='long': roles['HairBack']='hair'
    return roles

def run_blank(exe,script,request,output,report,active):
    current(active)
    p=subprocess.Popen([str(exe),'--background','--factory-startup','--disable-autoexec',
        '--python-exit-code','1','--python',str(script),'--','build',str(request),
        str(output),str(report)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,shell=False)
    deadline=time.monotonic()+120
    try:
        while p.poll() is None:
            current(active)
            if time.monotonic()>=deadline: raise TimeoutError('Blender build timed out')
            time.sleep(.15)
        current(active)
        if p.returncode!=0: raise RuntimeError('Blender character build failed')
    finally:
        if p.poll() is None:
            p.terminate()
            try: p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                p.kill(); p.wait(timeout=5)

def verify_report(path,req):
    with Path(path).open('rb') as f: raw=f.read(65537)
    if len(raw)>65536: raise ValueError('Report too large')
    r=json.loads(raw)
    if set(r)!={'spec_hash','parts','colors','references','bounds'} or r['spec_hash']!=req['spec_hash']:
        raise ValueError('Wrong build report')
    roles=part_roles(req['plan'])
    if set(r['parts'])!=set(roles): raise ValueError('Wrong mesh parts')
    for k,part in r['parts'].items():
        if (set(part)!={'role','vertices','faces','digest'} or part['role']!=roles[k] or
            any(type(part[n]) is not int or not 8<=part[n]<=10000 for n in ('vertices','faces')) or
            not HEX.fullmatch(part['digest'])):
            raise ValueError('Invalid mesh structure')
    expected={k:linear_color(v) for k,v in dict(req['plan']|FIXED).items() if k in COLORS or k in FIXED}
    if set(r['colors'])!=set(expected): raise ValueError('Wrong material set')
    for k,v in expected.items():
        a=r['colors'][k]
        if not isinstance(a,list) or len(a)!=4 or any(type(x) not in (int,float) or not math.isfinite(x) or abs(x-y)>1e-5 for x,y in zip(a,v)):
            raise ValueError('Material verification failed')
    if r['references']!={x['id']:x['preview_hash'] for x in req['references']}:
        raise ValueError('Packed reference verification failed')
    b=r['bounds']; h=req['plan']['height']
    if (not isinstance(b,list) or len(b)!=2 or any(not isinstance(v,list) or len(v)!=3 or
        any(type(x) not in (int,float) or not math.isfinite(x) for x in v) for v in b) or
        any(b[0][i]>=b[1][i] for i in range(3)) or abs(b[0][2])>.03*h or
        not .98*h<=b[1][2]<=1.08*h or b[1][0]-b[0][0]>1.2*h):
        raise ValueError('Unexpected character dimensions')
    return r

def build_character(exe,destination,spec,plan,refs,images,active,
                    builder=run_blank,verifier=run_stage):
    exe=blender_path(exe); dest=selected(destination,True)
    validate(spec)
    req=checked_request(dict(plan=plan,references=refs,
        spec_hash=hashlib.sha256(json.dumps(spec,sort_keys=True).encode()).hexdigest()))
    original={r['id']:(r['view'],r['sha256'],r['width'],r['height']) for r in spec['references']}
    if original!={r['id']:(r['view'],r['sha256'],r['width'],r['height']) for r in refs}:
        raise ValueError('Reference specification changed')
    if set(images)!={r['id'] for r in refs}: raise ValueError('Wrong preview set')
    for r in refs:
        raw=images[r['id']]
        if not isinstance(raw,bytes) or len(raw)>6*1024*1024 or not raw.startswith(b'\xff\xd8\xff') or hashlib.sha256(raw).hexdigest()!=r['preview_hash']:
            raise ValueError('Preview changed')
    current(active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-character-',dir=dest))
    request=folder/'request.json'; output=folder/'Athena_Blockout.blend'
    first=folder/'build.json'; second=folder/'verify.json'
    script=Path(__file__).resolve().parent/'scripts'/'buildCharacter.py'
    copies=[folder/(r['id']+'.jpg') for r in refs]
    success=False
    try:
        request.write_text(json.dumps(req),encoding='utf-8')
        for r,path in zip(refs,copies):
            path.write_bytes(images[r['id']])
        builder(exe,script,request,output,first,active)
        a=verify_report(first,req); stamp=fingerprint(output,active)
        verifier(exe,output,script,'verify',request,output,second,active)
        b=verify_report(second,req)
        if a!=b or fingerprint(output,active)!=stamp:
            raise ValueError('Reopened character differs')
        current(active); success=True
        return dict(path=str(output),sha256=stamp[-1],parts=len(b['parts']),
                    vertices=sum(x['vertices'] for x in b['parts'].values()),
                    references=len(refs),bounds=b['bounds'])
    finally:
        for path in (request,first,second,*copies): path.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
