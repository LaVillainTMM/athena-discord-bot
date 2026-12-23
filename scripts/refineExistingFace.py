"""Surface-bound face paint and conservative existing static face shape values."""
import bpy,sys,json,math,hashlib,re
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parent))

from continueExistingRig import snapshot,check_manifest
from desktopExistingRig import CLIPS,PREFIX
from animationCompat import object_slot,curves_for_action
from desktopEditing import linear_color

mode,q,output,report=sys.argv[sys.argv.index('--')+1:]
r=json.loads(Path(q).read_text(encoding='utf-8'))
scene=bpy.context.scene

MASK='AthenaFace_CheekMask'
TINT='AthenaFace_CheekTint'
ATTR='AthenaFace_MaskInput'
COLOR='#9E302A'

MORPHS={
    'nose-narrow':'nose',
    'nose-scale-horiz-decr':'nose',
    'lips-full':'lips',
    'lip-fullness':'lips',
    'cheekbones-high':'cheeks',
    'cheekbone-high':'cheeks',
    'jaw-narrow':'jaw'
}

def require(ok,msg):
    if not ok:
        raise ValueError(msg)

def digest(v):
    return hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()

def rv(v):
    return [round(float(x),6) for x in v]

def action_state():
    result={}
    for clip in CLIPS:
        a=bpy.data.actions.get(PREFIX+clip)
        require(a and a.use_fake_user,'Existing motion clip missing')
        result[a.name]=digest(sorted(
            (c.data_path,c.array_index,c.mute,
             [(list(k.co),k.interpolation) for k in c.keyframe_points])
            for c in curves_for_action(a,object_slot(a))
        ))
    return result

def graph_state():
    return {
        m.name:digest(sorted(
            (l.from_node.name,l.from_socket.identifier,
             l.to_node.name,l.to_socket.identifier)
            for l in m.node_tree.links
        ))
        for m in bpy.data.materials if m.node_tree
    }

def values(bound):
    return {
        o.name:{
            k.name:round(float(k.value),6)
            for k in o.data.shape_keys.key_blocks
        }
        for o in bound if o.data.shape_keys
    }

def base():
    scene.frame_set(scene.frame_start)
    rig,bound,m=snapshot()
    require(
        rig.animation_data and rig.animation_data.action
        and rig.animation_data.action.name==PREFIX+'idle',
        'Expected verified idle action'
    )

    g=r['prior']
    ob=bpy.data.objects.get(g['name'])

    require(
        ob in bound
        and len(ob.data.vertices)==g['vertices']
        and len(ob.data.polygons)==g['faces'],
        'Prior jewelry missing'
    )

    require(
        digest([
            [rv(v.co) for v in ob.data.vertices],
            [(list(p.vertices),p.material_index) for p in ob.data.polygons]
        ])==g['digest'],
        'Prior jewelry changed'
    )

    body=next((
        o for o in bound
        if o.name.lower()=='human' and not o.hide_render
    ),None)

    require(
        body and body.data.users==1
        and len(body.data.vertices)<=200000,
        'Visible locally owned Human mesh required'
    )
    return rig,bound,body,m

def landmarks(rig,body,m):
    head=rig.data.bones[m['controls']['head']['name']]
    desc={head.name,*[x.name for x in head.children_recursive]}

    aliases={
        'L':('eye.l','eyeball.l','eye_l','eye-left','l_eye','eyeleft'),
        'R':('eye.r','eyeball.r','eye_r','eye-right','r_eye','eyeright')
    }

    eyes=[]
    for side in ('L','R'):
        matches=[
            b for b in rig.data.bones
            if b.name.lower() in aliases[side] and b.name in desc
        ]
        require(len(matches)==1,'Unambiguous left and right eye bones required')
        eyes.append(matches[0])

    a,b=[rig.matrix_world@e.head_local for e in eyes]
    center=(a+b)/2
    d=(a-b).length

    pts=[body.matrix_world@Vector(x) for x in body.bound_box]
    height=max(v.z for v in pts)-min(v.z for v in pts)

    require(
        height>0 and height*.015<=d<=height*.09,
        'Eye spacing outside supported human scale'
    )

    side=(a-b).normalized()
    up0=(rig.matrix_world.to_3x3()@Vector((0,0,1))).normalized()

    require(abs(side.dot(up0))<.25,'Eye anchors not horizontally aligned')

    up=(up0-side*side.dot(up0)).normalized()
    front=side.cross(up).normalized()
    expected=(rig.matrix_world.to_3x3()@Vector((0,-1,0))).normalized()

    if front.dot(expected)<0:
        front=-front

    require(front.dot(expected)>.8,'Face orientation ambiguous')

    groups={g.index for g in body.vertex_groups if g.name in desc}
    require(groups,'Head deformation weights not found')

    return center,side,up,front,d,groups,[e.name for e in eyes]

def skin(body):
    mats=[
        m for m in body.data.materials
        if m and m.name.lower()=='human.body'
    ]

    require(len(mats)==1,'Unambiguous Human.body material required')
    mat=mats[0]

    require(
        mat.node_tree and not mat.library and all(
            o==body or not any(s.material==mat for s in o.material_slots)
            for o in scene.objects if o.type=='MESH'
        ),
        'Skin material is shared or unsupported'
    )

    shaders=[n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED']

    require(len(shaders)==1,'One skin shader required')

    base=shaders[0].inputs['Base Color']

    require(
        len(base.links)==1 and base.links[0].from_socket.type=='RGBA',
        'Linked skin color required'
    )

    l=base.links[0]
    return mat,shaders[0],l.from_node.name,l.from_socket.identifier

def mask_plan(rig,body,m):
    c,x,z,f,d,groups,eyes=landmarks(rig,body,m)
    mat,shader,node,socket=skin(body)

    verts=[body.matrix_world@v.co for v in body.data.vertices]
    polys=[list(p.vertices) for p in body.data.polygons]

    bvh=BVHTree.FromPolygons(verts,polys)
    skinidx=list(body.data.materials).index(mat)

    permitted={
        i for p in body.data.polygons
        if p.material_index==skinidx for i in p.vertices
    }

    weights=[]
    counts=[0,0]

    for v,p in zip(body.data.vertices,verts):
        u=(p-c).dot(x)/d
        h=(p-c).dot(z)/d
        sign=1 if u>=0 else -1
        u=abs(u)
        w=0.

        if (
            v.index in permitted
            and sum(g.weight for g in v.groups if g.group in groups)>.55
        ):
            t=max(0.,min(1.,
                ((u-.58)*.13+(h+.14)*(-.32))/(.13**2+.32**2)
            ))

            dist=math.hypot(
                u-(.58+.13*t),
                h-(-.14-.32*t)
            )

            width=.10*(.85-.35*t)

            if dist<width:
                hit,normal,_,_=bvh.ray_cast(
                    c+x*(sign*u*d)+z*(h*d)+f*(d*4),
                    -f,d*8
                )
                if (
                    hit is not None
                    and (hit-p).length<d*.09
                    and normal.dot(f)>.1
                ):
                    w=.92*(1-(dist/width)**2)
                    counts[0 if sign<0 else 1]+=1

        weights.append(round(w,6))

    require(
        min(counts)>=3,
        'Not enough verified cheek surface vertices; no paint applied'
    )

    morph=[]
    held=[]
    sk=body.data.shape_keys

    if sk:
        used=set()
        basis=sk.key_blocks[0]

        for key in sk.key_blocks[1:]:
            name=re.sub(r'[^a-z0-9]+','-',key.name.lower()).strip('-')
            role=MORPHS.get(name)

            if not role:
                continue

            if (
                sk.animation_data or not sk.use_relative
                or key.relative_key!=basis or key.mute
                or abs(key.value)>1e-6
                or key.slider_max<.25 or role in used
            ):
                held.append(key.name)
                continue

            changed=[
                i for i,(a,b) in enumerate(zip(key.data,basis.data))
                if (a.co-b.co).length>1e-6
            ]

            if not changed or any(
                sum(
                    g.weight for g in body.data.vertices[i].groups
                    if g.group in groups
                )<.55
                or (
                    body.matrix_world.to_3x3()@
                    (key.data[i].co-basis.data[i].co)
                ).length>d*.12
                for i in changed
            ):
                held.append(key.name)
                continue

            morph.append(dict(name=key.name,role=role,value=.25))
            used.add(role)

    plan=dict(
        eyes=eyes,center=rv(c),up=rv(z),front=rv(f),
        spacing=round(d,6),counts=counts,mask=digest(weights),
        material=mat.name,shader=shader.name,node=node,
        socket=socket,morphs=morph,held=held,
        shape_count=len(sk.key_blocks) if sk else 0
    )

    return plan,weights

def inspect():
    rig,bound,body,m=base()
    require(
        MASK not in body.data.color_attributes,
        'Existing Athena face mask protected'
    )
    plan,weights=mask_plan(rig,body,m)
    return rig,bound,body,dict(
        manifest=m,actions=action_state(),graphs=graph_state(),
        values=values(bound),plan=plan
    ),weights

def parts(body,plan):
    mat=bpy.data.materials[plan['material']]
    nodes=mat.node_tree.nodes
    links=mat.node_tree.links

    dst=nodes[plan['shader']].inputs['Base Color']
    src=next(
        s for s in nodes[plan['node']].outputs
        if s.identifier==plan['socket']
    )
    return nodes,links,dst,src

def build(body,plan,weights):
    nodes,links,dst,src=parts(body,plan)
    require(TINT not in nodes and ATTR not in nodes,'Face node conflict')

    layer=body.data.color_attributes.new(
        name=MASK,type='FLOAT_COLOR',domain='POINT'
    )

    for v,w in zip(layer.data,weights):
        v.color=(w,w,w,1.)

    attr=nodes.new('ShaderNodeVertexColor')
    attr.name=ATTR
    attr.layer_name=MASK

    tint=nodes.new('ShaderNodeMixRGB')
    tint.name=TINT
    tint.blend_type='MIX'
    tint.inputs[2].default_value=linear_color(COLOR)
    tint.location=nodes[plan['shader']].location+Vector((-240,220))
    attr.location=tint.location+Vector((-220,0))

    links.remove(dst.links[0])
    links.new(src,tint.inputs[1])
    links.new(attr.outputs['Color'],tint.inputs[0])
    links.new(tint.outputs['Color'],dst)

    for row in plan['morphs']:
        body.data.shape_keys.key_blocks[row['name']].value=row['value']

    return verify_detail(body,plan)

def verify_detail(body,plan):
    layer=body.data.color_attributes.get(MASK)

    require(
        layer and layer.domain=='POINT'
        and layer.data_type=='FLOAT_COLOR',
        'Face mask missing'
    )

    weights=[round(float(v.color[0]),6) for v in layer.data]

    require(
        digest(weights)==plan['mask'] and all(
            abs(v.color[0]-v.color[1])<1e-6
            and abs(v.color[0]-v.color[2])<1e-6
            for v in layer.data
        ),
        'Face mask changed'
    )

    nodes,links,dst,src=parts(body,plan)
    a=nodes.get(ATTR)
    t=nodes.get(TINT)

    require(
        a and t and a.layer_name==MASK and t.blend_type=='MIX'
        and all(
            abs(x-y)<1e-5
            for x,y in zip(t.inputs[2].default_value,linear_color(COLOR))
        ),
        'Face shader changed'
    )

    require(
        len(dst.links)==1 and dst.links[0].from_node==t
        and len(t.inputs[0].links)==1
        and t.inputs[0].links[0].from_node==a
        and len(t.inputs[1].links)==1
        and t.inputs[1].links[0].from_socket==src,
        'Face shader links changed'
    )

    for row in plan['morphs']:
        require(
            abs(
                body.data.shape_keys.key_blocks[row['name']].value
                -row['value']
            )<1e-6,
            'Facial morph value changed'
        )

    return dict(
        mask_vertices=sum(w>0 for w in weights),
        morphs=plan['morphs'],eyes=plan['eyes'],color=COLOR,
        shape_count=plan['shape_count'],held=plan['held']
    )

def undo(body,plan):
    nodes,links,dst,src=parts(body,plan)
    nodes.remove(nodes[TINT])
    nodes.remove(nodes[ATTR])
    links.new(src,dst)
    body.data.color_attributes.remove(body.data.color_attributes[MASK])

    for row in plan['morphs']:
        body.data.shape_keys.key_blocks[row['name']].value=0.

def render(plan,bound):
    c=Vector(plan['center'])-Vector(plan['up'])*plan['spacing']*.12
    f=Vector(plan['front'])
    size=plan['spacing']*3.8

    for o in scene.objects:
        if o not in bound:
            o.hide_render=True

    cam=bpy.data.objects.new(
        'AthenaFacePreview',
        bpy.data.cameras.new('AthenaFacePreview')
    )

    scene.collection.objects.link(cam)
    cam.location=c+f*size*3
    cam.rotation_euler=(c-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type='ORTHO'
    cam.data.ortho_scale=size
    cam.data.clip_start=size*.001
    cam.data.clip_end=size*20
    scene.camera=cam

    scene.world=bpy.data.worlds.new('AthenaFaceWorld')
    scene.world.use_nodes=True

    bg=scene.world.node_tree.nodes['Background']
    bg.inputs[0].default_value=(.5,.5,.5,1)
    bg.inputs[1].default_value=.6

    for i,off in enumerate(((1,-2,2),(-1,-1,1),(0,2,1))):
        l=bpy.data.lights.new('AthenaFaceLight'+str(i),'AREA')
        l.energy=100*size*size
        l.size=size

        o=bpy.data.objects.new(l.name,l)
        scene.collection.objects.link(o)
        o.location=c+Vector(off)*size
        o.rotation_euler=(c-o.location).to_track_quat('-Z','Y').to_euler()

    scene.render.engine='CYCLES'
    scene.cycles.device='CPU'
    scene.cycles.samples=16
    scene.cycles.seed=0
    scene.cycles.use_animated_seed=False
    scene.cycles.use_adaptive_sampling=False
    scene.cycles.use_denoising=False

    scene.render.threads_mode='FIXED'
    scene.render.threads=2
    scene.render.resolution_x=384
    scene.render.resolution_y=512
    scene.render.resolution_percentage=100
    scene.render.film_transparent=True
    scene.render.use_border=False
    scene.render.use_compositing=False
    scene.render.use_sequencer=False
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGBA'
    scene.render.filepath=output

    require(not Path(output).exists(),'Refusing render overwrite')
    require(
        'FINISHED' in bpy.ops.render.render(write_still=True),
        'Face preview render failed'
    )

try:
    if mode in ('verify','after'):
        rig,bound,body,m=base()

        approved=r['inspection']
        plan=approved['plan']

        require(
            verify_detail(body,plan)==r['built'],
            'Saved facial detail changed'
        )

        require(
            action_state()==approved['actions'],
            'Existing motion actions changed'
        )

        expected=json.loads(json.dumps(approved['values']))

        for row in plan['morphs']:
            expected[body.name][row['name']]=row['value']

        require(values(bound)==expected,'Unapproved facial value changed')

        if mode=='after':
            render(plan,bound)
            result={'rendered':True}

        else:
            views=[
                a.spaces.active.shading.type
                for s in bpy.data.screens
                for a in s.areas if a.type=='VIEW_3D'
            ]

            undo(body,plan)
            rig,bound,body,inv,_=inspect()

            check_manifest(inv['manifest'],approved['manifest'])

            require(
                inv['graphs']==approved['graphs']
                and inv['values']==approved['values']
                and inv['plan']==plan,
                'Original face materials or fit changed'
            )

            result={
                'verified':True,
                'viewport':'Material Preview'
                    if views and all(v=='MATERIAL' for v in views)
                    else 'Use Z then Material Preview'
            }

    else:
        rig,bound,body,inv,weights=inspect()
        plan=inv['plan']

        if mode=='inspect':
            result=inv

        else:
            require(
                json.loads(json.dumps(inv))==r['inspection'],
                'Approved face inspection changed'
            )

            if mode=='before':
                render(plan,bound)
                result={'rendered':True}

            elif mode=='build':
                result=build(body,plan,weights)

                for screen in bpy.data.screens:
                    for area in screen.areas:
                        if area.type=='VIEW_3D':
                            area.spaces.active.shading.type='MATERIAL'

                bpy.context.preferences.filepaths.save_version=0

                require(
                    not Path(output).exists()
                    and Path(output).resolve()!=Path(bpy.data.filepath).resolve(),
                    'Refusing overwrite'
                )

                require(
                    'FINISHED' in bpy.ops.wm.save_as_mainfile(
                        filepath=output,relative_remap=True
                    ),
                    'Face copy save failed'
                )

            else:
                raise ValueError('Unknown face operation')

except Exception as e:
    result={'error':str(e)[:220] if isinstance(e,ValueError) else type(e).__name__}

Path(report).write_text(json.dumps(result),encoding='utf-8')