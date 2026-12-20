"""Bounded relative geometry corrections to a verified neutral Athena rig."""
import copy,json,math,tempfile
from pathlib import Path
from desktopCharacterRig import spec_hash,checked_manifest,checked_result,read_report,HEX
from desktopMesh import bind_references
from desktopEditing import fingerprint,current,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

FIELDS=('shoulder_width','hip_width','torso_depth','face_width','face_depth',
        'eye_size','nose_size','mouth_width','ear_size','hair_volume','hair_length',
        'sleeve_width','leg_width')
DETAIL_FIELDS=('eye_width','eye_height','nose_width','nose_depth','mouth_height',
    'brow_width','brow_height','jaw_width','cheek_width')
ARMS=('UpperArm.','Forearm.','Hand.')
LEGS=('Thigh.','Shin.','Foot.')
FACE=('Head','Nose','Mouth','Eye.','Iris.','Pupil.','Ear.','Brow.','HairCap','HairBack')

def checked_plan(p,names):
    if any(n.startswith("Detail") for n in names):
        raise ValueError("Refine the preserved pre-detail rig, then reconstruct its details.")
    if not isinstance(p,dict) or set(p) not in (set(FIELDS),set(FIELDS+DETAIL_FIELDS)): raise ValueError('Wrong geometry fields')
    for k,v in p.items():
        lo,hi=(.90,1.10) if k in DETAIL_FIELDS else (.85,1.15)
        if type(v) not in (int,float) or not math.isfinite(v) or not lo<=v<=hi:
            raise ValueError(f'Use factors from {lo} to {hi}: '+k)
    if all(v==1 for v in p.values()): raise ValueError('Select at least one correction')
    if p['hair_volume']!=1 and 'HairCap' not in names:
        raise ValueError('No hair geometry to adjust')
    if p['hair_length']!=1 and 'HairBack' not in names:
        raise ValueError('Hair length requires the long-hair mesh')
    return {k:float(p[k]) for k in FIELDS+DETAIL_FIELDS if k in p}

def parse_plan(text,names):
    p={}
    for line in text.splitlines():
        if not line.strip(): continue
        k,sep,v=line.strip().partition('=')
        if not sep or k not in FIELDS or k in p: raise ValueError('Use one field=factor per line')
        p[k]=float(v)
    return checked_plan(p,names)

def affected(p,names):
    groups={'shoulder_width':('Torso',*ARMS),'hip_width':('Torso','Pelvis',*LEGS),
        'torso_depth':('Torso','Pelvis'),'face_width':FACE,'face_depth':FACE,
        'eye_size':('Eye.','Iris.','Pupil.'),'nose_size':('Nose',),'mouth_width':('Mouth',),
        'ear_size':('Ear.',),'hair_volume':('HairCap','HairBack'),'hair_length':('HairBack',),
        'sleeve_width':('UpperArm.',),'leg_width':('Thigh.','Shin.')}
    groups.update(eye_width=('Eye.','Iris.','Pupil.'),
        eye_height=('Eye.','Iris.','Pupil.'),nose_width=('Nose',),
        nose_depth=('Nose',),mouth_height=('Mouth',),
        brow_width=('Brow.',),brow_height=('Brow.',),
        jaw_width=('Head',),cheek_width=('Head',))
    return {n for k,v in p.items() if v!=1 for n in names if n.startswith(groups[k])}

def expected_bones(m,p):
    b=copy.deepcopy(m['bones'])
    for side in ('L','R'):
        arm='upper_arm.'+side; leg='thigh.'+side; eye='eye.'+side
        dx=b[arm]['head'][0]*(p['shoulder_width']-1)
        b['clavicle.'+side]['tail'][0]+=dx
        for n in ('upper_arm','forearm','hand'):
            for key in ('head','tail'): b[n+'.'+side][key][0]+=dx
        dx=b[leg]['head'][0]*(p['hip_width']-1)
        for n in ('thigh','shin','foot'):
            for key in ('head','tail'): b[n+'.'+side][key][0]+=dx
        dx=b[eye]['head'][0]*(p['face_width']-1)
        dy=b[eye]['head'][1]*(p['face_depth']-1)
        for key in ('head','tail'):
            b[eye][key][0]+=dx; b[eye][key][1]+=dy
    return b

def checked_record(r,digest):
    if not isinstance(r,dict) or set(r)!={'rig','protected','bounds'}: raise ValueError('Wrong refinement report')
    m=checked_manifest(r['rig']['manifest'],digest)
    checked_result(r['rig'],m)
    if set(r['protected'])!=set(m['parts']) or any(not HEX.fullmatch(v) for v in r['protected'].values()):
        raise ValueError('Missing topology/material checks')
    if set(r['bounds'])!=set(m['parts']): raise ValueError('Wrong mesh bounds')
    H=m['height']
    for lo,hi in r['bounds'].values():
        if any(type(v) not in (int,float) or not math.isfinite(v) or abs(v)>1.3*H
               for v in (*lo,*hi)) or len(lo)!=3 or len(hi)!=3 or any(a>=b or b-a>.8*H for a,b in zip(lo,hi)):
            raise ValueError('Excessive or invalid mesh size')
    lo=[min(v[0][i] for v in r['bounds'].values()) for i in range(3)]
    hi=[max(v[1][i] for v in r['bounds'].values()) for i in range(3)]
    if hi[0]-lo[0]>1.2*H or lo[2]<-.04*H or hi[2]>1.2*H:
        raise ValueError('Character outside bounded proportions')
    return r

def verify_change(old,new,plan):
    a=old['rig']['manifest']; b=new['rig']['manifest']
    checked_record(old,a['spec_hash']); checked_record(new,a['spec_hash'])
    p=checked_plan(plan,a['parts'])
    if (old['protected']!=new['protected'] or a['references']!=b['references'] or
        old['rig']['weights']!=new['rig']['weights'] or a['height']!=b['height'] or
        set(a['parts'])!=set(b['parts'])):
        raise ValueError('Protected character data changed')
    changed={n for n in a['parts'] if a['parts'][n]!=b['parts'][n]}
    if changed!=affected(p,a['parts']): raise ValueError('Unexpected or missing geometry changes')
    targets=expected_bones(a,p)
    for n in targets:
        for key in ('head','tail'):
            if math.dist(targets[n][key],b['bones'][n][key])>.00003:
                raise ValueError('Incorrect updated bone: '+n)
    return sorted(changed)

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'refineCharacter.py'

def prepare_refinement(exe,source,spec,paths,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    refs,_=bind_references(spec,paths,active)
    approved=fingerprint(source,active); digest=spec_hash(spec)
    with tempfile.TemporaryDirectory(prefix='Athena-refine-inspect-') as t:
        p=Path(t); req=p/'request.json'; report=p/'inspect.json'
        req.write_text(json.dumps(dict(spec_hash=digest,manifest=None)),encoding='utf-8')
        runner(exe,source,adapter(),'inspect',req,p/'unused.blend',report,active)
        old=checked_record(read_report(report),digest)
    if old['rig']['manifest']['references']!={r['id']:r['preview_hash'] for r in refs}:
        raise ValueError('Reference gallery does not match saved images')
    if fingerprint(source,active)!=approved: raise ValueError('Original changed')
    current(active)
    return approved,old

def refine_copy(exe,source,approved,old,plan,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    m=old['rig']['manifest']; checked_record(old,m['spec_hash'])
    p=checked_plan(plan,m['parts'])
    if fingerprint(source,active)!=approved: raise ValueError('Approved source changed')
    current(active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-refined-',dir=source.parent))
    req=folder/'request.json'; first=folder/'apply.json'; second=folder/'verify.json'
    output=folder/'Athena_Refined.blend'; receipt=folder/'Refinement.json'; success=False
    try:
        req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],manifest=m)),encoding='utf-8')
        runner(exe,source,adapter(),'apply:'+json.dumps(p,separators=(',',':')),req,output,first,active)
        a=read_report(first); changed=verify_change(old,a,p)
        stamp=fingerprint(output,active)
        runner(exe,output,adapter(),'verify',req,output,second,active)
        b=read_report(second); verify_change(old,b,p)
        if a!=b or fingerprint(output,active)!=stamp: raise ValueError('Reopened geometry differs')
        if fingerprint(source,active)!=approved: raise ValueError('Original rig changed')
        current(active)
        result=dict(path=str(output),sha256=stamp[-1],source_sha256=approved[-1],
            fields=p,changed=changed,bones=len(b['rig']['manifest']['bones']),
            probes=len(b['rig']['motion']),before_bounds=old['bounds'],after_bounds=b['bounds'],
            receipt=str(receipt))
        receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
        current(active); success=True
        return result
    finally:
        for file in (req,first,second): file.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True); receipt.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
