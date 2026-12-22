"""Disposable Blender process: reconstruct verified actions; select only the rig and meshes."""
import bpy,json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from animateCharacter import (rig,scene,mode,req,output,report,inspect_clip,create,neutral,fail_if)
from desktopAvatar import clip_names,checked_revisions,FACE_BLEND,glb_data
from faceRig import build_face,inspect_face
from desktopCharacterAnimationEdit import revision_plan
from desktopCharacterMotion import verify_motion_report
from animationCompat import bind_action

operation,_,payload=mode.partition(':')
fail_if(operation not in ('export','face-export','verify-face','advanced-face-export','verify-advanced-face') or req['manifest'] is None,'Wrong export request')
revisions=checked_revisions(json.loads(payload))
names=clip_names(revisions)
facial=operation!='export'
advanced=operation in ('advanced-face-export','verify-advanced-face')
fail_if(facial and len(names)!=6,'Six clips required for face export')

if operation in ('verify-face','verify-advanced-face'):
    face=inspect_face(scene,advanced)
    fail_if(set(a.name for a in bpy.data.actions)!=set(names.values()),'Wrong saved body actions')
    rig.animation_data_clear(); neutral()
    for o in scene.objects:
        if o.type=='MESH' and o.data.shape_keys: o.shape_key_clear()
    baseline=None
    for name,label in names.items():
        p=revision_plan(revisions[name])
        action=bpy.data.actions[label]
        action.name=p['action']
        bind_action(rig,action)
        scene.frame_start=1; scene.frame_end=p['frames'][-1]; scene.frame_set(1)
        checked=inspect_clip(p,single_action=False)
        if baseline is None: baseline=checked['rig']
        verify_motion_report(checked,baseline,p)
        rig.animation_data_clear(); neutral()
    with open(report,'x',encoding='utf-8') as f:
        json.dump(dict(revisions=revisions,clips=list(names.values()),face=face),f,sort_keys=True)
    sys.exit(0)
baseline=inspect_clip(revision_plan(revisions['idle']))['rig']
original=rig.animation_data.action
rig.animation_data_clear(); neutral()
bpy.data.actions.remove(original)

for name,label in names.items():
    p=revision_plan(revisions[name])
    create(p)
    verified=inspect_clip(p,single_action=False)
    verify_motion_report(verified,baseline,p)
    action=rig.animation_data.action
    fail_if(action.name!=p['action'],'Unexpected action name')
    action.name=label
    rig.animation_data_clear(); neutral()

fail_if(set(a.name for a in bpy.data.actions)!=set(names.values()),'Missing exported actions')
bind_action(rig,bpy.data.actions['Idle'])
scene.frame_set(1)
face=build_face(scene,advanced) if facial else None

if facial:
    scene.frame_start=1
    scene.frame_end=revision_plan(revisions['idle'])['frames'][-1]
    dst=Path(output).with_name(FACE_BLEND)
    fail_if(dst.exists(),'Refusing overwrite of face rig')
    scene['athena_face_rig']=2 if advanced else 1
    bpy.context.preferences.filepaths.save_version=0
    fail_if('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=str(dst)),'Face rig save failed')

bpy.ops.object.select_all(action='DESELECT')

for o in scene.objects:
    if o==rig or o.type=='MESH':
        o.select_set(True)

bpy.context.view_layer.objects.active=rig
fail_if(Path(output).exists(),'Refusing overwrite')

status=bpy.ops.export_scene.gltf(
    filepath=output,
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_skins=True,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
    export_morph=facial,
    export_morph_normal=False,
    export_morph_animation=False,
    export_try_sparse_sk=False,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_frame_range=False,
    export_force_sampling=True,
    export_frame_step=1,
    export_anim_slide_to_zero=True,
    export_optimize_animation_size=False,
    export_draco_mesh_compression_enable=False)

fail_if('FINISHED' not in status,'GLB export failed')
if scene.get('athena_fidelity')==1:
    doc,_=glb_data(Path(output).read_bytes())
    fail_if(not doc.get('meshes') or any('COLOR_0' not in prim.get('attributes',{})
            for mesh in doc['meshes'] for prim in mesh['primitives']),
            'Fidelity surface colors absent from GLB')

with open(report,'x',encoding='utf-8') as f:
    result=dict(revisions=revisions,clips=list(names.values()))
    if facial: result['face']=face
    json.dump(result,f,sort_keys=True)