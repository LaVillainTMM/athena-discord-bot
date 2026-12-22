"""Fixed Blender worker for simple local scene tasks; no user code."""
import bpy,sys,json,hashlib,math
from pathlib import Path
from mathutils import Vector
# Keep the worker independent of desktop packages unavailable in Blender Python.
def digest(data):
    return hashlib.sha256(json.dumps(data,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def vec(v):
    return [round(float(x),6) for x in v]
def material(o):
    if not len(o.data.materials): return None
    if len(o.data.materials)!=1 or o.data.materials[0] is None: raise ValueError('Multiple or empty material slots')
    m=o.data.materials[0]
    if not m.use_nodes or m.animation_data or not m.node_tree: raise ValueError('Simple Principled material required')
    nodes=list(m.node_tree.nodes)
    p=[n for n in nodes if n.type=='BSDF_PRINCIPLED']
    if len(nodes)!=2 or len(p)!=1 or sum(n.type=='OUTPUT_MATERIAL' for n in nodes)!=1 or len(m.node_tree.links)!=1:
        raise ValueError('Complex shader')
    p=p[0]
    link=m.node_tree.links[0]
    if link.from_node!=p or link.to_node.type!='OUTPUT_MATERIAL' or link.to_socket.name!='Surface': raise ValueError('Complex shader')
    return vec(p.inputs['Base Color'].default_value)+[round(p.inputs['Roughness'].default_value,6)]
def inventory():
    sc=bpy.context.scene
    if len(bpy.data.scenes)!=1 or bpy.data.libraries or bpy.data.texts or bpy.data.actions or sc.animation_data or (sc.sequence_editor and len(getattr(sc.sequence_editor,"strips_all",getattr(sc.sequence_editor,"sequences_all",())))):
        raise ValueError('Only simple local unanimated scenes')
    if any(i.source not in ('GENERATED','VIEWER') or i.packed_file for i in bpy.data.images):
        raise ValueError('External or packed image assets not supported')
    if len(sc.objects)>60: raise ValueError('Too many objects')
    objects={}
    total=0
    for o in sc.objects:
        if o.type not in ('MESH','CAMERA','LIGHT','EMPTY') or o.parent or o.constraints or o.modifiers or o.animation_data or o.rotation_mode!='XYZ' or o.instance_type!='NONE':
            raise ValueError('Unsupported scene object: '+o.name)
        if o.data and (o.data.animation_data or o.data.users!=1): raise ValueError('Shared or animated object data')
        if any(abs(x)>1e-7 for x in list(o.delta_location)+list(o.delta_rotation_euler)) or any(abs(x-1)>1e-7 for x in o.delta_scale): raise ValueError('Delta transforms unsupported')
        nvert=nface=0;mat=None
        if o.type=='MESH':
            m=o.data
            if m.shape_keys: raise ValueError('Shape keys unsupported')
            nvert,nface=len(m.vertices),len(m.polygons);total+=nvert+nface
            if max(nvert,nface)>100000 or total>250000: raise ValueError('Geometry limit')
            data=[ [vec(v.co) for v in m.vertices], [list(e.vertices) for e in m.edges],
                [[list(p.vertices),p.material_index,p.use_smooth] for p in m.polygons],
                [[uv.name,[vec(d.uv) for d in uv.data]] for uv in m.uv_layers] ]
            mat=material(o)
        elif o.type=='CAMERA':
            d=o.data;data=[d.type,d.lens,d.clip_start,d.clip_end,d.ortho_scale,d.shift_x,d.shift_y]
        elif o.type=='LIGHT':
            d=o.data;data=[d.type,d.energy,vec(d.color),d.shadow_soft_size if hasattr(d,'shadow_soft_size') else 0]
        else: data=[o.empty_display_type,o.empty_display_size]
        objects[o.name]=dict(type=o.type,geometry=digest(data),location=vec(o.location),
            rotation=vec([math.degrees(x) for x in o.rotation_euler]),scale=vec(o.scale),material=mat,
            vertices=nvert,faces=nface)
    return dict(objects=objects,scene=digest([sc.name,sc.frame_start,sc.frame_end,sc.frame_current,
        sc.camera.name if sc.camera else None,sc.render.resolution_x,sc.render.resolution_y,sc.render.resolution_percentage,
        sc.world.name if sc.world else None,sc.render.engine,sc.view_settings.view_transform]))
def save(out):
    if out.exists(): raise ValueError('Output already exists')
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out),check_existing=False)
def edit(s):
    n=s['name'];op=s['op']
    sc=bpy.context.scene
    if op=='ADD':
        if s['primitive']=='CUBE': bpy.ops.mesh.primitive_cube_add(size=2)
        elif s['primitive']=='UV_SPHERE': bpy.ops.mesh.primitive_uv_sphere_add(segments=32,ring_count=16,radius=1)
        elif s['primitive']=='CYLINDER': bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=1,depth=2)
        else: raise ValueError('Primitive')
        o=bpy.context.object;o.name=n
    elif op=='DUPLICATE':
        src=sc.objects[s['source']];o=src.copy();o.data=src.data.copy();sc.collection.objects.link(o);o.name=n
    else:
        o=sc.objects[n]
        if o.type!='MESH': raise ValueError('Mesh required')
        if op=='MOVE': o.location=s['value']
        elif op=='ROTATE': o.rotation_euler=[math.radians(v) for v in s['value']]
        elif op=='SCALE': o.scale=s['value']
        elif op=='COLOR':
            rgb=[int(s['color'][i:i+2],16)/255 for i in (1,3,5)]
            rgba=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in rgb]+[1]
            m=o.data.materials[0].copy() if len(o.data.materials) else bpy.data.materials.new('Athena flat '+n)
            m.use_nodes=True
            m.diffuse_color=rgba;p=next(x for x in m.node_tree.nodes if x.type=='BSDF_PRINCIPLED')
            p.inputs['Base Color'].default_value=rgba;p.inputs['Roughness'].default_value=s['roughness']
            o.data.materials.clear();o.data.materials.append(m)
        else: raise ValueError('Operation')
    if o.name!=n: raise ValueError('Name collision')
    bpy.context.view_layer.update()
def preview(out):
    if out.exists(): raise ValueError('Preview exists')
    sc=bpy.context.scene
    pts=[o.matrix_world@Vector(c) for o in sc.objects if o.type=='MESH' for c in o.bound_box]
    if not pts: raise ValueError('No mesh to render')
    lo=Vector([min(p[i] for p in pts) for i in range(3)])
    hi=Vector([max(p[i] for p in pts) for i in range(3)])
    center=(hi+lo)/2;size=max((hi-lo).length,1)
    # Disposable inspection scene; no camera/light edits are saved.
    for o in list(sc.objects):
        if o.type in ('CAMERA','LIGHT'): bpy.data.objects.remove(o,do_unlink=True)
    bpy.ops.object.camera_add(location=center+Vector((1.6,-2.5,1.5))*size)
    c=bpy.context.object;c.rotation_euler=(center-c.location).to_track_quat('-Z','Y').to_euler()
    c.data.type='ORTHO';c.data.ortho_scale=size*1.3;sc.camera=c
    for offset,power in [((1,-2,3),1600),((-2,-1,1),1000),((1,2,2),900)]:
        bpy.ops.object.light_add(type='AREA',location=center+Vector(offset)*size)
        l=bpy.context.object;l.rotation_euler=(center-l.location).to_track_quat('-Z','Y').to_euler()
        l.data.energy=power*size*size;l.data.shape='DISK';l.data.size=size
    sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=8;sc.cycles.use_denoising=False
    sc.render.resolution_x=640;sc.render.resolution_y=480;sc.render.resolution_percentage=100
    sc.render.use_compositing=False;sc.render.use_sequencer=False;sc.render.use_freestyle=False
    sc.render.use_border=False;sc.render.use_multiview=False;sc.render.film_transparent=False
    sc.use_nodes=False
    sc.render.image_settings.file_format='PNG';sc.render.filepath=str(out)
    bpy.ops.render.render(write_still=True)
def main():
    mode,req,out,report=sys.argv[sys.argv.index('--')+1:]
    out=Path(out);report=Path(report)
    if mode=='build':
        for o in list(bpy.context.scene.objects): bpy.data.objects.remove(o,do_unlink=True)
        result=inventory();save(out)
    else:
        result=inventory()
        if mode=='edit':
            edit(json.loads(Path(req).read_text()));result=inventory();save(out)
        elif mode=='render': preview(out)
        elif mode!='inspect': raise ValueError('Mode')
    report.write_text(json.dumps(result),encoding='utf-8')
if __name__=='__main__': main()
