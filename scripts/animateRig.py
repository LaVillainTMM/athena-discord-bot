# Fixed Blender adapter; no model-generated executable code.
import bpy
import json
import math
import sys
import uuid
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopRigging import checked_spec, frames, AXES, name_ok

mode,request,output,report=sys.argv[sys.argv.index('--')+1:]
scene=bpy.context.scene


def local_rig(obj):
    return (obj is not None and obj.type=='ARMATURE'
            and not obj.library and not obj.override_library
            and not obj.data.library and not obj.data.override_library
            and obj.data.users==1)


def eligible(bone):
    return (not bone.constraints and bone.rotation_mode in ('XYZ','QUATERNION')
            and name_ok(bone.name))


def write(data):
    with open(report,'x',encoding='utf-8') as f:
        json.dump(data,f,ensure_ascii=True)


if mode=='inspect':
    rigs=[]
    total=0
    for obj in scene.objects:
        if obj.type!='ARMATURE':
            continue
        total+=1
        if len(rigs)>=12 or not name_ok(obj.name):
            continue
        ready=bool(local_rig(obj) and obj.animation_data is None)
        bones=[]
        for bone in obj.pose.bones:
            if len(bones)>=24:
                break
            if name_ok(bone.name):
                bones.append({'name':bone.name,'ready':bool(ready and eligible(bone)),
                              'axes':[a for i,a in enumerate(AXES)
                                      if not bone.lock_rotation[i]]})
        rigs.append({'name':obj.name,'ready':ready,'boneCount':len(obj.pose.bones),
                     'bones':bones})
    write({'rigCount':total,'rigs':rigs,'range':[scene.frame_start,scene.frame_end]})
elif mode in ('animate','verify'):
    spec=checked_spec(json.loads(Path(request).read_text(encoding='utf-8')))
    obj=scene.objects.get(spec['armature'])
    if not local_rig(obj):
        raise ValueError('Requires a local single-user armature')
    bone=obj.pose.bones.get(spec['bone'])
    axis=AXES.index(spec['axis'])
    if bone is None or not eligible(bone) or bone.lock_rotation[axis]:
        raise ValueError('Bone is constrained, locked or unsupported')
    times=frames(spec)
    if times[0]<scene.frame_start or times[-1]>scene.frame_end:
        raise ValueError('Requested frames outside scene range')
    if mode=='animate':
        if obj.animation_data is not None:
            raise ValueError('Existing rig animation is protected')
        if Path(output).exists() or Path(output).resolve()==Path(bpy.data.filepath).resolve():
            raise ValueError('Refusing overwrite')
        if bone.rotation_mode=='QUATERNION':
            base=bone.rotation_quaternion.to_euler('XYZ')
        else:
            base=bone.rotation_euler.copy()
        bone.rotation_mode='XYZ'
        for i,frame in enumerate(times):
            pose=base.copy()
            if i==1:
                pose[axis]+=math.radians(spec['angle'])
            bone.rotation_euler=pose
            if not bone.keyframe_insert(data_path='rotation_euler',frame=frame,
                                        group=bone.name):
                raise RuntimeError('Keyframe insertion failed')
        obj.animation_data.action.name='AthenaPose_'+uuid.uuid4().hex[:16]
    if (bone.rotation_mode!='XYZ' or obj.animation_data is None
            or obj.animation_data.action is None):
        raise ValueError('Missing pose action')
    values=[]
    for frame in times:
        scene.frame_set(frame)
        values.append(list(bone.rotation_euler))
    scene.frame_set(times[0])
    if mode=='animate':
        bpy.context.preferences.filepaths.save_version=0
        if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(
                filepath=output,relative_remap=True):
            raise RuntimeError('Save failed')
    write({'spec':spec,'frames':times,'samples':values,
           'action':obj.animation_data.action.name})
else:
    raise ValueError('Unknown operation')