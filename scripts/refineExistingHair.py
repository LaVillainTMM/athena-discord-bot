"""Fit new editable braid tubes and feather fan to verified existing hair."""
import bpy,sys,json,math,hashlib
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parent))

from continueExistingRig import snapshot,check_manifest
from desktopExistingRig import CLIPS,PREFIX
from animationCompat import object_slot,curves_for_action,bind_action
from desktopEditing import linear_color

mode,q,output,report=sys.argv[sys.argv.index('--')+1:]
r=json.loads(Path(q).read_text(encoding='utf-8'))
scene=bpy.context.scene

NAME='AthenaHair_Details'

MATS=[
    NAME+'_'+x
    for x in ('Copper','Auburn','Highlight','Ivory','Rust','Gold')
]

def require(ok,msg):
    if not ok:
        raise ValueError(msg)

def digest(v):
    return hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()

def rv(v):
    return [round(float(x),6) for x in v]

def actions():
    out={}

    for name in CLIPS:
        a=bpy.data.actions.get(PREFIX+name)

        require(a and a.use_fake_user,'Missing verified motion clip')

        out[a.name]=digest(sorted(
            (
                c.data_path,c.array_index,c.mute,
                [(list(k.co),k.interpolation) for k in c.keyframe_points]
            )
            for c in curves_for_action(a,object_slot(a))
        ))

    return out

def graphs():
    return {
        m.name:digest(sorted(
            (
                l.from_node.name,l.from_socket.identifier,
                l.to_node.name,l.to_socket.identifier
            )
            for l in m.node_tree.links
        ))
        for m in bpy.data.materials if m.node_tree
    }

def values(bound):
    return {
        o.name:{
            k.name:round(k.value,6)
            for k in o.data.shape_keys.key_blocks
        }
        for o in bound if o.data.shape_keys
    }

def state():
    scene.frame_set(scene.frame_start)

    rig,bound,m=snapshot()

    require(
        rig.animation_data
        and rig.animation_data.action
        and rig.animation_data.action.name==PREFIX+'idle',
        'Expected verified idle clip'
    )

    body=next(
        (
            o for o in bound
            if o.name.lower()=='human' and not o.hide_render
        ),
        None
    )

    require(body,'Existing Human mesh required')

    mask=body.data.color_attributes.get('AthenaFace_CheekMask')

    require(
        mask
        and sum(v.color[0]>0 for v in mask.data)==r['prior']['mask_vertices'],
        'Facial markings differ'
    )

    for row in r['prior']['morphs']:
        require(
            body.data.shape_keys
            and abs(
                body.data.shape_keys.key_blocks[row['name']].value-row['value']
            )<1e-6,
            'Facial morph changed'
        )

    return rig,bound,body,dict(
        manifest=m,actions=actions(),
        graphs=graphs(),values=values(bound)
    )

def surface(obj):
    verts=[obj.matrix_world@v.co for v in obj.data.vertices]
    faces=[list(p.vertices) for p in obj.data.polygons]

    return BVHTree.FromPolygons(verts,faces),verts,faces

def fit(rig,bound,body,inv):

    require(
        NAME not in bpy.data.objects
        and not any(n in bpy.data.materials for n in MATS),
        'Hair detail name conflict'
    )

    matches=[
        o for o in bound
        if not o.hide_render
        and o.name.lower() in (
            'human.long01','human.hair','hair','long01'
        )
    ]

    require(
        len(matches)==1,
        'One recognized visible existing hair mesh required'
    )

    hair=matches[0]

    require(
        not hair.data.shape_keys
        and len(hair.data.vertices)<=200000,
        'Unsupported hair topology'
    )

    require(
        rig.data.pose_position=='POSE',
        'Existing posed rig required'
    )

    head=rig.data.bones[inv['manifest']['controls']['head']['name']]

    require(head.use_deform,'Head control is not a deform bone')

    eyes=[rig.data.bones.get(k) for k in r['prior']['eyes']]

    require(len(eyes)==2 and all(eyes),'Missing verified eye anchors')

    a,b=[rig.matrix_world@e.head_local for e in eyes]
    c=(a+b)/2
    d=(a-b).length

    x=(a-b).normalized()

    up0=(
        rig.matrix_world.to_3x3()@Vector((0,0,1))
    ).normalized()

    z=(up0-x*x.dot(up0)).normalized()
    f=x.cross(z).normalized()

    expected=(
        rig.matrix_world.to_3x3()@Vector((0,-1,0))
    ).normalized()

    if f.dot(expected)<0:
        f=-f

    require(
        d>.001
        and abs(x.dot(up0))<.25
        and f.dot(expected)>.8,
        'Ambiguous head orientation'
    )

    # Base hair mesh coordinates are rest-space.

    hb,hv,hp=surface(hair)
    bb,_,_=surface(body)

    deform={b.name for b in rig.data.bones if b.use_deform}

    def weights(index,point):

        v=min(
            hp[index],
            key=lambda i:(hv[i]-point).length_squared
        )

        g={
            hair.vertex_groups[w.group].name:float(w.weight)
            for w in hair.data.vertices[v].groups
            if w.weight>1e-5
            and hair.vertex_groups[w.group].name in deform
        }

        total=sum(g.values())

        require(total>.5,'Unverified hair deformation weights')

        return {
            k:round(v/total,6)
            for k,v in sorted(g.items())
        }

    braids=[]

    for sign in (-1,1):

        best=[]

        for width in (1.30,1.55,1.80,2.05):

            run=[]

            for i in range(37):

                h=.85-i*.125

                origin=(
                    c+x*(sign*(width+.12*math.sin(i*.12))*d)
                    +z*(h*d)+f*d*12
                )

                hit,normal,idx,dist=hb.ray_cast(origin,-f,d*24)
                bh,bn,bi,bd=bb.ray_cast(origin,-f,d*24)

                if hit is None or (bh is not None and bd<dist-d*.04):

                    if len(run)>len(best):
                        best=run

                    run=[]
                    continue

                point=hit+f*d*.14

                if run and (point-Vector(run[-1]['point'])).length>d*.40:

                    if len(run)>len(best):
                        best=run

                    run=[]

                run.append(
                    dict(point=rv(point),weights=weights(idx,hit))
                )

            if len(run)>len(best):
                best=run

        require(
            len(best)>=17,
            'No continuous exposed long hair surface on both sides'
        )

        braids.append(best)

    # Crown attachment.

    root=None

    for off in (-.35,0,.35,-.65):

        hit,n,idx,dist=hb.ray_cast(
            c+f*(off*d)+z*d*5,-z,d*6
        )

        if hit is not None and (hit-c).dot(z)>d*1.0:
            root=hit-z*d*.025
            break

    require(root is not None,'No verified crown hair attachment')

    return dict(
        hair=hair.name,
        head=head.name,
        center=rv(c),
        right=rv(x),
        up=rv(z),
        front=rv(f),
        spacing=round(d,6),
        braids=braids,
        crown=rv(root),
        color=r['design']['color']
    )

def inspect():
    rig,bound,body,inv=state()
    inv['plan']=fit(rig,bound,body,inv)

    return rig,bound,inv

def palette(color):

    rgb=linear_color(color)

    return [
        rgb,
        tuple([v*.58 for v in rgb[:3]]+[1]),
        tuple([min(1,v*1.30+.018) for v in rgb[:3]]+[1]),
        linear_color('#E9DDC4'),
        linear_color('#A7472B'),
        linear_color('#B78A42')
    ]

def build(rig,plan):

    d=plan['spacing']

    x,z,f=[
        Vector(plan[k])
        for k in ('right','up','front')
    ]

    verts=[]
    faces=[]
    slots=[]
    groups=[]

    def vertex(p,g):
        verts.append(tuple(p))
        groups.append(g)
        return len(verts)-1

    def face(ids,mat):
        faces.append(ids)
        slots.append(mat)

    def tube(rows,g,mat,radius):

        start=len(verts)
        N=8

        for i,p in enumerate(rows):

            tangent=(
                rows[min(i+1,len(rows)-1)]
                -rows[max(i-1,0)]
            ).normalized()

            u=tangent.cross(f)

            if u.length<.1:
                u=tangent.cross(x)

            u.normalize()
            v=tangent.cross(u).normalized()

            for j in range(N):

                ang=math.tau*j/N

                vertex(
                    p+(u*math.cos(ang)+v*math.sin(ang))*radius,
                    g[i]
                )

        for i in range(len(rows)-1):

            for j in range(N):

                face([
                    start+i*N+j,
                    start+i*N+(j+1)%N,
                    start+(i+1)*N+(j+1)%N,
                    start+(i+1)*N+j
                ],mat)

        face(
            list(reversed(range(start,start+N))),
            mat
        )

        face(
            list(range(start+(len(rows)-1)*N,start+len(rows)*N)),
            mat
        )

    # Two three-strand braids.

    for path in plan['braids']:

        p=[Vector(v['point']) for v in path]
        g=[v['weights'] for v in path]

        for s in range(3):

            rows=[
                v+(
                    x*math.sin(i*.65+s*math.tau/3)
                    +f*math.cos(i*.65+s*math.tau/3)
                )*d*.105
                for i,v in enumerate(p)
            ]

            tube(rows,g,s,d*.079)

        # Decorative gold-toned braid cuffs.

        for t in (-3,-2):

            base=p[t]

            tube(
                [base-z*d*.035,base+z*d*.035],
                [g[t],g[t]],5,d*.205
            )

    # Crown feather accessory and mounting ornament.

    root=Vector(plan['crown'])
    g={plan['head']:1.}

    tube(
        [root-x*d*.24,root+x*d*.24],
        [g,g],5,d*.075
    )

    for j in (-2,-1,0,1,2):

        direction=(z+x*(j*.32)-f*.12).normalized()
        side=direction.cross(f).normalized()

        length=d*(1.42-.13*abs(j))
        base=root+x*(j*.09*d)

        rows=[]

        for i in range(12):

            t=i/11

            mid=(
                base+direction*(t*length)
                -f*(d*.10*t*t)
            )

            width=d*(.025+.135*math.sin(math.pi*t)**.8)

            rows.append([
                vertex(mid-side*width,g),
                vertex(mid+f*d*.025,g),
                vertex(mid+side*width,g)
            ])

        for i in range(11):

            for k in range(2):

                face([
                    rows[i][k],
                    rows[i+1][k],
                    rows[i+1][k+1],
                    rows[i][k+1]
                ],4 if j==0 or i<2 else 3)

        tube(
            [base,base+direction*(length*.95)],
            [g,g],5,d*.020
        )

    mesh=bpy.data.meshes.new(NAME)

    mesh.from_pydata(verts,[],faces)
    mesh.update()

    ob=bpy.data.objects.new(NAME,mesh)
    scene.collection.objects.link(ob)

    for name,color in zip(MATS,palette(plan['color'])):

        mat=bpy.data.materials.new(name)
        mat.use_nodes=True

        shader=mat.node_tree.nodes.get('Principled BSDF')

        shader.inputs['Base Color'].default_value=color
        shader.inputs['Roughness'].default_value=.46

        shader.inputs['Metallic'].default_value=(
            .65 if name==MATS[5] else 0.
        )

        mesh.materials.append(mat)

    for p,j in zip(mesh.polygons,slots):
        p.material_index=j
        p.use_smooth=True

    for name in sorted(set(k for g in groups for k in g)):

        vg=ob.vertex_groups.new(name=name)

        for i,g in enumerate(groups):

            if name in g:
                vg.add([i],g[name],'REPLACE')

    mod=ob.modifiers.new('ExistingRig','ARMATURE')
    mod.object=rig

    return detail(ob,rig,plan)

def detail(ob,rig,plan):

    require(
        ob and ob.type=='MESH'
        and len(ob.modifiers)==1
        and ob.modifiers[0].type=='ARMATURE'
        and ob.modifiers[0].object==rig,
        'Hair rig binding missing'
    )

    me=ob.data

    require(
        [m.name for m in me.materials]==MATS,
        'Hair materials changed'
    )

    for mat,color in zip(me.materials,palette(plan['color'])):

        shader=mat.node_tree.nodes.get('Principled BSDF')

        require(
            shader and all(
                abs(a-b)<1e-5
                for a,b in zip(
                    shader.inputs['Base Color'].default_value,
                    color
                )
            ),
            'Hair color changed'
        )

    groups=[
        [
            (
                ob.vertex_groups[g.group].name,
                round(g.weight,6)
            )
            for g in v.groups
        ]
        for v in me.vertices
    ]

    require(
        all(abs(sum(w for _,w in g)-1)<.0001 for g in groups),
        'Invalid hair skin weights'
    )

    return dict(
        vertices=len(me.vertices),
        faces=len(me.polygons),
        braids=2,
        feathers=5,
        color=plan['color'],
        hair=plan['hair'],
        digest=digest([
            [rv(v.co) for v in me.vertices],
            [(list(p.vertices),p.material_index) for p in me.polygons],
            groups
        ])
    )

def motion(ob,rig,plan,frames):

    old=rig.animation_data.action
    result={}

    def points():

        e=ob.evaluated_get(
            bpy.context.evaluated_depsgraph_get()
        )

        return [
            e.matrix_world@v.co
            for v in e.data.vertices
        ]

    try:

        for clip in CLIPS:

            bind_action(rig,bpy.data.actions[PREFIX+clip])

            scene.frame_set(frames[0])

            a=points()
            peak=0.

            for frame in frames[1:]:

                scene.frame_set(frame)
                b=points()

                require(
                    len(a)==len(b),
                    'Hair evaluated topology changed'
                )

                peak=max(
                    peak,
                    max((u-v).length for u,v in zip(a,b))
                )

            require(
                peak>plan['spacing']*.001
                and peak<plan['spacing']*6,
                'Hair motion not plausible: '+clip
            )

            result[clip]=round(peak,6)

    finally:

        bind_action(rig,old)
        scene.frame_set(frames[0])

    return result

def render(plan,bound):

    c=(
        Vector(plan['center'])
        -Vector(plan['up'])*plan['spacing']*.42
    )

    f=Vector(plan['front'])
    size=plan['spacing']*10.5

    for o in scene.objects:

        if o not in bound:
            o.hide_render=True

    cam=bpy.data.objects.new(
        'HairPreview',
        bpy.data.cameras.new('HairPreview')
    )

    scene.collection.objects.link(cam)

    cam.location=(
        c+f*size*3
        +Vector(plan['up'])*size*.32
    )

    cam.rotation_euler=(
        c-cam.location
    ).to_track_quat('-Z','Y').to_euler()

    cam.data.type='ORTHO'
    cam.data.ortho_scale=size
    cam.data.clip_end=size*20
    scene.camera=cam

    scene.world=bpy.data.worlds.new('HairPreviewWorld')
    scene.world.use_nodes=True

    scene.world.node_tree.nodes['Background'].inputs[0].default_value=(
        .5,.5,.5,1
    )

    scene.world.node_tree.nodes['Background'].inputs[1].default_value=.6

    for i,off in enumerate(((1,-2,2),(-1,-1,1),(0,2,1))):

        l=bpy.data.lights.new('HairLight'+str(i),'AREA')

        l.energy=100*size*size
        l.size=size

        o=bpy.data.objects.new(l.name,l)

        scene.collection.objects.link(o)

        o.location=c+Vector(off)*size

        o.rotation_euler=(
            c-o.location
        ).to_track_quat('-Z','Y').to_euler()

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

    require(
        not Path(output).exists(),
        'Refusing render overwrite'
    )

    require(
        'FINISHED' in bpy.ops.render.render(write_still=True),
        'Hair rendering failed'
    )

try:

    if mode in ('verify','after'):

        rig,bound,body,inv=state()

        approved=r['inspection']
        plan=approved['plan']

        ob=bpy.data.objects.get(NAME)

        require(
            detail(ob,rig,plan)==r['built'],
            'Saved hair details changed'
        )

        require(
            inv['actions']==approved['actions'],
            'Existing animation changed'
        )

        if mode=='after':

            render(plan,bound)

            result={'rendered':True}

        else:

            moved=motion(
                ob,rig,plan,approved['manifest']['frames']
            )

            # Remove only the new additions in this disposable
            # verification process to compare the original scene.

            me=ob.data

            bpy.data.objects.remove(ob,do_unlink=True)
            bpy.data.meshes.remove(me)

            for name in MATS:
                bpy.data.materials.remove(bpy.data.materials[name])

            rig,bound,again=inspect()

            check_manifest(
                again['manifest'],
                approved['manifest']
            )

            require(
                again['graphs']==approved['graphs']
                and again['values']==approved['values']
                and again['plan']==plan,
                'Original hair, facial values or fit changed'
            )

            result={'verified':True,'motion':moved}

    else:

        rig,bound,inv=inspect()
        plan=inv['plan']

        if mode=='inspect':

            result=inv

        else:

            require(
                json.loads(json.dumps(inv))==r['inspection'],
                'Approved hair inspection changed'
            )

            if mode=='before':

                render(plan,bound)
                result={'rendered':True}

            elif mode=='build':

                result=build(rig,plan)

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
                        filepath=output,
                        relative_remap=True
                    ),
                    'Hair save failed'
                )

            else:

                raise ValueError('Unknown operation')

except Exception as e:

    result={
        'error':str(e)[:220]
        if isinstance(e,ValueError)
        else type(e).__name__
    }

Path(report).write_text(
    json.dumps(result),
    encoding='utf-8'
)