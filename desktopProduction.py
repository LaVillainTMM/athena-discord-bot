"""Resumable local production of the existing reference-bound character pipeline.
A checkpoint is evidence, not authorization. Callers must reauthorize each run.
"""
import hashlib,json,os,re,tempfile
from pathlib import Path
from desktopCharacter import validate
from desktopCharacterRig import spec_hash,prepare_rig,rig_copy
from desktopCharacterMotion import CLIPS,prepare_motion,motion_copy
from desktopCharacterRefine import prepare_refinement
from desktopMesh import checked_plan,bind_references,build_character
from desktopDetail import checked_plan as check_detail,detail_copy
from desktopAppearance import view_map,capture
from desktopAvatar import prepare_avatar,export_avatar,package_info,FACE_BLEND
from desktopMotionReview import diagnostics
from desktopEditing import current,fingerprint,MAX_PROJECT
from desktopWorkflows import selected
from desktopRigging import blender_path

CHECKPOINT='Production.json'
HEX=re.compile(r'[a-f0-9]{64}')
MODES=('new','blockout','rig')
LIMIT=128*1024

def digest_file(path,active,limit=MAX_PROJECT):
    p=selected(path,False)
    before=p.stat()
    if not 0<before.st_size<=limit: raise ValueError('Artifact size limit')
    h=hashlib.sha256()
    with p.open('rb') as stream:
        while True:
            current(active)
            b=stream.read(1024*1024)
            if not b: break
            h.update(b)
            if stream.tell()>limit: raise ValueError('Artifact size limit')
    after=p.stat()
    if (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
        raise ValueError('Artifact changed while reading')
    return h.hexdigest()

def within(root,path):
    p=selected(path,False).resolve(strict=True)
    if not p.is_relative_to(root) or p==root: raise ValueError('Artifact outside production folder')
    return p

def artifact(root,path,active):
    p=within(root,path)
    return {'path':p.relative_to(root).as_posix(),'sha256':digest_file(p,active)}

def record_path(root,row,active):
    if not isinstance(row,dict) or set(row)!={'path','sha256'} or not isinstance(row['path'],str) or not HEX.fullmatch(row['sha256'] or ''):
        raise ValueError('Invalid artifact record')
    s=row['path']
    if not s or len(s)>512 or any(x in ('','.','..') for x in s.split('/')) or any(c in s for c in ('\\',':')):
        raise ValueError('Invalid relative artifact path')
    p=within(root,root/s)
    if digest_file(p,active)!=row['sha256']: raise ValueError('Production artifact changed: '+p.name)
    return p

def verify_package(root,state,row,active):
    expected={'path','sha256','face'} if state['plan']['advanced'] else {'path','sha256'}
    if not isinstance(row,dict) or set(row)!=expected: raise ValueError('Invalid avatar checkpoint')
    p=record_path(root,{k:row[k] for k in ('path','sha256')},active)
    if p.name!='Avatar.json': raise ValueError('Wrong avatar receipt')
    receipt=package_info(p.parent)
    if (receipt['spec_hash']!=state['spec_hash'] or receipt['version']!=(4 if state['plan']['advanced'] else 2)
        or receipt['sources']!={n:state['done']['clip_'+n]['sha256'] for n in CLIPS}):
        raise ValueError('Avatar does not match completed production clips')
    if state['plan']['advanced']:
        face=record_path(root,row['face'],active)
        if face!=p.parent/FACE_BLEND: raise ValueError('Wrong editable facial rig')
    return receipt


def inspect_existing(exe,source,spec,paths,active,authorize,
                     rig_check=prepare_refinement, blockout_check=prepare_rig,
                     inventory=None, notify=lambda _:None):
    """Read-only classification against the verified production formats."""
    from desktopRigging import inspect_rigs
    inventory=inventory or inspect_rigs
    current(active); authorize()
    baseline=fingerprint(source,active)
    refs,_=bind_references(spec,paths,active)
    expected={r['id']:r['preview_hash'] for r in refs}
    errors=[]

    def unchanged(stamp=None):
        current(active)
        if fingerprint(source,active)!=baseline or (stamp is not None and stamp!=baseline):
            raise PermissionError('Selected project changed during preflight')

    for mode,check in (
        ('rig',lambda:rig_check(exe,source,spec,paths,active)),
        ('blockout',lambda:blockout_check(exe,source,spec,active))
    ):
        authorize(); unchanged()
        notify('Checking compatible '+mode+' format')
        try:
            stamp,data=check()
            manifest=data['rig']['manifest'] if mode=='rig' else data
            if manifest['references']!=expected:
                raise ValueError('Reference gallery does not match')
        except (ValueError,RuntimeError,TimeoutError) as e:
            unchanged()
            errors.append(mode+': '+type(e).__name__)
            continue
        unchanged(stamp); authorize(); current(active)
        return mode,stamp,manifest,None

    authorize(); unchanged()
    notify('Inspecting existing armatures without edits')
    try:
        stamp,data=inventory(exe,source,active)
    except (ValueError,RuntimeError,TimeoutError) as e:
        unchanged()
        data={'error':type(e).__name__}
    else:
        unchanged(stamp)
    authorize(); current(active)
    return None,None,None,dict(checks=errors,inventory=data)


def plan_for(spec,mode,shape,detail,sides,advanced):
    validate(spec)
    if mode not in MODES or type(advanced) is not bool: raise ValueError('Invalid production options')
    if not any(r['view']=='front' for r in spec['references']): raise ValueError('A saved front reference is required')
    if mode=='new': shape=checked_plan(shape)
    elif shape is not None: raise ValueError('Existing geometry cannot be reset')
    ids={r['id'] for r in spec['references'] if r['view']=='side'}
    if not isinstance(sides,dict) or set(sides)!=ids or any(v not in ('left','right') for v in sides.values()):
        raise ValueError('Select matching side camera for each side reference')
    if detail is not None:
        # Exact part membership is checked against the real neutral rig before editing.
        detail=check_detail(detail,{'HairCap'})
        if mode=='new' and shape['hair_style']=='none' and 'fringe' in detail['groups']:
            raise ValueError('Hair details require hair')
    return dict(mode=mode,shape=shape,detail=detail,sides=sides,advanced=advanced)

def stages(spec,plan):
    return ([] if plan['mode']!='new' else ['blockout'])+['neutral']+(
        ['detail'] if plan['detail'] else [])+[
        'review_'+r['id'] for r in spec['references'] if r['view'] in ('front','side','back','face')
    ]+['clip_'+n for n in CLIPS]+['avatar']

def save(root,state):
    raw=json.dumps(state,sort_keys=True,indent=2).encode('utf-8')
    if len(raw)>LIMIT: raise ValueError('Production checkpoint too large')
    target=root/CHECKPOINT
    if target.exists(): selected(target,False)
    with tempfile.NamedTemporaryFile(dir=root,prefix='.production-',delete=False) as f:
        tmp=Path(f.name); f.write(raw); f.flush(); os.fsync(f.fileno())
    try: os.replace(tmp,target)
    finally: tmp.unlink(missing_ok=True)

def create(parent,exe,spec,scope,plan,source,active,source_stamp=None):
    current(active); parent=selected(parent,True).resolve(strict=True)
    if not isinstance(scope,str) or not HEX.fullmatch(scope): raise PermissionError('No authenticated scope')
    plan=plan_for(spec,**plan)
    if (source is None)!=(plan['mode']=='new'): raise ValueError('Source selection mismatch')
    exe=blender_path(exe)
    # A unique workspace is used even when continuing an existing project.
    root=Path(tempfile.mkdtemp(prefix='Athena-production-',dir=parent))
    state=dict(version=1,scope=scope,spec_hash=spec_hash(spec),plan=plan,input=None,done={})
    try:
        if source is not None:
            src=selected(source,False)
            stamp=fingerprint(src,active)
            if source_stamp is not None and stamp!=source_stamp: raise ValueError('Selected project changed after inspection')
            dst=root/'Input.blend'
            with src.open('rb') as r,dst.open('xb') as w:
                while True:
                    current(active); b=r.read(1024*1024)
                    if not b: break
                    w.write(b)
                    if w.tell()>MAX_PROJECT: raise ValueError('Project size limit')
            if fingerprint(src,active)!=stamp or digest_file(dst,active)!=stamp[-1]:
                raise ValueError('Selected project changed during copy')
            state['input']=artifact(root,dst,active)
        current(active); save(root,state)
    except BaseException:
        (root/'Input.blend').unlink(missing_ok=True)
        try: root.rmdir()
        except OSError: pass
        raise
    return root

def load(root,spec,scope,active):
    root=selected(root,True).resolve(strict=True)
    p=selected(root/CHECKPOINT,False)
    if p.stat().st_size>LIMIT: raise ValueError('Production checkpoint too large')
    state=json.loads(p.read_text(encoding='utf-8'))
    if (not isinstance(state,dict) or set(state)!={'version','scope','spec_hash','plan','input','done'}
        or state['version']!=1 or state['scope']!=scope or state['spec_hash']!=spec_hash(spec)):
        raise PermissionError('Production does not match owner, device and current reference specification')
    plan=plan_for(spec,**state['plan'])
    if state['plan']!=plan: raise ValueError('Noncanonical production plan')
    if plan['mode']=='new':
        if state['input'] is not None: raise ValueError('Unexpected input')
    else:
        record_path(root,state['input'],active)
        if state['input']['path']!='Input.blend': raise ValueError('Wrong frozen input')
    order=stages(spec,plan); done=state['done']
    if not isinstance(done,dict) or set(done)!=set(order[:len(done)]): raise ValueError('Checkpoint is not a verified stage prefix')
    for step,row in done.items():
        if step=='avatar':
            verify_package(root,state,row,active)
            continue
        p=record_path(root,row,active)
        expected='Comparison.png' if step.startswith('review_') else None
        if expected and p.name!=expected or not expected and p.suffix.lower()!='.blend':
            raise ValueError('Invalid stage artifact type')
    return state

def report(root,state,spec):
    order=stages(spec,state['plan']); n=len(state['done'])
    review_end=next(i for i,s in enumerate(order) if s.startswith('clip_'))
    return dict(folder=str(root),completed=n,total=len(order),
        status='complete' if n==len(order) else 'appearance_ready' if n>=review_end else 'production_pending',
        next=None if n==len(order) else order[n],
        review=[str(root/state['done'][s]['path']) for s in order if s.startswith('review_') and s in state['done']],
        avatar=str(root/state['done']['avatar']['path']) if 'avatar' in state['done'] else None)

def run(root,exe,spec,scope,paths,active,authorize,notify=lambda s:None,finish=False,expected=None,stop_after_clips=False,review_baseline=None,review_sink=None):
    """Stop before motion unless caller explicitly approves the rendered appearance.
    Reopen and fingerprint each source through its existing domain verifier."""
    root=selected(root,True).resolve(strict=True); exe=blender_path(exe); state=load(root,spec,scope,active)
    if expected is not None and state!=expected: raise ValueError('Production checkpoint changed after approval')
    plan=state['plan']; order=stages(spec,plan); done=state['done']
    if finish and any(step not in done for step in order[:next(i for i,s in enumerate(order) if s.startswith('clip_'))]):
        raise PermissionError('Appearance review must be completed before animation approval')
    refs,images=bind_references(spec,paths,active)
    views={v['id']:v for v in view_map(spec,paths,plan['sides'],active)}
    def get(step): return record_path(root,done[step],active)
    def neutral(): return get('detail' if plan['detail'] else 'neutral')
    for step in order:
        if step in done: continue
        if not finish and (step.startswith('clip_') or step=='avatar'): break
        if stop_after_clips and step=='avatar': break
        current(active); authorize(); current(active); notify(step)
        if step=='blockout':
            result=build_character(exe,root,spec,plan['shape'],refs,images,active)['path']
        elif step=='neutral':
            src=get('blockout') if plan['mode']=='new' else record_path(root,state['input'],active)
            if plan['mode']=='rig':
                prepare_refinement(exe,src,spec,paths,active); result=src
            else:
                stamp,manifest=prepare_rig(exe,src,spec,active)
                result=rig_copy(exe,src,stamp,manifest,active)['path']
        elif step=='detail':
            src=get('neutral'); stamp,old=prepare_refinement(exe,src,spec,paths,active)
            detail=check_detail(plan['detail'],old['rig']['manifest']['parts'])
            result=detail_copy(exe,src,stamp,old,detail,active)['path']
        elif step.startswith('review_'):
            baseline=None
            if review_baseline is not None:
                baseline=dict(review_baseline,rows=[r for r in review_baseline['rows'] if r['id']==step[7:]])
            batch=capture(exe,neutral(),spec,paths,[views[step[7:]]],active,
                          baseline=baseline,added=baseline is not None) if baseline is not None else capture(
                          exe,neutral(),spec,paths,[views[step[7:]]],active)
            result=batch['rows'][0]['review']['sheet']
            if review_sink is not None: review_sink.append(batch)
        elif step.startswith('clip_'):
            src=neutral(); stamp,baseline=prepare_motion(exe,src,spec,active)
            result=motion_copy(exe,src,stamp,baseline,step[5:],active)['path']
        elif step=='avatar':
            data=prepare_avatar(exe,{name:get('clip_'+name) for name in CLIPS},spec,paths,active)
            package=export_avatar(exe,data,active,advanced=plan['advanced'])
            result=Path(package['folder'])/'Avatar.json'
            package_info(Path(result).parent)
        else: raise ValueError('Unsupported production stage')
        current(active); authorize(); current(active)
        row=artifact(root,result,active)
        if step=='avatar':
            if plan['advanced']: row['face']=artifact(root,Path(result).parent/FACE_BLEND,active)
            verify_package(root,state,row,active)
        done[step]=row
        save(root,state)
    final=load(root,spec,scope,active)
    result=report(root,final,spec)
    if result['status']=='complete':
        receipt=verify_package(root,final,final['done']['avatar'],active)
        result['motion_diagnostics']={n:diagnostics(rev) for n,rev in receipt['revisions'].items()}
    return result
