"""Quick real-Blender test of the same action access/binding used in production.
Runs only on a new factory scene, without saving any project.
"""
import bpy,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from animationCompat import bound_curves,bind_action

obj=bpy.data.objects.new('Athena_Compatibility_Probe',None)
bpy.context.scene.collection.objects.link(obj)
for frame,x in ((1,0),(3,.25),(5,0)):
    obj.location.x=x
    if not obj.keyframe_insert(data_path='location',frame=frame,group='Probe'):
        raise RuntimeError('Probe key insertion failed')
action=obj.animation_data.action
action.use_fake_user=True
slot=getattr(obj.animation_data,'action_slot',None)
curves=list(bound_curves(obj,action))
if len(curves)!=3 or {c.array_index for c in curves}!={0,1,2}:
    raise ValueError('Wrong probe curves')
for curve in curves:
    for key in curve.keyframe_points: key.interpolation='LINEAR'
    curve.update()
obj.animation_data_clear()
bind_action(obj,action,slot)
for frame,x in ((1,0),(2,.125),(3,.25),(4,.125),(5,0)):
    bpy.context.scene.frame_set(frame)
    if abs(obj.location.x-x)>1e-5: raise ValueError('Probe animation or slot restoration failed')
print('SUCCESS: Blender '+bpy.app.version_string+' action binding and interpolation verified.',flush=True)
