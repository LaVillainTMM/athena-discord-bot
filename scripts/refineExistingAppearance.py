"""Material-only changes; camera and lighting are disposable preview state."""
import bpy,json,sys,math,hashlib
from pathlib import Path
from mathutils import Vector
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parent))
from continueExistingRig import snapshot,check_manifest
from desktopExistingAppearance import role_for,NODE,FACTORS,BLENDS
from desktopExistingRig import CLIPS,PREFIX
from desktopEditing import linear_color
from animationCompat import object_slot,curves_for_action

mode,request,output,report=sys.argv[sys.argv.index('--')+1:]
req=json.loads(Path(request).read_text(encoding='utf-8'))
scene=bpy.context.scene
def require(ok,msg):
    if not ok:raise ValueError(msg)
def digest(v):return hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()
def link_rows(mat):
    return sorted([l.from_node.name,l.from_socket.identifier,l.to_node.name,l.to_socket.identifier]
                  for l in mat.node_tree.links) if mat.node_tree else []

def graphs():
    return {m.name:digest(link_rows(m)) for m in bpy.data.materials}

COLOR_NODES={'MIX_RGB','MIX','VALTORGB','HUE_SAT','RGB','VALUE','GAMMA',
             'BRIGHTCONTRAST','INVERT','RGBTOBW','REROUTE'}

def trace_color(root_socket):
    """Follow only bounded upstream color links; stop at image inputs."""
    seen=set(); visiting=set(); nodes=set(); images=set(); color_images=set(); edges=0
    def walk(socket,depth):
        nonlocal edges
        node=socket.node
        key=(node.name,socket.identifier)
        if key in visiting:raise ValueError('Cyclic color graph')
        if key in seen:return
        if depth>12 or len(seen)>=48:raise ValueError('Color graph exceeds inspection budget')
        seen.add(key);visiting.add(key)
        nodes.add((node.name,node.type,socket.identifier))
        if node.mute:raise ValueError('Muted color node')
        if node.type=='TEX_IMAGE':
            if not node.image or socket.name not in ('Color','Alpha'):
                raise ValueError('Unsupported image output')
            image=node.image
            if image.source=='FILE' and not image.packed_file:
                require(
                    Path(bpy.path.abspath(
                        image.filepath,library=image.library
                    )).is_file(),
                    'Missing original image texture'
                )
            images.add(image.name)
            if socket.name=='Color':color_images.add(node.image.name)
        elif node.type in COLOR_NODES:
            for inp in node.inputs:
                for link in inp.links:
                    edges+=1
                    if edges>96 or not link.is_valid or link.is_muted:
                        raise ValueError('Unsupported or excessive color links')
                    walk(link.from_socket,depth+1)
        else:raise ValueError('Unsupported upstream node: '+node.type)
        visiting.remove(key)
    walk(root_socket,0)
    if len(images)!=1 or color_images!=images:
        raise ValueError('Expected one identifiable base-color image')
    return dict(images=sorted(images),nodes=[list(n) for n in sorted(nodes)])

def inspect():
    scene.frame_set(scene.frame_start)
    rig,bound,m=snapshot()
    ad=rig.animation_data
    require(ad and ad.action and ad.action.name==PREFIX+'idle' and not ad.drivers and not ad.nla_tracks,
            'Expected the verified existing-rig idle action')
    actions={}
    for clip in CLIPS:
        a=bpy.data.actions.get(PREFIX+clip)
        require(a and a.use_fake_user,'Missing verified action: '+clip)
        curves=curves_for_action(a,object_slot(a))
        actions[a.name]=digest(sorted((c.data_path,c.array_index,c.mute,
             [(list(k.co),k.interpolation) for k in c.keyframe_points]) for c in curves))
    targets=[]; channels=[]
    bound_names={o.name for o in bound}
    for mat in bpy.data.materials:
        if not mat.node_tree or mat.library or mat.override_library:continue
        users=[o.name for o in scene.objects if o.type=='MESH' and any(s.material==mat for s in o.material_slots)]
        if not users or not set(users)<=bound_names:continue
        ns=mat.node_tree.nodes
        shaders=[n for n in ns if n.type=='BSDF_PRINCIPLED']
        if len(shaders)!=1 or NODE in ns:continue
        shader=shaders[0]; links=shader.inputs['Base Color'].links
        label=mat.name+' | '+(', '.join(l.from_node.type+': '+l.from_node.name for l in links) or 'unlinked')
        if len(links)!=1:
            channels.append(label+' | held: no single color source');continue
        link=links[0]
        try:
            if not link.is_valid or link.is_muted or link.from_socket.type!='RGBA':
                raise ValueError('Unsupported base-color connection')
            trace=trace_color(link.from_socket)
            role=role_for(mat.name,users,trace['images'])
            if not role:raise ValueError('No unambiguous character part')
            original=link_rows(mat)
            if len(original)>128:raise ValueError('Material link budget exceeded')
        except ValueError as e:
            channels.append(label+' | held: '+str(e));continue
        channels.append(label+' | '+role+' | '+', '.join(trace['images']))
        targets.append(dict(role=role,material=mat.name,shader=shader.name,
            node=link.from_node.name,socket=link.from_socket.identifier,
            trace=trace,links=original))
    return rig,bound,m,dict(actions=actions,links=graphs(),targets=sorted(targets,key=lambda t:t['material']),channels=sorted(channels))

def unchanged(m,original,edited=False):
    m=json.loads(json.dumps(m))
    expected=json.loads(json.dumps(original))
    if edited:expected['static']['materials']=m['static']['materials']
    check_manifest(m,expected)

def material(row,edit=False):
    require(row['role'] in FACTORS and row['factor']==FACTORS[row['role']],'Unexpected tint strength')
    mat=bpy.data.materials[row['material']]; ns=mat.node_tree.nodes; links=mat.node_tree.links
    base=ns[row['shader']].inputs['Base Color']
    src=next(s for s in ns[row['node']].outputs if s.identifier==row['socket'])
    rgba=linear_color(row['color'])
    require(trace_color(src)==row['trace'],'Original upstream color graph changed')
    original=row['links']
    prior=[row['node'],row['socket'],row['shader'],base.identifier]
    require(original.count(prior)==1,'Original shader link missing')
    if edit:
        require(link_rows(mat)==original,'Original material connections changed')
        require(NODE not in ns and len(base.links)==1 and base.links[0].from_socket==src,'Source shader changed')
        tint=ns.new('ShaderNodeMixRGB');tint.name=NODE;tint.label='Athena reference color - editable'
        tint.blend_type=BLENDS[row['role']];tint.inputs[0].default_value=row['factor']
        tint.inputs[2].default_value=rgba
        tint.location=ns[row['shader']].location+Vector((-230,180))
        links.remove(base.links[0]);links.new(src,tint.inputs[1]);links.new(tint.outputs[0],base)
    tint=ns.get(NODE)
    require(tint and tint.type=='MIX_RGB' and tint.blend_type==BLENDS[row['role']],'Missing editable tint node')
    require(abs(tint.inputs[0].default_value-row['factor'])<1e-5 and
            all(abs(a-b)<1e-5 for a,b in zip(tint.inputs[2].default_value,rgba)),'Tint value changed')
    require(len(tint.inputs[1].links)==1 and tint.inputs[1].links[0].from_socket==src and
            len(base.links)==1 and base.links[0].from_node==tint,'Texture connection changed')
    expected=[l for l in original if l!=prior]
    expected.extend([[row['node'],row['socket'],tint.name,tint.inputs[1].identifier],
                     [tint.name,tint.outputs[0].identifier,row['shader'],base.identifier]])
    require(link_rows(mat)==sorted(expected),'Non-target material connection changed')

def render(rig,bound,camera=None):
    visible=[o for o in bound if not o.hide_render]
    require(visible,'No renderable character meshes')
    deps=bpy.context.evaluated_depsgraph_get()
    points=[o.matrix_world@Vector(v) for item in visible for o in [item.evaluated_get(deps)] for v in o.bound_box]
    lo=Vector([min(v[i] for v in points) for i in range(3)])
    hi=Vector([max(v[i] for v in points) for i in range(3)])
    if camera is None:
        center=(lo+hi)/2;span=max(hi-lo);direction=rig.matrix_world.to_3x3()@Vector((0,-1,0))
        direction.normalize()
        require(math.isfinite(span) and span>0,'Invalid preview geometry')
        camera=dict(center=list(center),direction=list(direction),span=span)
    center=Vector(camera['center']);direction=Vector(camera['direction']);span=camera['span']
    for o in scene.objects:
        if o not in visible:o.hide_render=True
    camdata=bpy.data.cameras.new('AthenaPreviewCamera');cam=bpy.data.objects.new('AthenaPreviewCamera',camdata)
    scene.collection.objects.link(cam);cam.location=center+direction*span*3
    cam.rotation_euler=(center-cam.location).to_track_quat('-Z','Y').to_euler()
    camdata.type='ORTHO';camdata.ortho_scale=span*1.55;camdata.clip_start=span*.001;camdata.clip_end=span*20
    scene.camera=cam
    scene.world=bpy.data.worlds.new('AthenaPreviewWorld');scene.world.use_nodes=True
    scene.world.node_tree.nodes.get('Background').inputs[0].default_value=(.5,.5,.5,1)
    scene.world.node_tree.nodes.get('Background').inputs[1].default_value=.5
    for i,offset in enumerate(((-1,-2,2),(1,-1,1),(0,2,2))):
        light=bpy.data.lights.new('AthenaPreviewLight'+str(i),'AREA');light.energy=90*span*span
        light.size=span;obj=bpy.data.objects.new(light.name,light);scene.collection.objects.link(obj)
        obj.location=center+Vector(offset)*span;obj.rotation_euler=(center-obj.location).to_track_quat('-Z','Y').to_euler()
    scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=16
    scene.cycles.seed=0
    scene.cycles.use_animated_seed=False
    scene.cycles.use_adaptive_sampling=False
    scene.cycles.use_denoising=False;scene.render.threads_mode='FIXED';scene.render.threads=2
    scene.render.resolution_x=384;scene.render.resolution_y=512;scene.render.resolution_percentage=100
    scene.render.film_transparent=True;scene.render.use_border=False
    scene.render.use_compositing=False;scene.render.use_sequencer=False
    scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA'
    scene.render.filepath=output
    require(not Path(output).exists(),'Refusing preview overwrite')
    require('FINISHED' in bpy.ops.render.render(write_still=True),'Render failed')
    return camera

try:
    rig,bound,m,inv=inspect()
    unchanged(m,req['manifest'],mode=='after')
    if mode=='inspect':result=inv
    elif mode in ('before','edit'):
        require(inv==req['inventory'],'Approved material or action inventory changed')
        if mode=='before':result={'camera':render(rig,bound)}
        else:
            for row in req['plan']:
                require({k:v for k,v in row.items() if k not in ('color','factor')} in inv['targets'],'Unknown material target')
                material(row,True)
            _,_,new,newinv=inspect()
            unchanged(new,req['manifest'],True)
            require(newinv['actions']==inv['actions'],'Animation data changed')
            require({k:v for k,v in newinv['links'].items() if k not in {r['material'] for r in req['plan']}}==
                    {k:v for k,v in inv['links'].items() if k not in {r['material'] for r in req['plan']}},'Unapproved shader link changed')
            for row in req['plan']:material(row)
            require(not Path(output).exists() and Path(output).resolve()!=Path(bpy.data.filepath).resolve(),'Refusing overwrite')
            for screen in bpy.data.screens:
                for area in screen.areas:
                    if area.type=='VIEW_3D':
                        area.spaces.active.shading.type='MATERIAL'
            bpy.context.preferences.filepaths.save_version=0
            require('FINISHED' in bpy.ops.wm.save_as_mainfile(filepath=output,relative_remap=True),'Save failed')
            result=dict(appearance=newinv,materials=new['static']['materials'])
    elif mode=='after':
        require(inv==req['result']['appearance'] and m['static']['materials']==req['result']['materials'],
                'Reopened material graph or animation changed')
        for row in req['plan']:material(row)
        views=[
            area.spaces.active.shading.type
            for screen in bpy.data.screens
            for area in screen.areas
            if area.type=='VIEW_3D'
        ]
        render(rig,bound,req['camera'])
        result={
            'verified':True,
            'viewport':'Material Preview'
            if views and all(v=='MATERIAL' for v in views)
            else 'Use Z then Material Preview'
        }
    else:raise ValueError('Unknown appearance operation')
except Exception as e:
    result={'error':str(e)[:220] if isinstance(e,ValueError) else type(e).__name__}
with open(report,'x',encoding='utf-8') as f:json.dump(result,f,sort_keys=True)
