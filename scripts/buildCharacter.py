"""Fixed Blender adapter. Builds new stylized editable geometry; no model code."""
import bpy,hashlib,json,math,sys
from pathlib import Path
from mathutils import Vector

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopMesh import checked_request,part_roles,COLORS,FIXED,FEATURES
from desktopEditing import linear_color
from desktopFidelityFields import FIELDS as FIDELITY
sys.path.insert(0,str(Path(__file__).resolve().parent))
from fidelityMaterial import attach,payload,colors,strength_key

mode,request,output,report=sys.argv[sys.argv.index('--')+1:]
req=checked_request(json.loads(Path(request).read_text(encoding='utf-8')))
p=req['plan']; H=p['height']; roles=part_roles(p)
f={k:p.get(k,default) for k,(_,_,default) in (FEATURES|FIDELITY).items()}
fidelity=set(FIDELITY)<=set(p)
scene=bpy.context.scene

def make_material(role,color):
    mat=bpy.data.materials.new('Athena_'+role)
    rgba=linear_color(color)
    mat.diffuse_color=rgba
    mat.use_nodes=True
    bsdf=mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value=rgba
    bsdf.inputs['Roughness'].default_value=(f['skin_roughness'] if role=='skin' else
        f['hair_roughness'] if role=='hair' else f['cloth_roughness'] if role in ('top','bottom','shoes')
        else .38 if role=='eyes' else .58) if fidelity else .58
    return mat

def move_to(obj,collection):
    for c in list(obj.users_collection): c.objects.unlink(obj)
    collection.objects.link(obj)

def build():
    if Path(output).exists(): raise ValueError('Refusing overwrite')
    for obj in list(bpy.data.objects): bpy.data.objects.remove(obj,do_unlink=True)
    parts=bpy.data.collections.new('Athena Character - Blockout')
    scene.collection.children.link(parts)
    gallery=bpy.data.collections.new('Verified Reference Gallery')
    scene.collection.children.link(gallery)
    mats={k:make_material(k,v) for k,v in (p|FIXED).items() if k in COLORS or k in FIXED}

    def finish(obj,name):
        obj.name=name
        move_to(obj,parts)
        obj.data.materials.append(mats[roles[name]])
        for face in obj.data.polygons: face.use_smooth=True
        if fidelity: attach(obj,roles[name],f.get(strength_key(roles[name]),0.))
        return obj

    def ball(name,loc,scale,rotation=None):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48 if fidelity else 24,ring_count=24 if fidelity else 12,
            location=tuple(H*x for x in loc))
        obj=bpy.context.object
        obj.scale=tuple(H*x for x in scale)
        if rotation is not None:
            obj.rotation_mode='QUATERNION'; obj.rotation_quaternion=rotation
        bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
        if fidelity and name in ('HairCap','HairBack'):
            for v in obj.data.vertices:
                angle=math.atan2(v.co.y,v.co.x)
                wave=1+f['hair_wave']*math.cos(8*angle+v.co.z/H*12)
                v.co.x*=wave;v.co.y*=wave
            obj.data.update()
        return finish(obj,name)

    def limb(name,a,b,rx,ry,overlap=.014):
        delta=Vector(b)-Vector(a)
        loc=(Vector(a)+Vector(b))*.5
        return ball(name,loc,(rx,ry,delta.length*.5+overlap),delta.to_track_quat('Z','Y'))

    def loft(name,rings):
        n=48 if fidelity else 24; verts=[]; faces=[]
        for z,rx,ry,cy in rings:
            for i in range(n):
                angle=2*math.pi*i/n
                verts.append((H*rx*math.cos(angle),H*(cy+ry*math.sin(angle)),H*z))
        for j in range(len(rings)-1):
            for i in range(n):
                a=j*n+i; b=j*n+(i+1)%n
                faces.append((a,b,b+n,a+n))
        faces.append(tuple(reversed(range(n))))
        faces.append(tuple(range((len(rings)-1)*n,len(rings)*n)))
        mesh=bpy.data.meshes.new(name+'Mesh')
        mesh.from_pydata(verts,[],faces); mesh.update()
        obj=bpy.data.objects.new(name,mesh)
        parts.objects.link(obj)
        return finish(obj,name)

    hh=1/p['heads']; hz=1-hh/2; shoulder=1-hh-.045
    hip=p['legs']; sw=p['shoulders']; hw=p['hips']; depth=p['depth']
    waist=hip+.09; chest=shoulder-.065

    loft('Torso',[(hip+.025,hw*.43,depth*.48,0),(waist,hw*.38*f['waist_width'],depth*.43,0),
        (chest,sw*.46*f['chest_width'],depth*.52*f['chest_depth'],0),(shoulder-.023,sw*.49,depth*.44,0),
        (shoulder+.005,sw*.36,depth*.32,0)])

    ball('Pelvis',(0,0,hip+.012),(hw*.5,depth*.53,.073))
    ball('Neck',(0,0,shoulder+.042),(.034,.032,.055))

    loft('Head',[(1-hh,.024*f['chin_width'],hh*.22*f['face_depth'],-.006),(1-hh+hh*.12,hh*.24*f['jaw_width'],hh*.3*f['face_depth'],-.004),
        (hz-hh*.11,hh*.34*f['cheek_width'],hh*.36*f['face_depth'],0),(hz+hh*.08,hh*.35*f['forehead_width'],hh*.38*f['face_depth'],.004),
        (hz+hh*.29,hh*.30*f['forehead_width'],hh*.33*f['face_depth'],.007),(1-hh*.03,hh*.13,hh*.16,.005),
        (1,hh*.012,hh*.014,.005)])

    face_y=-hh*.35*f['face_depth']
    ball('Nose',(0,face_y-.008,hz-.008),(hh*.067*f['nose_width'],hh*.10*f['nose_depth'],hh*.10*f['nose_height']))
    ball('Mouth',(0,face_y+.004,hz-hh*.21),(hh*.13*f['mouth_width'],.004,hh*.027*f['mouth_height']))

    for side,sign in [('L',1),('R',-1)]:
        x=lambda v:sign*v
        a=(x(sw*.48),0,shoulder-.02)
        b=(x(sw*.48+.075),0,shoulder-.155)
        c=(x(sw*.48+.13),-.006,shoulder-.285)
        d=(x(sw*.48+.156),-.012,shoulder-.345)

        limb('UpperArm.'+side,a,b,.035*f['arm_width'],.035*f['arm_width'],.022)
        limb('Forearm.'+side,b,c,.026*f['arm_width'],.026*f['arm_width'],.013)
        limb('Hand.'+side,c,d,.024,.017,.01)

        a=(x(hw*.25),0,hip)
        b=(x(hw*.27),0,.085+(hip-.085)*.53)
        c=(x(hw*.30),0,.082)

        limb('Thigh.'+side,a,b,.052*f['leg_width'],.049*f['leg_width'],.033)
        limb('Shin.'+side,b,c,.036*f['leg_width'],.033*f['leg_width'],.018)
        ball('Foot.'+side,(c[0],-.039,.043),(.038,.073*f['foot_length'],.043))

        ball('Ear.'+side,(x(hh*.335),0,hz-.004),(hh*.07*f['ear_size'],hh*.08*f['ear_size'],hh*.13*f['ear_size']))

        ex=x(hh*.15*f['eye_spacing']); ez=hz+hh*.045*f['eye_level']
        ball('Eye.'+side,(ex,face_y,ez),(hh*.105*f['eye_width'],hh*.046,hh*.065*f['eye_height']))
        ball('Iris.'+side,(ex,face_y-hh*.041,ez),(hh*.045*f['eye_width']*f['iris_size'],hh*.017,hh*.046*f['eye_height']*f['iris_size']))
        ball('Pupil.'+side,(ex,face_y-hh*.055,ez),(hh*.022*f['eye_width']*f['iris_size'],hh*.009,hh*.025*f['eye_height']*f['iris_size']))
        ball('Brow.'+side,(ex,face_y+.004,ez+hh*.105),(hh*.11*f['brow_width'],.007,hh*.024*f['brow_height']))

    if p['hair_style']!='none':
        ball('HairCap',(0,hh*.075,hz+hh*.23),(hh*.385*f['hair_volume'],hh*.42*f['hair_volume'],hh*.31))

    if p['hair_style']=='long':
        ball('HairBack',(0,hh*.24,shoulder+.014),(hh*.39*f['hair_volume'],hh*.24*f['hair_volume'],hh*.68*f['hair_length']))

    for i,r in enumerate(req['references']):
        path=Path(request).parent/(r['id']+'.jpg')
        if hashlib.sha256(path.read_bytes()).hexdigest()!=r['preview_hash']:
            raise ValueError('Reference preview mismatch')

        img=bpy.data.images.load(str(path),check_existing=False)
        img.name='AthenaReference_'+r['id']
        img.pack(); img.filepath='//'+r['id']+'.jpg'

        obj=bpy.data.objects.new('Reference_'+r['id']+'_'+r['view'],None)
        gallery.objects.link(obj)
        obj.empty_display_type='IMAGE'; obj.data=img
        obj.empty_display_size=H*max(1,img.size[0]/img.size[1])
        obj.location=(H*(1.0+i*.85),0,H*.5)
        obj.rotation_euler=(math.pi/2,0,0)
        obj.hide_render=True

    cam=bpy.data.objects.new('Athena Preview Camera',bpy.data.cameras.new('Athena Preview Camera'))
    scene.collection.objects.link(cam)
    cam.location=(H*.85,-H*2.8,H*1.0)
    cam.rotation_euler=(Vector((0,0,H*.52))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type='ORTHO'; cam.data.ortho_scale=H*1.25; scene.camera=cam

    scene.render.engine='BLENDER_WORKBENCH'
    scene.render.resolution_x=640
    scene.render.resolution_y=800
    scene.render.resolution_percentage=100
    scene.display.shading.color_type='VERTEX' if fidelity else 'MATERIAL'

    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                area.spaces.active.shading.color_type='VERTEX' if fidelity else 'MATERIAL'
                region=area.spaces.active.region_3d
                region.view_location=(0,0,H*.5)
                region.view_distance=H*2
                region.view_rotation=cam.rotation_euler.to_quaternion()

    scene['athena_spec_hash']=req['spec_hash']
    if fidelity:
        scene['athena_fidelity']=1
        scene['athena_surface_strengths']={k:f[k] for k in FIDELITY if k.endswith('_variation')}
    bpy.context.preferences.filepaths.save_version=0

    if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output):
        raise RuntimeError('Character save failed')

def inspect():
    if (scene.get('athena_spec_hash')!=req['spec_hash'] or bool(scene.get('athena_fidelity'))!=fidelity):
        raise ValueError('Wrong specification')

    meshes=[o for o in scene.objects if o.type=='MESH']

    if {o.name for o in meshes}!=set(roles) or any(o.type not in ('MESH','EMPTY','CAMERA') for o in scene.objects):
        raise ValueError('Unexpected scene objects')

    parts={}; points=[]

    for obj in meshes:
        if obj.library or obj.data.library or len(obj.data.materials)!=1 or obj.data.materials[0].name!='Athena_'+roles[obj.name]:
            raise ValueError('Wrong mesh material')

        coords=[tuple(round(float(x),6) for x in obj.matrix_world@v.co) for v in obj.data.vertices]
        points.extend(coords)
        topology=[tuple(f.vertices) for f in obj.data.polygons]
        surface=[]
        if fidelity:
            surface=payload(obj)
            expected=list(colors(obj,roles[obj.name],f.get(strength_key(roles[obj.name]),0.)))
            if any(abs(a-b)>2e-6 for row,want in zip(surface[1],expected) for a,b in zip(row,want)):
                raise ValueError('Reopened surface colors differ')
        digest=hashlib.sha256(json.dumps([coords,topology,surface] if fidelity else [coords,topology]).encode()).hexdigest()

        parts[obj.name]=dict(role=roles[obj.name],vertices=len(coords),faces=len(topology),digest=digest)

    materials={}
    for k in (*COLORS,*FIXED):
        mat=bpy.data.materials.get('Athena_'+k)
        rgba=list(mat.diffuse_color)
        if any(abs(x-y)>1e-5 for x,y in zip(rgba,mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value)):
            raise ValueError('Wrong shader')
        materials[k]=[round(x,6) for x in rgba]

    refs={}
    for r in req['references']:
        obj=scene.objects.get('Reference_'+r['id']+'_'+r['view'])
        img=obj.data if obj and obj.type=='EMPTY' else None
        if img is None or not img.packed_file or not obj.hide_render:
            raise ValueError('Unpacked reference')
        refs[r['id']]=hashlib.sha256(img.packed_file.data).hexdigest()

    bounds=[[round(f(v[i] for v in points),6) for i in range(3)] for f in (min,max)]

    return dict(spec_hash=req['spec_hash'],parts=parts,colors=materials,references=refs,bounds=bounds)

if mode=='build': build()
elif mode!='verify': raise ValueError('Unknown operation')

with open(report,'x',encoding='utf-8') as stream:
    json.dump(inspect(),stream,sort_keys=True)
