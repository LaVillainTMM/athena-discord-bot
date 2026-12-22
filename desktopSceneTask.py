"""Bounded owner-approved Blender scene tasks. Plans are data, never code."""
import hashlib,json,math,os,re,shlex,tempfile
from pathlib import Path
import desktopProduction as files
from desktopEditing import current,fingerprint,run_stage,linear_color
from desktopMesh import run_blank
from desktopRigging import blender_path
from desktopWorkflows import selected

CHECKPOINT='SceneTask.json'
MAX_STEPS=8
MAX_SCENE=64*1024*1024
NAME=re.compile(r'[A-Za-z][A-Za-z0-9 _.-]{0,47}')
HEX=re.compile(r'[0-9a-f]{64}')
PRIMITIVES={'CUBE','UV_SPHERE','CYLINDER'}
OPS={'ADD','DUPLICATE','MOVE','ROTATE','SCALE','COLOR'}

def name(v):
    if not isinstance(v,str) or not NAME.fullmatch(v) or v!=v.strip():
        raise ValueError('Use a short unambiguous object name')
    return v

def number(v,lo,hi):
    if type(v) not in (int,float) or not math.isfinite(v) or not lo<=v<=hi:
        raise ValueError('Numeric value outside scene-task limits')
    return round(float(v),5)

def step(raw):
    if not isinstance(raw,dict) or raw.get('op') not in OPS: raise ValueError('Unsupported scene operation')
    op=raw['op']; target=name(raw.get('name'))
    fields={'ADD':{'primitive'},'DUPLICATE':{'source'},'MOVE':{'value'},'ROTATE':{'value'},
            'SCALE':{'value'},'COLOR':{'color','roughness'}}[op]
    if set(raw)!={'op','name'}|fields: raise ValueError('Wrong operation fields')
    out={'op':op,'name':target}
    if op=='ADD':
        if raw['primitive'] not in PRIMITIVES: raise ValueError('Unsupported primitive')
        out['primitive']=raw['primitive']
    elif op=='DUPLICATE':
        out['source']=name(raw['source'])
        if out['source']==target: raise ValueError('Duplicate needs a new name')
    elif op=='COLOR':
        if not isinstance(raw['color'],str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',raw['color']):
            raise ValueError('Use #RRGGBB')
        out.update(color=raw['color'].upper(),roughness=number(raw['roughness'],0,1))
    else:
        lo,hi={'MOVE':(-20,20),'ROTATE':(-180,180),'SCALE':(.1,5)}[op]
        if not isinstance(raw['value'],list) or len(raw['value'])!=3: raise ValueError('Three axis values required')
        out['value']=[number(v,lo,hi) for v in raw['value']]
    return out

def plan(raw):
    if not isinstance(raw,list) or not 1<=len(raw)<=MAX_STEPS: raise ValueError('Use one to eight operations')
    return [step(s) for s in raw]

def parse(text):
    """Strict, human-readable action language; no arbitrary Python, shell or paths."""
    if not isinstance(text,str) or not 0<len(text)<=3000: raise ValueError('Invalid task plan')
    if text.strip().startswith('['):
        return plan(json.loads(text))
    rows=[]
    for line in text.splitlines():
        if not line.strip(): continue
        t=shlex.split(line,posix=True)
        op=t[0].upper(); n=t[1] if len(t)>1 else None
        if op=='ADD' and len(t)==3: row=dict(op=op,name=n,primitive=t[2].upper())
        elif op=='DUPLICATE' and len(t)==3: row=dict(op=op,name=n,source=t[2])
        elif op in ('MOVE','ROTATE','SCALE') and len(t)==5: row=dict(op=op,name=n,value=[float(v) for v in t[2:]])
        elif op=='COLOR' and len(t)==4: row=dict(op=op,name=n,color=t[2],roughness=float(t[3]))
        else: raise ValueError('Unsupported line; use the six explicit action types')
        rows.append(row)
    return plan(rows)

def display(steps):
    return '\n'.join(str(i+1)+'. '+json.dumps(s,ensure_ascii=True,separators=(',',':')) for i,s in enumerate(plan(steps)))

def inventory(m):
    if not isinstance(m,dict) or set(m)!={'objects','scene'} or not isinstance(m['objects'],dict) or len(m['objects'])>60 or not HEX.fullmatch(m['scene']):
        raise ValueError('Invalid scene inventory')
    for n,r in m['objects'].items():
        # Non-mesh objects may have names outside this task grammar; never target them.
        if not isinstance(n,str) or not n.isprintable() or len(n)>128 or not isinstance(r,dict):
            raise ValueError('Invalid scene object')
        if set(r)!={'type','geometry','location','rotation','scale','material','vertices','faces'} or r['type'] not in ('MESH','CAMERA','LIGHT','EMPTY'):
            raise ValueError('Unsupported object type')
        if not HEX.fullmatch(r['geometry']): raise ValueError('Invalid geometry digest')
        for k in ('location','rotation','scale'):
            if not isinstance(r[k],list) or len(r[k])!=3 or any(type(v) not in (int,float) or not math.isfinite(v) or abs(v)>10000 for v in r[k]):
                raise ValueError('Invalid transform')
        for k in ('vertices','faces'):
            if type(r[k]) is not int or not 0<=r[k]<=100000: raise ValueError('Object size limit')
        mat=r['material']
        if mat is not None and (not isinstance(mat,list) or len(mat)!=5 or any(type(v) not in (int,float) or not math.isfinite(v) or not 0<=v<=1.000001 for v in mat)):
            raise ValueError('Invalid flat material')
    return m

def validate_targets(steps,inv):
    available={n:r['type'] for n,r in inventory(inv)['objects'].items()}
    folded={n.casefold() for n in available}
    for s in plan(steps):
        n=s['name'];op=s['op']
        if op in ('ADD','DUPLICATE'):
            if n.casefold() in folded or (op=='DUPLICATE' and available.get(s['source'])!='MESH'):
                raise ValueError('New name exists or duplicate source is not an editable mesh')
            available[n]='MESH';folded.add(n.casefold())
        elif available.get(n)!='MESH': raise ValueError('Select an exact editable mesh name: '+n)
        if len(available)>60: raise ValueError('Scene object limit')
    return steps

def close(a,b,tol=2e-4):
    return len(a)==len(b) and all(abs(x-y)<=tol for x,y in zip(a,b))

def verify_delta(before,after,s):
    a=inventory(before);b=inventory(after);s=step(s);op=s['op'];n=s['name']
    validate_targets([s],a)
    old=a['objects'];new=b['objects'];added=op in ('ADD','DUPLICATE')
    if a['scene']!=b['scene'] or set(new)!=set(old)|({n} if added else set()):
        raise ValueError('Scene identity or object set changed')
    if any(new[k]!=old[k] for k in old if k!=n): raise ValueError('Unapproved object changed')
    q=new[n]
    if q['type']!='MESH': raise ValueError('Expected mesh')
    if op=='DUPLICATE':
        if q!=old[s['source']]: raise ValueError('Duplicate differs from source')
    elif op=='ADD':
        if (not close(q['location'],[0,0,0]) or not close(q['rotation'],[0,0,0])
            or not close(q['scale'],[1,1,1]) or q['material'] is not None
            or (q['vertices'],q['faces'])!={'CUBE':(8,6),'UV_SPHERE':(482,512),'CYLINDER':(64,34)}[s['primitive']]):
            raise ValueError('Unexpected primitive geometry')
    else:
        field={'MOVE':'location','ROTATE':'rotation','SCALE':'scale','COLOR':'material'}[op]
        if any(q[k]!=old[n][k] for k in q if k!=field): raise ValueError('Unapproved property changed')
        want=linear_color(s['color'])+[s['roughness']] if op=='COLOR' else s['value']
        if not isinstance(q[field],list) or not close(q[field],want): raise ValueError('Approved value not achieved')
    return b

def read_report(path):
    p=selected(path,False)
    if p.stat().st_size>128*1024: raise ValueError('Oversized scene report')
    return inventory(json.loads(p.read_text(encoding='utf-8')))

def adapter(): return Path(__file__).resolve().parent/'scripts'/'sceneTask.py'

def inspect(exe,source,active,runner=run_stage):
    exe=blender_path(exe);src=selected(source,False)
    if src.suffix.lower()!='.blend' or src.stat().st_size>MAX_SCENE: raise ValueError('Select a local .blend up to 64 MB')
    stamp=fingerprint(src,active)
    with tempfile.TemporaryDirectory(prefix='Athena-scene-inspect-') as tmp:
        p=Path(tmp); req=p/'request.json';out=p/'report.json';req.write_text('{}',encoding='utf-8')
        runner(exe,src,adapter(),'inspect',req,p/'unused.blend',out,active)
        result=read_report(out)
    if fingerprint(src,active)!=stamp: raise ValueError('Scene changed during inspection')
    return stamp,result

def save(root,state):
    data=json.dumps(state,sort_keys=True,indent=2).encode()
    if len(data)>128*1024: raise ValueError('Checkpoint too large')
    with tempfile.NamedTemporaryFile(dir=root,prefix='.state-',delete=False) as f:
        tmp=Path(f.name);f.write(data);f.flush();os.fsync(f.fileno())
    try: os.replace(tmp,root/CHECKPOINT)
    finally: tmp.unlink(missing_ok=True)

def art(root,p,active):
    if Path(p).stat().st_size>MAX_SCENE: raise ValueError('Scene output size limit')
    return files.artifact(root,p,active)

def load(root,scope,active):
    root=selected(root,True).resolve(strict=True);p=selected(root/CHECKPOINT,False)
    if p.stat().st_size>128*1024: raise ValueError('Oversized checkpoint')
    state=json.loads(p.read_text(encoding='utf-8'))
    if (not isinstance(state,dict) or set(state)!={'version','scope','input','plan','done','preview'}
        or state['version']!=1 or not isinstance(scope,str) or not HEX.fullmatch(scope)
        or state['scope']!=scope or plan(state['plan'])!=state['plan']
        or not isinstance(state['done'],list) or len(state['done'])>len(state['plan'])
        or type(state['preview']) is not bool):
        raise PermissionError('Invalid or different-owner scene checkpoint')
    records=[state['input']]+state['done']
    for i,r in enumerate(records):
        path=files.record_path(root,r,active)
        if path.name!=('Input.blend' if i==0 else 'Step-%02d.blend'%i) or path.parent!=root or path.stat().st_size>MAX_SCENE:
            raise ValueError('Unexpected checkpoint artifact')
    return state

def create(parent,exe,source,stamp,approved_plan,scope,preview,active,authorize,runner=run_stage,builder=run_blank):
    current(active);authorize()
    if not isinstance(scope,str) or not HEX.fullmatch(scope) or type(preview) is not bool: raise PermissionError('Missing device scope')
    steps=plan(approved_plan);parent=selected(parent,True).resolve(strict=True)
    root=Path(tempfile.mkdtemp(prefix='Athena-scene-task-',dir=parent))
    dst=root/'Input.blend'
    try:
        if source:
            src=selected(source,False)
            if src.suffix.lower()!='.blend' or src.stat().st_size>MAX_SCENE or fingerprint(src,active)!=stamp:
                raise ValueError('Approved source changed')
            with src.open('rb') as r,dst.open('xb') as w:
                while True:
                    current(active);chunk=r.read(1024*1024)
                    if not chunk: break
                    w.write(chunk)
                    if w.tell()>MAX_SCENE: raise ValueError('Scene exceeds 64 MB')
            if fingerprint(src,active)!=stamp or files.digest_file(dst,active)!=stamp[-1]: raise ValueError('Source changed during copy')
        else:
            with tempfile.TemporaryDirectory(prefix='Athena-empty-scene-') as t:
                p=Path(t);req=p/'request.json';req.write_text('{}');report=p/'report.json'
                builder(blender_path(exe),adapter(),req,dst,report,active)
                read_report(report)
        _,inv=inspect(exe,dst,active,runner)
        validate_targets(steps,inv)
        authorize();current(active)
        save(root,dict(version=1,scope=scope,input=art(root,dst,active),plan=steps,done=[],preview=preview))
        return root
    except BaseException:
        dst.unlink(missing_ok=True)
        try: root.rmdir()
        except OSError: pass
        raise

def render_preview(exe,source,root,active,runner):
    folder=Path(tempfile.mkdtemp(prefix='Athena-scene-preview-',dir=root))
    req=folder/'request.json';report=folder/'render.json';out=folder/'Preview.png'
    stamp=fingerprint(source,active)
    req.write_text('{}',encoding='utf-8')
    try:
        runner(exe,source,adapter(),'render',req,out,report,active)
        from PIL import Image
        if out.stat().st_size>4*1024*1024: raise ValueError('Preview too large')
        with Image.open(out) as im:
            if im.format!='PNG' or im.size!=(640,480): raise ValueError('Invalid preview')
            im.verify()
        if fingerprint(source,active)!=stamp: raise ValueError('Scene changed during preview')
        return str(out)
    finally:
        req.unlink(missing_ok=True);report.unlink(missing_ok=True)

def run(root,exe,scope,expected,active,authorize,notify=lambda _:None,runner=run_stage):
    root=selected(root,True).resolve(strict=True);exe=blender_path(exe)
    authorize();current(active);state=load(root,scope,active)
    if state!=expected: raise ValueError('Checkpoint changed since approval')
    steps=state['plan']
    for i in range(len(state['done']),len(steps)):
        authorize();current(active);s=steps[i]
        saved=state['done'][-1] if state['done'] else state['input']
        source=files.record_path(root,saved,active)
        stamp,before=inspect(exe,source,active,runner)
        validate_targets(steps[i:],before)
        notify('Step '+str(i+1)+': '+s['op']+' '+s['name'])
        out=root/('Step-%02d.blend'%(i+1))
        if out.exists(): raise FileExistsError('Uncommitted output exists; preserve it and choose another workspace')
        with tempfile.TemporaryDirectory(prefix='Athena-scene-step-') as t:
            p=Path(t);req=p/'request.json';report=p/'report.json';req.write_text(json.dumps(s),encoding='utf-8')
            try:
                runner(exe,source,adapter(),'edit',req,out,report,active)
                expected_after=verify_delta(before,read_report(report),s)
                _,after=inspect(exe,out,active,runner)
                if after!=expected_after or fingerprint(source,active)!=stamp:
                    raise ValueError('Reopened scene differs or prior step changed')
                authorize();current(active)
                state['done'].append(art(root,out,active))
                save(root,state)
            except BaseException:
                # Only the uncommitted file produced by this fixed adapter is removed.
                out.unlink(missing_ok=True)
                raise
    result=files.record_path(root,state['done'][-1],active)
    preview=None
    if state['preview']:
        authorize();current(active);notify('Rendering disposable local scene preview')
        preview=render_preview(exe,result,root,active,runner)
        authorize();current(active)
    return dict(status='complete',completed=len(state['done']),project=str(result),
                checkpoint=str(root/CHECKPOINT),preview=preview)
