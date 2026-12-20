"""Verified editing of existing Athena template actions and their revisions."""
import json,math,tempfile
from pathlib import Path
from desktopCharacterMotion import clip_plan,verify_motion_report,sample_frames,FPS
from desktopCharacterRig import spec_hash,checked_manifest,read_report
from desktopMesh import bind_references
from desktopEditing import fingerprint,current,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

META='athena_motion_revision'

def original_revision(name):
    p=clip_plan(name)
    return dict(name=name,frames=p['frames'],
                strengths={n:[1.0,1.0,1.0] for n in p['tracks']})

def checked_revision(r):
    if not isinstance(r,dict) or set(r)!={'name','frames','strengths'}:
        raise ValueError('Wrong animation revision fields')
    p=clip_plan(r['name'])
    f=r['frames']; total=p['frames'][-1]-1
    if (not isinstance(f,list) or len(f)!=5 or any(type(x) is not int for x in f)
        or f[0]!=1 or not total*.5<=f[-1]-1<=total*2 or
        any(not 4<=b-a<=96 for a,b in zip(f,f[1:]))):
        raise ValueError('Five increasing frames beginning at 1, gaps 4-96, total duration 50-200% of template')
    s=r['strengths']
    if not isinstance(s,dict) or set(s)!=set(p['tracks']):
        raise ValueError('Select exactly the existing animated bones')
    for n,values in s.items():
        if (not isinstance(values,list) or len(values)!=3 or
            any(type(v) not in (int,float) or not math.isfinite(v) or not .8<=v<=1.2 or round(v,2)!=v
                for v in values)):
            raise ValueError('Use three strengths from 0.80 to 1.20 (two decimals) for '+n)
        if any(v!=1 and not any(angles) for v,angles in zip(values,p['tracks'][n][1:4])):
            raise ValueError('Neutral key poses must remain unchanged: '+n)
    return dict(name=r['name'],frames=list(f),strengths={n:[float(v) for v in s[n]] for n in p['tracks']})

def revision_plan(r):
    r=checked_revision(r); p=clip_plan(r['name'])
    p['frames']=r['frames']
    for n,poses in p['tracks'].items():
        for i,f in enumerate(r['strengths'][n],1):
            poses[i]=[x*f for x in poses[i]]
    return p

def revision_text(r):
    r=checked_revision(r)
    return '\n'.join(['frames='+','.join(map(str,r['frames']))]+
        [n+'='+','.join(str(v) for v in values) for n,values in r['strengths'].items()])

def parse_revision(name,text):
    if not isinstance(text,str) or len(text)>2048:
        raise ValueError('Revision input too large')
    rows={}
    for line in text.splitlines():
        if not line.strip(): continue
        k,sep,v=line.strip().partition('=')
        if not sep or k in rows: raise ValueError('Use one unique field=value per line')
        rows[k]=v
    if 'frames' not in rows: raise ValueError('Missing frame times')
    f=[int(x.strip()) for x in rows.pop('frames').split(',')]
    return checked_revision(dict(name=name,frames=f,
        strengths={n:[float(x.strip()) for x in v.split(',')] for n,v in rows.items()}))

def check_record(record,digest,baseline=None):
    if not isinstance(record,dict) or set(record)!={'revision','clip'}:
        raise ValueError('Invalid animation inspection')
    r=checked_revision(record['revision']); clip=record['clip']
    checked_manifest(clip['rig']['manifest'],digest)
    verify_motion_report(clip,baseline or clip['rig'],revision_plan(r))
    return dict(revision=r,clip=clip)

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'editCharacterAnimation.py'

def prepare_revision(exe,source,spec,paths,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    refs,_=bind_references(spec,paths,active)
    stamp=fingerprint(source,active); digest=spec_hash(spec)
    with tempfile.TemporaryDirectory(prefix='Athena-animation-inspect-') as t:
        p=Path(t); req=p/'request.json'; report=p/'report.json'
        req.write_text(json.dumps(dict(spec_hash=digest,manifest=None)),encoding='utf-8')
        runner(exe,source,adapter(),'inspect',req,p/'unused.blend',report,active)
        record=check_record(read_report(report),digest)
    m=record['clip']['rig']['manifest']
    if m['references']!={r['id']:r['preview_hash'] for r in refs}:
        raise ValueError('Packed references differ from original saved images')
    if fingerprint(source,active)!=stamp: raise ValueError('Source changed')
    current(active)
    return stamp,record

def revise_copy(exe,source,approved,old,revision,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    baseline=old['clip']['rig']; m=baseline['manifest']
    old=check_record(old,m['spec_hash'])
    revision=checked_revision(revision)
    before=old['revision']
    if revision['name']!=before['name'] or revision_plan(before)==revision_plan(revision):
        raise ValueError('Select a changed revision of the same action')
    if fingerprint(source,active)!=approved: raise ValueError('Approved source changed')
    current(active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-animation-edit-',dir=source.parent))
    req=folder/'request.json'; first=folder/'edit.json'; second=folder/'verify.json'
    output=folder/('Athena_'+revision['name']+'_Revised.blend')
    receipt=folder/'AnimationRevision.json'; success=False
    try:
        req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],manifest=m)),encoding='utf-8')
        mode='edit:'+json.dumps(dict(before=before,after=revision),separators=(',',':'))
        runner(exe,source,adapter(),mode,req,output,first,active)
        a=check_record(read_report(first),m['spec_hash'],baseline)
        if a['revision']!=revision: raise ValueError('Wrong saved revision')
        stamp=fingerprint(output,active)
        runner(exe,output,adapter(),'verify',req,output,second,active)
        b=check_record(read_report(second),m['spec_hash'],baseline)
        if a!=b or fingerprint(output,active)!=stamp: raise ValueError('Reopened revision differs')
        if fingerprint(source,active)!=approved: raise ValueError('Original animation changed')
        current(active)
        result=dict(path=str(output),sha256=stamp[-1],source_sha256=approved[-1],
            action=b['clip']['action'],fps=FPS,before=before,after=revision,
            sample_frames=sample_frames(revision_plan(revision)),curves=b['clip']['curves'],
            mesh_motion=b['clip']['mesh_motion'],probes=len(b['clip']['rig']['motion']),
            receipt=str(receipt))
        receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
        current(active); success=True
        return result
    finally:
        for p in (req,first,second): p.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True); receipt.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
