"""Reference-bound multi-bone motion clips for the Stage 2AH6E rig."""
import json,math,tempfile
from pathlib import Path
from desktopCharacterRig import spec_hash,checked_manifest,checked_result,read_report
from desktopEditing import current,fingerprint,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

# Five poses per track, local Euler degrees. First and last are neutral.
Z=(0,0,0)
CLIPS={
    'idle':(24,{'spine':[Z,(2,0,0),Z,(-2,0,0),Z],
                'chest':[Z,(-1,0,1),Z,(1,0,-1),Z],
                'head':[Z,(0,3,2),Z,(0,-3,-2),Z]}),
    'greeting':(12,{'upper_arm.L':[Z,(15,0,-60),(15,0,-60),(15,0,-60),Z],
                    'forearm.L':[Z,(0,0,-75),(0,0,-105),(0,0,-75),Z],
                    'hand.L':[Z,(0,0,12),(0,0,-14),(0,0,12),Z],
                    'head':[Z,(3,0,0),(-2,0,3),(3,0,0),Z]}),
    'attentive':(18,{'head':[Z,(0,18,0),(6,0,0),(0,-18,0),Z],
                     'neck':[Z,(0,7,0),(2,0,0),(0,-7,0),Z],
                     'eye.L':[Z,(0,0,7),(3,0,0),(0,0,-7),Z],
                     'eye.R':[Z,(0,0,7),(3,0,0),(0,0,-7),Z]}),
    'speaking':(12,{'head':[Z,(6,0,0),(-4,0,2),(4,0,0),Z],
                    'chest':[Z,(2,3,0),(0,-3,0),(2,0,0),Z],
                    'upper_arm.L':[Z,(18,0,6),(8,0,2),(18,0,6),Z],
                    'upper_arm.R':[Z,(8,0,-2),(18,0,-6),(8,0,-2),Z],
                    'forearm.L':[Z,(22,0,0),(12,0,0),(22,0,0),Z],
                    'forearm.R':[Z,(12,0,0),(22,0,0),(12,0,0),Z]})
}
CLIPS.update({
    'walking':(8,{
        'thigh.L':[Z,(-24,0,0),Z,(24,0,0),Z],
        'thigh.R':[Z,(24,0,0),Z,(-24,0,0),Z],
        'shin.L':[Z,(27,0,0),Z,(8,0,0),Z],
        'shin.R':[Z,(8,0,0),Z,(27,0,0),Z],
        'foot.L':[Z,(-8,0,0),Z,(-5,0,0),Z],
        'foot.R':[Z,(-5,0,0),Z,(-8,0,0),Z],
        'upper_arm.L':[Z,(18,0,0),Z,(-18,0,0),Z],
        'upper_arm.R':[Z,(-18,0,0),Z,(18,0,0),Z],
        'chest':[Z,(0,0,4),Z,(0,0,-4),Z]}),
    'thinking':(18,{
        'head':[Z,(6,-8,5),(9,0,3),(4,8,-3),Z],
        'neck':[Z,(2,0,0),(4,0,0),(1,0,0),Z],
        'chest':[Z,(2,0,0),(3,0,0),(1,0,0),Z],
        'upper_arm.R':[Z,(20,0,-8),(28,0,-12),(18,0,-8),Z],
        'forearm.R':[Z,(35,0,0),(55,0,0),(25,0,0),Z]})
})
FPS=24

def clip_plan(name):
    if not isinstance(name,str) or name not in CLIPS: raise ValueError('Unknown motion clip')
    step,tracks=CLIPS[name]
    return dict(name=name,action='AthenaMotion_'+name,frames=[1+i*step for i in range(5)],
        tracks={n:[[math.radians(x) for x in pose] for pose in poses] for n,poses in tracks.items()})

def sample_frames(plan):
    times=plan['frames']
    return sorted(times+[(a+b)//2 for a,b in zip(times,times[1:])])

def expected_sample(plan,name,frame):
    times=plan['frames']; values=plan['tracks'][name]
    if frame==times[-1]: return values[-1]
    i=next(i for i in range(4) if times[i]<=frame<times[i+1])
    t=(frame-times[i])/(times[i+1]-times[i])
    return [a+(b-a)*t for a,b in zip(values[i],values[i+1])]

def verify_clip(r,baseline,name):
    return verify_motion_report(r,baseline,clip_plan(name))

def verify_motion_report(r,baseline,p):
    if not isinstance(r,dict) or set(r)!={'rig','action','fps','frames','samples','mesh_motion','curves'}:
        raise ValueError('Invalid clip report')
    rig=checked_result(r['rig'],baseline['manifest'])
    if rig['weights']!=baseline['weights']: raise ValueError('Character weights changed')
    samples=sample_frames(p)
    if r['action']!=p['action'] or r['fps']!=FPS or r['frames']!=p['frames'] or r['curves']!=3*len(p['tracks']):
        raise ValueError('Wrong animation structure')
    if set(r['samples'])!=set(p['tracks']): raise ValueError('Wrong animation tracks')
    for n,rows in r['samples'].items():
        if not isinstance(rows,list) or len(rows)!=len(samples): raise ValueError('Missing animation samples')
        for frame,row in zip(samples,rows):
            if not isinstance(row,list) or len(row)!=3 or any(
                type(x) not in (int,float) or not math.isfinite(x) or abs(x-y)>1e-5
                for x,y in zip(row,expected_sample(p,n,frame))):
                raise ValueError('Pose sample mismatch: '+n)
    motion=r['mesh_motion']
    if set(motion)!=set(baseline['manifest']['parts']): raise ValueError('Missing evaluated mesh checks')
    for value in motion.values():
        if type(value) not in (int,float) or not math.isfinite(value) or not 0<=value<=2:
            raise ValueError('Invalid evaluated mesh displacement')
    if sum(v>=.001 for v in motion.values())<2:
        raise ValueError('Animation did not move the character')
    return r

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'animateCharacter.py'

def prepare_motion(exe,source,spec,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    approved=fingerprint(source,active); digest=spec_hash(spec)
    with tempfile.TemporaryDirectory(prefix='Athena-motion-inspect-') as t:
        p=Path(t); req=p/'request.json'; report=p/'report.json'
        req.write_text(json.dumps(dict(spec_hash=digest,manifest=None)),encoding='utf-8')
        runner(exe,source,adapter(),'inspect',req,p/'unused.blend',report,active)
        baseline=read_report(report)
        m=checked_manifest(baseline['manifest'],digest)
        checked_result(baseline,m)
    if set(m['references'])!={r['id'] for r in spec['references']}:
        raise ValueError('Wrong reference set')
    if fingerprint(source,active)!=approved: raise ValueError('Source changed')
    current(active)
    return approved,baseline

def motion_copy(exe,source,approved,baseline,name,active,runner=run_stage):
    p=clip_plan(name); exe=blender_path(exe); source=selected(source,False)
    m=baseline['manifest']; checked_manifest(m,m['spec_hash']); checked_result(baseline,m)
    if fingerprint(source,active)!=approved: raise ValueError('Approved rig changed')
    current(active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-motion-'+name+'-',dir=source.parent))
    req=folder/'request.json'; output=folder/('Athena_'+name+'.blend')
    first=folder/'create.json'; second=folder/'verify.json'; success=False
    try:
        req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],manifest=m)),encoding='utf-8')
        runner(exe,source,adapter(),'create_'+name,req,output,first,active)
        a=verify_clip(read_report(first),baseline,name)
        stamp=fingerprint(output,active)
        if fingerprint(source,active)!=approved: raise ValueError('Source changed')
        runner(exe,output,adapter(),'verify_'+name,req,output,second,active)
        b=verify_clip(read_report(second),baseline,name)
        if a!=b or fingerprint(output,active)!=stamp: raise ValueError('Reopened clip differs')
        if fingerprint(source,active)!=approved: raise ValueError('Original rig changed')
        current(active); success=True
        return dict(path=str(output),action=p['action'],frames=p['frames'],fps=FPS,
                    tracks=len(p['tracks']),curves=b['curves'],samples=len(sample_frames(p)),
                    sha256=stamp[-1])
    finally:
        for file in (req,first,second): file.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
