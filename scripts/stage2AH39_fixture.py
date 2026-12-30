import bpy,sys
from pathlib import Path
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.object.armature_add()
rig=bpy.context.object;rig.name='Human.rig'
bpy.ops.object.mode_set(mode='EDIT')
b=rig.data.edit_bones[0];b.name='head';b.head=(0,0,0);b.tail=(0,0,1)
bpy.ops.object.mode_set(mode='OBJECT')
mesh=bpy.data.meshes.new('HumanMesh')
mesh.from_pydata([(1,0,0),(0,1,0),(0,0,1),(1,1,1)],[],[(0,1,2),(1,2,3)]);mesh.update()
body=bpy.data.objects.new('Human',mesh);bpy.context.collection.objects.link(body)
g=body.vertex_groups.new(name='head');g.add(list(range(4)),1,'REPLACE')
mod=body.modifiers.new('Rig','ARMATURE');mod.object=rig
bone=rig.pose.bones['head'];bone.rotation_mode='XYZ'
for f,v in [(1,0),(10,.15),(25,0)]:
 bone.rotation_euler[1]=v;bone.keyframe_insert(data_path='rotation_euler',frame=f)
rig.animation_data.action.name='OriginalMotion';rig.animation_data.action.use_fake_user=True
original=rig.animation_data.action
track=rig.animation_data.nla_tracks.new();track.name='Preserved track'
older=original.copy();older.name='Preserved NLA Action'
strip=track.strips.new('Preserved strip',35,older)
track.mute=True
bpy.context.scene.frame_set(1);bpy.context.scene.frame_end=120
bpy.ops.wm.save_as_mainfile(filepath=str(Path(sys.argv[-1]).resolve()))
