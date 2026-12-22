"""Fixed multi-bone clip adapter. No generated Python or external assets."""
import bpy,json,math,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from rigCharacter import (mode,req,scene,meshes,report,output,RIG,H,manifest,verify,
                          fail_if,positions,movement)
from desktopCharacterMotion import clip_plan,sample_frames,FPS,verify_clip
from animationCompat import bound_curves,bind_action

rig=scene.objects.get(RIG)
fail_if(not rig or rig.type!='ARMATURE','Select the verified Athena rig')

def neutral():
    for b in rig.pose.bones:
        b.location=(0,0,0); b.rotation_euler=(0,0,0); b.scale=(1,1,1)
    bpy.context.view_layer.update()

def initial():
    fail_if(rig.animation_data is not None or len(bpy.data.actions)!=0,
            'Existing animation protected; select the neutral Stage 2AH6E file')
    m=manifest(True)
    return verify(m)

def create(p):
    fail_if(Path(output).exists(),'Refusing overwrite')
    scene.render.fps=FPS; scene.render.fps_base=1
    scene.frame_start=1; scene.frame_end=p['frames'][-1]
    for n,poses in p['tracks'].items():
        bone=rig.pose.bones[n]
        fail_if(any(bone.lock_rotation),'Locked rotation')
        for frame,pose in zip(p['frames'],poses):
            bone.rotation_euler=pose
            fail_if(not bone.keyframe_insert(data_path='rotation_euler',frame=frame,group=n),
                    'Keyframe insertion failed')
    ad=rig.animation_data; action=ad.action
    action.name=p['action']; action.use_fake_user=True
    for f in bound_curves(rig,action):
        for k in f.keyframe_points: k.interpolation='LINEAR'
        f.update()
    scene.frame_set(1)

def inspect_clip(p,single_action=True):
    ad=rig.animation_data
    fail_if(not ad or not ad.action or len(ad.nla_tracks) or len(ad.drivers),
            'Missing action or unsupported animation layers')
    a=ad.action
    fail_if(a.name!=p['action'] or not a.use_fake_user or (single_action and len(bpy.data.actions)!=1) or
            scene.render.fps!=FPS or scene.render.fps_base!=1 or
            scene.frame_start!=1 or scene.frame_end!=p['frames'][-1],
            'Wrong animation timing or action')
    expected={(rig.pose.bones[n].path_from_id('rotation_euler'),i):(n,i)
              for n in p['tracks'] for i in range(3)}
    slot=getattr(ad,'action_slot',None)
    curves=list(bound_curves(rig,a))
    fail_if(len(curves)!=len(expected) or {(f.data_path,f.array_index) for f in curves}!=set(expected),
            'Unexpected animation curves')
    for f in curves:
        n,i=expected[(f.data_path,f.array_index)]
        fail_if(f.mute or len(f.modifiers) or len(f.keyframe_points)!=5,'Modified animation curve')
        for k,t,pose in zip(f.keyframe_points,p['frames'],p['tracks'][n]):
            fail_if(k.interpolation!='LINEAR' or abs(k.co.x-t)>1e-5 or
                    abs(k.co.y-pose[i])>1e-5,'Incorrect keyframe')
    scene.frame_set(1)
    rest={n:positions(o) for n,o in meshes.items()}
    motion={n:0 for n in meshes}; samples={n:[] for n in p['tracks']}
    for frame in sample_frames(p):
        scene.frame_set(frame)
        for n,b in rig.pose.bones.items():
            fail_if(b.location.length>1e-6 or max(abs(x-1) for x in b.scale)>1e-6,
                    'Unexpected bone translation or scale')
            if n in samples: samples[n].append([round(float(x),7) for x in b.rotation_euler])
            else: fail_if(b.rotation_euler.to_quaternion().angle>1e-6,'Unexpected animated bone')
        if p['name']=='greeting' and frame in p['frames'][1:-1]:
            shoulder=rig.pose.bones['upper_arm.L'].head
            hand=rig.pose.bones['hand.L'].tail
            fail_if(hand.z<=shoulder.z+.04*H or hand.x<=shoulder.x+.04*H,
                    'Greeting hand failed raised lateral pose')
        for n,o in meshes.items():
            d=movement(rest[n],positions(o))
            if frame==p['frames'][-1]: fail_if(d>.00005,'Loop endpoints differ')
            motion[n]=max(motion[n],d)
    scene.frame_set(1)
    # Remove only the newly created, verified action binding in memory.
    # The Action datablock survives because it has a fake user.
    rig.animation_data_clear()
    neutral()
    m=manifest(True)
    fail_if(req['manifest'] is not None and m!=req['manifest'],'Rest geometry or references changed')
    verified=verify(m)
    bind_action(rig,a,slot)
    scene.frame_set(1)
    return dict(rig=verified,action=a.name,fps=FPS,frames=p['frames'],
        samples=samples,mesh_motion={n:round(v,6) for n,v in motion.items()},curves=len(curves))

if __name__=='__main__':
    if mode=='inspect':
        result=initial()
    else:
        operation,_,name=mode.partition('_')
        p=clip_plan(name)
        if operation=='create':
            baseline=initial()
            fail_if(baseline['manifest']!=req['manifest'],'Approved rig differs')
            create(p)
        elif operation!='verify': raise ValueError('Unknown motion operation')
        result=inspect_clip(p)
        verify_clip(result,baseline if operation=='create' else result['rig'],name)
        if operation=='create':
            bpy.context.preferences.filepaths.save_version=0
            fail_if('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output),'Save failed')
    with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
