"""Edit only validated existing Athena Euler rotation curves."""
import bpy,json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from animateCharacter import (rig,scene,mode,req,output,report,inspect_clip,fail_if)
from desktopCharacterMotion import CLIPS,verify_motion_report
from animationCompat import bound_curves
from desktopCharacterAnimationEdit import META,original_revision,checked_revision,revision_plan

def current_revision():
    ad=rig.animation_data
    fail_if(not ad or not ad.action,'Choose a supported existing animated character')
    action=ad.action
    name=next((n for n in CLIPS if action.name=='AthenaMotion_'+n),None)
    fail_if(name is None,'Unsupported action')
    raw=scene.get(META)
    if raw is None: r=original_revision(name)
    else:
        fail_if(not isinstance(raw,str) or len(raw)>4096,'Invalid revision metadata')
        r=checked_revision(json.loads(raw))
    fail_if(r['name']!=name,'Revision does not match action')
    return r

def inspect():
    r=current_revision(); p=revision_plan(r)
    clip=inspect_clip(p)
    verify_motion_report(clip,clip['rig'],p)
    return dict(revision=r,clip=clip)

def edit(old,new):
    fail_if(Path(output).exists(),'Refusing overwrite')
    fail_if(old['name']!=new['name'] or revision_plan(old)==revision_plan(new),'Invalid revision')
    p=revision_plan(new)
    action=rig.animation_data.action
    tracks={(rig.pose.bones[n].path_from_id('rotation_euler'),i):(n,i)
            for n in p['tracks'] for i in range(3)}
    for f in bound_curves(rig,action):
        n,axis=tracks[(f.data_path,f.array_index)]
        for k,frame,pose in zip(f.keyframe_points,p['frames'],p['tracks'][n]):
            k.co=(frame,pose[axis])
        f.update()
    scene.frame_end=p['frames'][-1]
    scene[META]=json.dumps(new,separators=(',',':'),sort_keys=True)
    scene.frame_set(1)

if mode in ('inspect','verify'):
    result=inspect()
elif mode.startswith('edit:'):
    payload=json.loads(mode[5:])
    fail_if(set(payload)!={'before','after'} or req['manifest'] is None,'Wrong edit request')
    old=checked_revision(payload['before']); new=checked_revision(payload['after'])
    baseline=inspect()
    fail_if(baseline['revision']!=old,'Approved source animation changed')
    edit(old,new)
    result=inspect()
    verify_motion_report(result['clip'],baseline['clip']['rig'],revision_plan(new))
    bpy.context.preferences.filepaths.save_version=0
    fail_if('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output),'Save failed')
else: raise ValueError('Unknown animation edit operation')
with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
