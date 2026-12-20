"""Disposable Blender process: reconstruct verified actions; select only the rig and meshes."""
import bpy,json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from animateCharacter import (rig,scene,mode,req,output,report,inspect_clip,create,neutral,fail_if)
from desktopAvatar import clip_names,checked_revisions
from desktopCharacterAnimationEdit import revision_plan
from desktopCharacterMotion import verify_motion_report

fail_if(not mode.startswith('export:') or req['manifest'] is None,'Wrong export request')
revisions=checked_revisions(json.loads(mode[7:]))
names=clip_names(revisions)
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
rig.animation_data_create().action=bpy.data.actions['Idle']
scene.frame_set(1)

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
    export_morph=False,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_frame_range=False,
    export_force_sampling=True,
    export_frame_step=1,
    export_anim_slide_to_zero=True,
    export_optimize_animation_size=False,
    export_draco_mesh_compression_enable=False)

fail_if('FINISHED' not in status,'GLB export failed')

with open(report,'x',encoding='utf-8') as f:
    json.dump(dict(revisions=revisions,clips=list(names.values())),f,sort_keys=True)