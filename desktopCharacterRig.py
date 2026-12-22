"""Local rigging of Stage 2AH6D blockouts; no arbitrary model scripts."""
import hashlib,json,math,tempfile,re
from pathlib import Path
from desktopCharacter import validate
from desktopAtelier import names as finger_names
from desktopMesh import part_roles
from desktopDetail import detail_roles,detail_targets,PARTS as DETAIL_PARTS
from desktopEditing import current,fingerprint,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

RIG='Athena_Rig'
HEX=re.compile(r'[a-f0-9]{64}')
PARENTS={'root':None,'pelvis':'root','spine':'pelvis','chest':'spine',
         'neck':'chest','head':'neck'}
for s in ('L','R'):
    for name,parent in [('clavicle','chest'),('upper_arm','clavicle.'+s),
        ('forearm','upper_arm.'+s),('hand','forearm.'+s),('thigh','pelvis'),
        ('shin','thigh.'+s),('foot','shin.'+s),('eye','head')]:
        PARENTS[name+'.'+s]=parent

PROBES={
    'root':(('Pelvis','Head','Foot.L'),()),
    'forearm.L':(('Forearm.L','Hand.L'),('Forearm.R','Pelvis')),
    'shin.R':(('Shin.R','Foot.R'),('Shin.L','Torso')),
    'chest':(('Torso','UpperArm.L'),('Pelvis','Foot.R')),
    'head':(('Head','Iris.L'),('Pelvis','Foot.R')),
    'eye.L':(('Iris.L','Pupil.L'),('Head','Iris.R')),
    'eye.R':(('Iris.R','Pupil.R'),('Head','Iris.L'))
}

ATELIER_PARENTS=dict(PARENTS)

for side in ('L','R'):
    previous='hand.'+side

    for i,name in enumerate(finger_names(side)):
        ATELIER_PARENTS[name]='hand.'+side if i%3==0 else previous
        previous=name

def parents_for(bones):
    if set(bones)==set(PARENTS):
        return PARENTS
    if set(bones)==set(ATELIER_PARENTS):
        return ATELIER_PARENTS
    raise ValueError('Wrong skeleton')

def probes_for(bones):
    if parents_for(bones) is PARENTS:
        return PROBES

    probes=dict(PROBES)

    for side,other in (('L','R'),('R','L')):
        for n in finger_names(side)[::3]:
            probes[n]=(('Hand.'+side,),('Hand.'+other,'Pelvis'))

    return probes

def spec_hash(spec):
    validate(spec)
    return hashlib.sha256(json.dumps(spec,sort_keys=True).encode()).hexdigest()

def expected_parts(names):
    style='long' if 'HairBack' in names else 'short' if 'HairCap' in names else 'none'
    roles=part_roles({'hair_style':style}) | detail_roles(names)
    if set(names)!=set(roles): raise ValueError('Not a supported Stage 2AH6D blockout')
    return roles

def targets(name,bones=None):
    if name in ('Hand.L','Hand.R') and bones is not None and parents_for(bones) is ATELIER_PARENTS:
        side=name[-1]
        return ('hand.'+side,*finger_names(side))
    if name in DETAIL_PARTS: return detail_targets(name)
    if name=='Torso': return ('spine','chest')
    if name=='Pelvis': return ('pelvis',)
    if name=='Neck': return ('neck',)
    base,_,side=name.partition('.')
    limb={'UpperArm':'upper_arm','Forearm':'forearm','Hand':'hand',
          'Thigh':'thigh','Shin':'shin','Foot':'foot','Eye':'eye',
          'Iris':'eye','Pupil':'eye'}
    if base in limb and side in ('L','R'): return (limb[base]+'.'+side,)
    if base in ('Head','Nose','Mouth','HairCap','HairBack','Brow','Ear'):
        return ('head',)
    raise ValueError('Unknown character part')

def point(v):
    return isinstance(v,list) and len(v)==3 and all(
        type(x) in (int,float) and math.isfinite(x) and abs(x)<=10 for x in v)

def checked_manifest(m,digest):
    if not isinstance(digest,str) or not HEX.fullmatch(digest) or not isinstance(m,dict) or set(m)!={'spec_hash','height','parts','references','bones'} or m['spec_hash']!=digest:
        raise ValueError('Wrong character manifest')
    h=m['height']
    if type(h) not in (int,float) or not math.isfinite(h) or not 1.39<=h<=2.21:
        raise ValueError('Invalid character height')
    roles=expected_parts(m['parts'])
    for name,r in m['parts'].items():
        if (set(r)!={'vertices','faces','digest','material'} or r['material']!='Athena_'+roles[name] or
            any(type(r[k]) is not int or not 8<=r[k]<=10000 for k in ('vertices','faces')) or
            not HEX.fullmatch(r['digest'])):
            raise ValueError('Invalid mesh report')
    refs=m['references']
    if not isinstance(refs,dict) or not 1<=len(refs)<=6 or set(refs)!={'R'+str(i+1) for i in range(len(refs))} or any(not HEX.fullmatch(v) for v in refs.values()):
        raise ValueError('Wrong packed reference set')
    parents=parents_for(m['bones'])
    for name,b in m['bones'].items():
        if (set(b)!={'parent','head','tail'} or b['parent']!=parents[name] or
            not point(b['head']) or not point(b['tail']) or
            math.dist(b['head'],b['tail'])<.003*h):
            raise ValueError('Invalid bone definition')
    return m

def read_report(path):
    with Path(path).open('rb') as f: raw=f.read(131073)
    if len(raw)>131072: raise ValueError('Rig report too large')
    return json.loads(raw)

def checked_result(r,m):
    if not isinstance(r,dict) or set(r)!={'manifest','weights','rest_error','motion'} or r['manifest']!=m:
        raise ValueError('Rig no longer matches approved blockout')
    if set(r['weights'])!=set(m['parts']): raise ValueError('Missing mesh weights')
    for name,w in r['weights'].items():
        if (set(w)!={'vertices','mixed','groups','digest'} or w['vertices']!=m['parts'][name]['vertices'] or
            w['groups']!=list(targets(name,m['bones'])) or not HEX.fullmatch(w['digest']) or type(w['mixed']) is not int or
            not 0<=w['mixed']<=w['vertices'] or (name in ('Torso','DetailJacket') and w['mixed']==0)):
            raise ValueError('Invalid weight attachment')
    e=r['rest_error']
    if type(e) not in (float,int) or not math.isfinite(e) or not 0<=e<=.00005:
        raise ValueError('Rest shape changed')
    probes=probes_for(m['bones'])
    if set(r['motion'])!=set(probes): raise ValueError('Missing movement checks')
    for name,v in r['motion'].items():
        if (set(v)!={'moving','stationary'} or not isinstance(v['moving'],list) or
            len(v['moving'])!=len(probes[name][0]) or
            any(type(n) not in (int,float) or not math.isfinite(n) or n<.001 or n>2 for n in v['moving']) or
            type(v['stationary']) not in (int,float) or not math.isfinite(v['stationary']) or
            not 0<=v['stationary']<=.00005):
            raise ValueError('Movement verification failed: '+name)
    return r

def prepare_rig(exe,source,spec,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    approved=fingerprint(source,active); digest=spec_hash(spec)
    script=Path(__file__).resolve().parent/'scripts'/'rigCharacter.py'
    with tempfile.TemporaryDirectory(prefix='Athena-character-inspect-') as t:
        folder=Path(t); request=folder/'request.json'; report=folder/'report.json'
        request.write_text(json.dumps({'spec_hash':digest,'manifest':None}),encoding='utf-8')
        runner(exe,source,script,'inspect',request,folder/'unused.blend',report,active)
        m=checked_manifest(read_report(report),digest)
    if fingerprint(source,active)!=approved: raise ValueError('Original project changed')
    if set(m['references'])!={r['id'] for r in spec['references']}:
        raise ValueError('Reference count mismatch')
    current(active)
    return approved,m

def rig_copy(exe,source,approved,manifest,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    m=checked_manifest(manifest,manifest['spec_hash'])
    if fingerprint(source,active)!=approved: raise ValueError('Approved source changed')
    current(active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-rigged-',dir=source.parent))
    request=folder/'request.json'; output=folder/'Athena_Rigged.blend'
    first=folder/'rig.json'; second=folder/'verify.json'
    script=Path(__file__).resolve().parent/'scripts'/'rigCharacter.py'
    success=False
    try:
        request.write_text(json.dumps({'spec_hash':m['spec_hash'],'manifest':m}),encoding='utf-8')
        runner(exe,source,script,'rig',request,output,first,active)
        a=checked_result(read_report(first),m)
        stamp=fingerprint(output,active)
        if fingerprint(source,active)!=approved: raise ValueError('Original project changed')
        runner(exe,output,script,'verify',request,output,second,active)
        b=checked_result(read_report(second),m)
        if a['weights']!=b['weights'] or fingerprint(output,active)!=stamp:
            raise ValueError('Reopened rig changed')
        if fingerprint(source,active)!=approved: raise ValueError('Original project changed')
        current(active); success=True
        return dict(path=str(output),sha256=stamp[-1],bones=len(m['bones']),
                    meshes=len(m['parts']),vertices=sum(w['vertices'] for w in b['weights'].values()),
                    probes=len(b['motion']))
    finally:
        for path in (request,first,second): path.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
