"""Build and reopen a bounded smoothstep choreography on a verified copied rig."""
import bpy,json,math,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from animateCharacter import (rig,scene,meshes,mode,req,output,report,inspect_clip,
    neutral,manifest,verify,fail_if,positions,movement)
from desktopCharacterMotion import FPS
from animationCompat import bound_curves,bind_action
from desktopCharacterAnimationEdit import META,revision_plan
from desktopChoreography import ACTION,timeline,samples,expected,diagnostics,plan_digest

operation,sep,payload=mode.partition(':')
fail_if(not sep or operation not in ('compose','verify') or req['manifest'] is None,'Wrong choreography request')
plan=json.loads(payload); t=timeline(plan)
tag=plan_digest(plan)
markers=[(str(i+1)+' '+s['name'],s['start']) for i,s in enumerate(t['segments'])]

def handles(f,values):
    keys=f.keyframe_points
    for i,k in enumerate(keys):
        x=t['frames'][i]; y=values[i]
        k.interpolation='BEZIER'; k.handle_left_type='FREE'; k.handle_right_type='FREE'
        left=(x-t['frames'][i-1])/3 if i else 1/3
        right=(t['frames'][i+1]-x)/3 if i+1<len(keys) else 1/3
        k.co=(x,y); k.handle_left=(x-left,y); k.handle_right=(x+right,y)
    f.update()

if operation=='compose':
    fail_if(Path(output).exists(),'Refusing overwrite')
    r=plan['revisions'][0]
    baseline=inspect_clip(revision_plan(r))['rig']
    old=rig.animation_data.action
    rig.animation_data_clear(); bpy.data.actions.remove(old)
    neutral()
    for n,poses in t['tracks'].items():
        bone=rig.pose.bones[n]
        fail_if(any(bone.lock_rotation),'Locked rotation')
        for f,p in zip(t['frames'],poses):
            bone.rotation_euler=p
            fail_if(not bone.keyframe_insert(data_path='rotation_euler',frame=f,group=n),'Key insertion failed')
    act=rig.animation_data.action; act.name=ACTION; act.use_fake_user=True
    lookup={rig.pose.bones[n].path_from_id('rotation_euler'):v for n,v in t['tracks'].items()}
    for f in bound_curves(rig,act): handles(f,[v[f.array_index] for v in lookup[f.data_path]])
    scene.frame_start=1; scene.frame_end=t['end']; scene.render.fps=FPS; scene.render.fps_base=1
    scene.timeline_markers.clear()
    for name,frame in markers: scene.timeline_markers.new(name,frame=frame)
    if META in scene: del scene[META]
    scene['athena_choreography']=tag

ad=rig.animation_data; a=ad.action if ad else None
fail_if(not a or a.name!=ACTION or not a.use_fake_user or len(bpy.data.actions)!=1 or
        len(ad.nla_tracks) or len(ad.drivers) or scene.get('athena_choreography')!=tag or
        scene.frame_start!=1 or scene.frame_end!=t['end'] or scene.render.fps!=FPS or
        scene.render.fps_base!=1 or sorted((m.name,m.frame) for m in scene.timeline_markers)!=sorted(markers),
        'Wrong action or timeline')
lookup={(rig.pose.bones[n].path_from_id('rotation_euler'),i):(n,i) for n in t['tracks'] for i in range(3)}
slot=getattr(ad,'action_slot',None)
curves=list(bound_curves(rig,a))
fail_if(len(curves)!=len(lookup) or {(f.data_path,f.array_index) for f in curves}!=set(lookup),'Wrong curves')
for f in curves:
    n,axis=lookup[f.data_path,f.array_index]; keys=f.keyframe_points
    fail_if(f.mute or len(f.modifiers) or len(keys)!=len(t['frames']),'Modified curve')
    for i,k in enumerate(keys):
        x=t['frames'][i]; y=t['tracks'][n][i][axis]
        left=(x-t['frames'][i-1])/3 if i else 1/3
        right=(t['frames'][i+1]-x)/3 if i+1<len(keys) else 1/3
        fail_if(k.interpolation!='BEZIER' or k.handle_left_type!='FREE' or k.handle_right_type!='FREE' or
                math.dist(k.co,(x,y))>1e-4 or math.dist(k.handle_left,(x-left,y))>1e-4 or
                math.dist(k.handle_right,(x+right,y))>1e-4,'Wrong eased key')
scene.frame_set(1)
rest={n:positions(o) for n,o in meshes.items()}; motion={n:0 for n in meshes}
boundaries={1,t['end']}|{s[k] for s in t['segments'] for k in ('start','end')}
for frame in samples(t):
    integer=math.floor(frame); scene.frame_set(integer,subframe=frame-integer)
    for n,b in rig.pose.bones.items():
        fail_if(b.location.length>1e-6 or max(abs(x-1) for x in b.scale)>1e-6,'Unexpected translation or scale')
        pose=expected(t,n,frame) if n in t['tracks'] else (0,0,0)
        fail_if(math.dist(b.rotation_euler,pose)>.0002,'Evaluated pose mismatch')
    if frame in t['frames']:
        for n,o in meshes.items():
            d=movement(rest[n],positions(o))
            fail_if(not math.isfinite(d) or (frame in boundaries and d>.00005),'Invalid neutral or mesh motion')
            motion[n]=max(motion[n],d)
scene.frame_set(1)
rig.animation_data_clear(); neutral()
m=manifest(True); fail_if(m!=req['manifest'],'Rest geometry changed')
verified=verify(m)
bind_action(rig,a,slot); scene.frame_set(1)
if operation=='compose':
    fail_if(verified['weights']!=baseline['weights'],'Skin weights changed')
    bpy.context.preferences.filepaths.save_version=0
    fail_if('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output),'Save failed')
result=dict(rig=verified,action=ACTION,plan=tag,end=t['end'],curves=len(curves),keyframes=len(t['frames']),
    samples=len(samples(t)),metrics=diagnostics(t),segments=t['segments'],
    mesh_motion={n:round(v,6) for n,v in motion.items()})
with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
