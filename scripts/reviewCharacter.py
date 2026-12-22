"""Bounded CPU still renderer for generated Athena character projects."""
import bpy,hashlib,json,math,sys
from pathlib import Path
from mathutils import Vector
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopCharacterRig import expected_parts,RIG,parents_for
from desktopCharacterReview import DIMS,checked_camera
from desktopCharacterMotion import CLIPS
sys.path.insert(0,str(Path(__file__).resolve().parent))
from fidelityMaterial import payload as fidelity_payload

mode,request,output,report=sys.argv[sys.argv.index('--')+1:]
req=json.loads(Path(request).read_text(encoding='utf-8'))
scene=bpy.context.scene
meshes={o.name:o for o in scene.objects if o.type=='MESH'}
roles=expected_parts(meshes)

def require(ok,message):
    if not ok: raise ValueError(message)

def inspect():
    require(len(bpy.data.scenes)==1 and scene.get('athena_spec_hash')==req['spec_hash'],'Wrong character specification')
    refs={}; parts={}; mats=set(); arms=0; actions=0; cameras=0
    for o in scene.objects:
        require(not o.library and not o.override_library and not o.constraints,'Linked or constrained object')
        if o.type=='MESH':
            require(not o.data.library and o.data.users==1 and not o.data.shape_keys and not o.animation_data and
                8<=len(o.data.vertices)<=10000 and len(o.data.polygons)<=10000 and len(o.data.materials)==1,'Unsupported mesh')
            mat=o.data.materials[0]
            require(mat and not mat.library and mat.use_nodes and
                    (mat.name=='Athena_'+roles[o.name] or mat.name.startswith('AthenaEdit_')),
                    'Unsupported material')
            if scene.get('athena_fidelity')==1: fidelity_payload(o)
            else: require(all(n.type in ('BSDF_PRINCIPLED','OUTPUT_MATERIAL') for n in mat.node_tree.nodes),
                          'External or unsupported shader nodes')
            require(len(o.modifiers)<=1 and all(x.type=='ARMATURE' and x.object and x.object.name==RIG for x in o.modifiers),
                    'Unsupported mesh modifier')
            parts[o.name]=len(o.data.vertices); mats.add(mat.name)
        elif o.type=='EMPTY':
            require(o.name.startswith('Reference_') and o.empty_display_type=='IMAGE' and o.data and
                    o.data.packed_file and o.hide_render and not o.animation_data,'Unexpected reference')
            refs[o.name[len('Reference_'):]]=hashlib.sha256(o.data.packed_file.data).hexdigest()
        elif o.type=='ARMATURE':
            require(o.name==RIG and not o.data.library and bool(parents_for(o.data.bones.keys())),'Unsupported rig')
            arms+=1
            if o.animation_data:
                ad=o.animation_data
                require(ad.action and (ad.action.name in {'AthenaMotion_'+n for n in CLIPS} or
                         (mode=='choreography-fixed' and ad.action.name=='AthenaMotion_Choreography'
                          and isinstance(scene.get('athena_choreography'),str))) and
                        not len(ad.drivers) and not len(ad.nla_tracks),'Unsupported animation')
                actions+=1
        elif o.type=='CAMERA':
            cameras+=1
            require(not o.animation_data,'Unsupported camera animation')
        else: raise ValueError('Unexpected scene object')
    require(cameras==1 and arms<=1 and 1<=len(refs)<=6,'Unsupported scene')
    return dict(spec_hash=req['spec_hash'],parts=parts,references=refs,
        range=[scene.frame_start,scene.frame_end],armatures=arms,actions=actions,materials=len(mats))

def render(m):
    view=req['view']; frame=req['frame']
    require(view in DIMS and type(frame) is int and m['range'][0]<=frame<=m['range'][1],'Wrong view or frame')
    require(not Path(output).exists(),'Refusing overwrite')
    scene.frame_set(frame); deps=bpy.context.evaluated_depsgraph_get()
    names=[n for n in meshes if view!='face' or n.startswith(('Head','Nose','Mouth','Ear.','Eye.','Iris.','Pupil.','Brow.','HairCap','DetailHair.','DetailEarring.'))]
    points=[]
    for n in names:
        ev=meshes[n].evaluated_get(deps)
        points.extend(ev.matrix_world@v.co for v in ev.data.vertices)
    require(points and all(math.isfinite(x) and abs(x)<=10 for p in points for x in p),'Unexpected geometry')
    lo=Vector([min(p[i] for p in points) for i in range(3)])
    hi=Vector([max(p[i] for p in points) for i in range(3)])
    target=(lo+hi)/2; span=hi-lo
    if mode=='fixed':
        target=Vector((0,0,req['fixed_height']*.5))
    elif mode=='matched':
        target=Vector(checked_camera(req['camera'])['center'])
    axis={'front':(0,-1,0),'face':(0,-1,0),'back':(0,1,0),'left':(1,0,0),'right':(-1,0,0)}[view]
    cam=next(o for o in scene.objects if o.type=='CAMERA')
    cam.location=target+Vector(axis)*4
    cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type='ORTHO'; cam.data.sensor_fit='VERTICAL'
    w,h=DIMS[view]; horizontal=span.y if view in ('left','right') else span.x
    cam.data.ortho_scale=(req['fixed_height']*1.9 if mode=='fixed'
                          else max(span.z,horizontal*h/w)*1.18)
    if mode=='matched': cam.data.ortho_scale=checked_camera(req['camera'])['scale']
    cam.data.clip_start=.01; cam.data.clip_end=30; scene.camera=cam
    # Lighting and camera edits exist only in this disposable Blender process.
    world=bpy.data.worlds.new('Athena review world'); scene.world=world
    world.use_nodes=True
    world.node_tree.nodes.get('Background').inputs[0].default_value=(.55,.55,.55,1)
    world.node_tree.nodes.get('Background').inputs[1].default_value=.45
    for i,(offset,power,size) in enumerate((((-2,-3,3),280,3),((2,-1,2),180,3),((0,2,3),200,3))):
        data=bpy.data.lights.new('ReviewLight'+str(i),'AREA')
        data.energy=power; data.shape='DISK'; data.size=size
        light=bpy.data.objects.new(data.name,data); scene.collection.objects.link(light)
        light.location=target+Vector(offset)
        light.rotation_euler=(target-light.location).to_track_quat('-Z','Y').to_euler()
    scene.render.engine='CYCLES'; scene.cycles.device='CPU'
    scene.cycles.samples=8; scene.cycles.use_denoising=False
    scene.cycles.max_bounces=4
    scene.render.threads_mode='FIXED'; scene.render.threads=2
    scene.render.resolution_x=w; scene.render.resolution_y=h; scene.render.resolution_percentage=100
    scene.render.pixel_aspect_x=1; scene.render.pixel_aspect_y=1
    scene.render.film_transparent=True
    scene.render.use_border=False; scene.render.use_compositing=False; scene.render.use_sequencer=False
    scene.render.image_settings.file_format='PNG'; scene.render.image_settings.color_mode='RGBA'
    scene.render.image_settings.color_depth='8'
    scene.view_settings.view_transform='Standard'; scene.view_settings.look='None'
    scene.view_settings.exposure=0; scene.view_settings.gamma=1
    scene.render.filepath=output
    require('FINISHED' in bpy.ops.render.render(write_still=True),'Render failed')
    return dict(scene=m,view=view,frame=frame,dimensions=[w,h])

m=inspect()
if mode=='inspect':
    require(set(req)=={'spec_hash'},'Wrong inspection request')
    result=m
elif mode=='render':
    require(set(req)=={'spec_hash','scene','view','frame'} and m==req['scene'],'Approved scene changed')
    result=render(m)
elif mode=='matched':
    require(set(req)=={'spec_hash','scene','view','frame','camera'} and m==req['scene'],'Approved matched scene changed')
    result=render(m)
    result['camera']=checked_camera(req['camera'])
elif mode=='choreography-fixed':
    require(set(req)=={'spec_hash','view','frame','fixed_height'} and m['actions']==1 and m['armatures']==1
            and scene.objects.get(RIG).animation_data.action.name=='AthenaMotion_Choreography'
            and req['view'] in ('front','back','left','right') and
            type(req['fixed_height']) in (int,float) and 1.39<=req['fixed_height']<=2.21,
            'Wrong verified choreography render request')
    mode='fixed'
    result=render(m)
    result['fixed_height']=req['fixed_height']
elif mode=='fixed':
    require(set(req)=={'spec_hash','scene','view','frame','fixed_height'} and m==req['scene'],
            'Approved fixed scene changed')
    require(req['view'] in ('front','back','left','right') and
            type(req['fixed_height']) in (int,float) and 1.39<=req['fixed_height']<=2.21,
            'Invalid fixed camera height')
    result=render(m)
    result['fixed_height']=req['fixed_height']
else: raise ValueError('Unknown review operation')
with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
