"""Render eight fixed-camera poses in an isolated CPU Blender process."""
import bpy,json,sys
from pathlib import Path
from mathutils import Vector

sys.path.insert(0,str(Path(__file__).resolve().parent))

from animateCharacter import rig,scene,mode,req,output,report,inspect_clip,fail_if,H
from desktopCharacterAnimationEdit import checked_revision,revision_plan
from desktopCharacterMotion import verify_motion_report
from desktopAvatarSprites import frame_times,CELL

fail_if(not mode.startswith('sprites:') or req['manifest'] is None,'Wrong sprite request')

r=checked_revision(json.loads(mode[8:]))
p=revision_plan(r)
data=inspect_clip(p)

verify_motion_report(data,data['rig'],p)

frames,_=frame_times(r)

folder=Path(output)
folder.mkdir(exist_ok=False)

target=Vector((0,0,H*.50))

cam=next(o for o in scene.objects if o.type=='CAMERA')

cam.location=target+Vector(
    (3,-4,.25) if r['name']=='walking' else (0,-4,0))

cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type='ORTHO'
cam.data.sensor_fit='VERTICAL'
cam.data.ortho_scale=H*1.55
scene.camera=cam

world=bpy.data.worlds.new('Athena sprite world')
scene.world=world
world.use_nodes=True

world.node_tree.nodes.get('Background').inputs[0].default_value=(.55,.55,.55,1)
world.node_tree.nodes.get('Background').inputs[1].default_value=.5

for i,(offset,power) in enumerate((
    ((-2,-3,3),250),
    ((2,-1,2),180),
    ((0,2,3),200))):

    light=bpy.data.lights.new('SpriteLight'+str(i),'AREA')
    light.energy=power
    light.shape='DISK'
    light.size=3

    obj=bpy.data.objects.new(light.name,light)
    scene.collection.objects.link(obj)

    obj.location=target+Vector(offset)
    obj.rotation_euler=(target-obj.location).to_track_quat('-Z','Y').to_euler()

scene.render.engine='CYCLES'
scene.cycles.device='CPU'
scene.cycles.samples=4
scene.cycles.use_denoising=False
scene.cycles.max_bounces=3

scene.render.threads_mode='FIXED'
scene.render.threads=2

scene.render.resolution_x,scene.render.resolution_y=CELL
scene.render.resolution_percentage=100

scene.render.pixel_aspect_x=scene.render.pixel_aspect_y=1
scene.render.film_transparent=True
scene.render.use_border=False
scene.render.use_compositing=False
scene.render.use_sequencer=False

scene.render.image_settings.file_format='PNG'
scene.render.image_settings.color_mode='RGBA'
scene.render.image_settings.color_depth='8'

scene.view_settings.view_transform='Standard'
scene.view_settings.look='None'
scene.view_settings.exposure=0
scene.view_settings.gamma=1

for i,frame in enumerate(frames):
    scene.frame_set(frame)
    scene.render.filepath=str(folder/('%02d.png'%i))

    fail_if(
        'FINISHED' not in bpy.ops.render.render(write_still=True),
        'Sprite render failed')

with open(report,'x',encoding='utf-8') as f:
    json.dump(dict(frames=frames,size=list(CELL)),f)