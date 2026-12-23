"""Fit non-destructive patterned belt, optional wrist cuffs and ear ornaments."""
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

NAME='AthenaCostume_Details'
MATS=[NAME+'_'+x for x in ('Fabric','Turquoise','Gold','Dark')]

N=32

def require(ok,msg):
    if not ok:
        raise ValueError(msg)

def digest(v):
    return hashlib.sha256(
        json.dumps(v,sort_keys=True).encode()
    ).hexdigest()

def rv(v):
    return [round(float(x),6) for x in v]

def mesh_digest(ob):

    me=ob.data

    g=[
        [
            (
                ob.vertex_groups[w.group].name,
                round(w.weight,6)
            )
            for w in v.groups
        ]
        for v in me.vertices
    ]

    return digest([
        [rv(v.co) for v in me.vertices],
        [(list(p.vertices),p.material_index) for p in me.polygons],
        g
    ])

def actions():

    out={}

    for clip in CLIPS:

        a=bpy.data.actions.get(PREFIX+clip)

        require(
            a and a.use_fake_user,
            'Missing existing motion action'
        )

        out[a.name]=digest(sorted(
            (
                c.data_path,c.array_index,c.mute,
                [
                    (list(k.co),k.interpolation)
                    for k in c.keyframe_points
                ]
            )
            for c in curves_for_action(a,object_slot(a))
        ))

    return out

def graphs():

    return {
        m.name:digest(sorted(
            (
                l.from_node.name,
                l.from_socket.identifier,
                l.to_node.name,
                l.to_socket.identifier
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

    h=bpy.data.objects.get('AthenaHair_Details')

    require(
        h in bound
        and len(h.data.vertices)==r['prior']['vertices']
        and len(h.data.polygons)==r['prior']['faces']
        and mesh_digest(h)==r['prior']['digest'],
        'Prior hair geometry or weights changed'
    )

    body=next(
        (
            o for o in bound
            if o.name.lower()=='human'
            and not o.hide_render
        ),
        None
    )

    require(
        body and body.data.color_attributes.get('AthenaFace_CheekMask'),
        'Existing facial markings required'
    )

    return rig,bound,body,dict(
        manifest=m,
        actions=actions(),
        graphs=graphs(),
        values=values(bound)
    )

def surface(obj):

    v=[
        obj.matrix_world@p.co
        for p in obj.data.vertices
    ]

    f=[
        list(p.vertices)
        for p in obj.data.polygons
    ]

    return BVHTree.FromPolygons(v,f),v,f

def weights(obj,verts,faces,index,p,deform):

    v=min(
        faces[index],
        key=lambda i:(verts[i]-p).length_squared
    )

    g={
        obj.vertex_groups[w.group].name:float(w.weight)
        for w in obj.data.vertices[v].groups
        if w.weight>1e-5
        and obj.vertex_groups[w.group].name in deform
    }

    total=sum(g.values())

    require(
        total>.5,
        'Unverified surface deformation weights'
    )

    return {
        k:round(v/total,6)
        for k,v in sorted(g.items())
    }

def bone_side(rig,names,side):

    found=[
        b for b in rig.data.bones
        if b.name.lower() in {n+side for n in names}
        and b.use_deform
    ]

    return found[0] if len(found)==1 else None

def fit(rig,bound,body,inv):

    require(
        NAME not in bpy.data.objects
        and not any(n in bpy.data.materials for n in MATS),
        'Costume name collision'
    )

    dress=[
        o for o in bound
        if not o.hide_render
        and o.name.lower() in (
            'human.elvs_goddess_dress6',
            'human.dress',
            'dress',
            'human.outfit',
            'outfit'
        )
    ]

    require(
        len(dress)==1,
        'One recognized visible existing garment required'
    )

    dress=dress[0]

    require(
        len(dress.data.vertices)<=200000
        and not dress.data.shape_keys,
        'Unsupported garment topology'
    )

    t=rig.matrix_world.to_3x3()

    z=(t@Vector((0,0,1))).normalized()
    f0=(t@Vector((0,-1,0))).normalized()

    require(
        abs(z.dot(f0))<.02,
        'Unsupported rig orientation'
    )

    x=f0.cross(z).normalized()
    f=z.cross(x).normalized()

    if f.dot(f0)<0:
        f=-f

    bb,bv,bp=surface(body)
    db,dv,dp=surface(dress)

    low=min(v.dot(z) for v in bv)
    high=max(v.dot(z) for v in bv)

    H=high-low

    require(H>.1,'Invalid character scale')

    deform={
        b.name for b in rig.data.bones
        if b.use_deform
    }

    head=rig.data.bones[
        inv['manifest']['controls']['head']['name']
    ]

    require(head.use_deform,'Unsupported head bone')

    origin=rig.matrix_world@head.head_local
    axis=origin-z*origin.dot(z)

    def ring(
        surf,obj,verts,faces,center,u,v,
        scale,check_body=False
    ):

        rows=[]
        radii=[]

        for i in range(N):

            direction=(
                u*math.cos(math.tau*i/N)
                +v*math.sin(math.tau*i/N)
            )

            p,n,idx,d=surf.ray_cast(
                center,direction,H*.5
            )

            require(
                p is not None
                and scale[0]<=d<=scale[1],
                'No enclosing fitted surface'
            )

            if check_body:

                q,_,_,bd=bb.ray_cast(
                    center,direction,H*.5
                )

                require(
                    q is not None
                    and d>=bd-H*.002
                    and d<=bd+H*.045,
                    'Garment/body fit ambiguous'
                )

            rows.append(dict(
                point=rv(p+direction*H*.0045),
                weights=weights(
                    obj,verts,faces,idx,p,deform
                )
            ))

            radii.append(d)

        require(
            max(radii)/min(radii)<3.0,
            'Surface too irregular for fitted detail'
        )

        return rows,sum(radii)/len(radii)

    # Select a supported waist region on the existing garment.

    options=[]

    for waist in (.53,.56,.59,.62):

        try:

            rows=[]
            rr=[]

            for off in (-.018,-.011,.011,.018):

                center=axis+z*(low+(waist+off)*H)

                row,rad=ring(
                    db,dress,dv,dp,
                    center,f,x,
                    (H*.035,H*.22),
                    True
                )

                rows.append(row)
                rr.append(rad)

            options.append((sum(rr),waist,rows))

        except ValueError:
            continue

    require(
        options,
        'No compatible enclosed waist region on existing garment'
    )

    _,waist,belt=min(options,key=lambda v:v[0])

    cuffs=[]
    ears=[]
    held=[]

    # Fit wrist cuffs only where actual wrist/forearm anchors exist.

    if r['design']['cuffs']:

        for side in ('.l','.r'):

            try:

                hand=bone_side(
                    rig,('hand','wrist'),side
                )

                require(
                    hand and hand.parent,
                    'No unique deforming wrist bone'
                )

                arm=hand.parent

                require(
                    any(
                        s in arm.name.lower()
                        for s in ('lowerarm','forearm')
                    ),
                    'No verified forearm parent'
                )

                a,b=[
                    rig.matrix_world@v
                    for v in (arm.head_local,hand.head_local)
                ]

                d=(b-a).normalized()

                require(
                    (b-a).length>H*.035,
                    'Forearm too short'
                )

                u=d.cross(f)

                if u.length<.1:
                    u=d.cross(z)

                u.normalize()
                v=d.cross(u).normalized()

                center=b-d*H*.019

                rows=[
                    ring(
                        bb,body,bv,bp,
                        center+d*(H*off),
                        u,v,
                        (H*.007,H*.045)
                    )[0]
                    for off in (-.006,.006)
                ]

                cuffs.append(dict(
                    side=side,
                    rows=rows
                ))

            except ValueError as e:

                held.append(
                    'Cuff '+side+': '+str(e)
                )

    # Fit earrings only when actual ear bones are recognized.

    if r['design']['earrings']:

        for side,sign in (('.l',-1),('.r',1)):

            try:

                ear=bone_side(
                    rig,('ear','ear01'),side
                )

                require(
                    ear
                    and head.name in {
                        b.name for b in ear.parent_recursive
                    },
                    'No verified ear bone'
                )

                anchor=rig.matrix_world@ear.tail_local

                direction=x*sign

                p,n,idx,d=bb.ray_cast(
                    anchor-direction*H*.025,
                    direction,
                    H*.05
                )

                require(
                    p is not None
                    and (p-anchor).length<H*.018,
                    'Ear surface not confirmed'
                )

                ears.append(dict(
                    side=side,
                    point=rv(p+direction*H*.004),
                    weights={head.name:1.}
                ))

            except ValueError as e:

                held.append(
                    'Earring '+side+': '+str(e)
                )

    return dict(
        garment=dress.name,
        height=round(H,6),
        waist=waist,
        belt=belt,
        cuffs=cuffs,
        ears=ears,
        held=held,
        right=rv(x),
        up=rv(z),
        front=rv(f),
        center=rv(axis+z*(low+.62*H)),
        color=r['design']['color']
    )

def inspect():

    rig,bound,body,inv=state()

    inv['plan']=fit(rig,bound,body,inv)

    return rig,bound,inv

def palette(color):

    return [
        linear_color(color),
        linear_color('#267C75'),
        linear_color('#B99048'),
        linear_color('#402821')
    ]

def build(rig,p):

    H=p['height']

    x,z,f=[
        Vector(p[k])
        for k in ('right','up','front')
    ]

    verts=[]
    faces=[]
    slots=[]
    groups=[]

    def add(v,g):

        verts.append(tuple(v))
        groups.append(g)

        return len(verts)-1

    def face(ids,mat):

        faces.append(ids)
        slots.append(mat)

    def band(rows,materials,split=False):

        start=len(verts)

        for row in rows:

            for v in row:

                add(
                    Vector(v['point']),
                    v['weights']
                )

        for i in range(len(rows)-1):

            for j in range(N):

                a=start+i*N+j
                b=start+i*N+(j+1)%N
                c=b+N
                d=a+N

                mat=materials[i]

                if split and i==1:

                    face(
                        [a,b,c],
                        1 if j%2 else 0
                    )

                    face(
                        [a,c,d],
                        3 if j%2 else 1
                    )

                else:

                    face([a,b,c,d],mat)

    # Geometric front and waist trim.

    band(
        p['belt'],
        [2,0,2],
        True
    )

    lo,hi=p['belt'][1:3]

    for j in range(0,N,2):

        k=(j+1)%N

        a,b,c,d=[
            Vector(v['point'])
            for v in (
                lo[j],lo[k],hi[k],hi[j]
            )
        ]

        g=lo[j]['weights']

        center=(a+b+c+d)/4

        radial=(
            f*math.cos(math.tau*(j+.5)/N)
            +x*math.sin(math.tau*(j+.5)/N)
        )

        lift=radial*H*.003

        ids=[
            add(center.lerp(v,.85)+lift,g)
            for v in (
                (a+b)/2,
                (b+c)/2,
                (c+d)/2,
                (d+a)/2
            )
        ]

        face(ids,2)

        inner=[
            add(
                center.lerp(
                    verts[i]
                    if isinstance(verts[i],Vector)
                    else Vector(verts[i]),
                    .60
                )+lift*.1,
                g
            )
            for i in ids
        ]

        face(inner,1)

    # Decorative gold wrist cuffs.

    for cuff in p['cuffs']:

        band(
            cuff['rows'],
            [2]
        )

    # Head-bound hoop earrings.

    for ear in p['ears']:

        anchor=Vector(ear['point'])
        g=ear['weights']

        center=anchor-z*H*.018
        start=len(verts)

        for i in range(24):

            ang=math.tau*i/24

            rad=(
                x*math.sin(ang)
                +z*math.cos(ang)
            )

            for j in range(8):

                t=math.tau*j/8

                add(
                    center
                    +rad*(H*.018+H*.0025*math.cos(t))
                    +f*H*.0025*math.sin(t),
                    g
                )

        for i in range(24):

            for j in range(8):

                face([
                    start+i*8+j,
                    start+i*8+(j+1)%8,
                    start+((i+1)%24)*8+(j+1)%8,
                    start+((i+1)%24)*8+j
                ],2)

    mesh=bpy.data.meshes.new(NAME)

    mesh.from_pydata(verts,[],faces)
    mesh.update()

    ob=bpy.data.objects.new(NAME,mesh)

    scene.collection.objects.link(ob)

    for name,color in zip(MATS,palette(p['color'])):

        mat=bpy.data.materials.new(name)
        mat.use_nodes=True

        sh=mat.node_tree.nodes.get('Principled BSDF')

        sh.inputs['Base Color'].default_value=color

        sh.inputs['Roughness'].default_value=.44

        sh.inputs['Metallic'].default_value=(
            .65 if name==MATS[2] else 0.
        )

        mesh.materials.append(mat)

    for q,i in zip(mesh.polygons,slots):

        q.material_index=i
        q.use_smooth=True

    for name in sorted({k for g in groups for k in g}):

        vg=ob.vertex_groups.new(name=name)

        for i,g in enumerate(groups):

            if name in g:

                vg.add(
                    [i],g[name],'REPLACE'
                )

    mod=ob.modifiers.new(
        'ExistingRig','ARMATURE'
    )

    mod.object=rig

    return detail(ob,rig,p)

def detail(ob,rig,p):

    require(
        ob and ob.type=='MESH'
        and len(ob.modifiers)==1
        and ob.modifiers[0].type=='ARMATURE'
        and ob.modifiers[0].object==rig,
        'Costume rig binding missing'
    )

    require(
        [m.name for m in ob.data.materials]==MATS,
        'Costume material slots changed'
    )

    for m,color in zip(
        ob.data.materials,
        palette(p['color'])
    ):

        sh=m.node_tree.nodes.get('Principled BSDF')

        require(
            sh and all(
                abs(a-b)<1e-5
                for a,b in zip(
                    sh.inputs['Base Color'].default_value,
                    color
                )
            ),
            'Costume material color changed'
        )

    for v in ob.data.vertices:

        require(
            abs(sum(g.weight for g in v.groups)-1)<.0001,
            'Invalid accessory skin weights'
        )

    return dict(
        vertices=len(ob.data.vertices),
        faces=len(ob.data.polygons),
        belt=1,
        cuffs=len(p['cuffs']),
        earrings=len(p['ears']),
        held=p['held'],
        garment=p['garment'],
        color=p['color'],
        digest=mesh_digest(ob)
    )

def motion(ob,rig,p,frames):

    old=rig.animation_data.action

    out={}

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

            bind_action(
                rig,
                bpy.data.actions[PREFIX+clip]
            )

            scene.frame_set(frames[0])

            a=points()
            peak=0.

            for frame in frames[1:]:

                scene.frame_set(frame)

                b=points()

                require(
                    len(a)==len(b),
                    'Accessory evaluated topology changed'
                )

                peak=max(
                    peak,
                    max((u-v).length for u,v in zip(a,b))
                )

            require(
                math.isfinite(peak)
                and peak<p['height']*.3,
                'Excessive accessory motion'
            )

            out[clip]=round(peak,6)

    finally:

        bind_action(rig,old)
        scene.frame_set(frames[0])

    return out

def render(p,bound):

    c=Vector(p['center'])
    f=Vector(p['front'])

    size=p['height']*.92

    for o in scene.objects:

        if o not in bound:

            o.hide_render=True

    cam=bpy.data.objects.new(
        'CostumePreview',
        bpy.data.cameras.new('CostumePreview')
    )

    scene.collection.objects.link(cam)

    cam.location=c+f*size*3

    cam.rotation_euler=(
        c-cam.location
    ).to_track_quat('-Z','Y').to_euler()

    cam.data.type='ORTHO'

    cam.data.ortho_scale=size
    cam.data.clip_end=size*20

    scene.camera=cam

    scene.world=bpy.data.worlds.new(
        'CostumePreviewWorld'
    )

    scene.world.use_nodes=True

    bg=scene.world.node_tree.nodes['Background']

    bg.inputs[0].default_value=(.5,.5,.5,1)
    bg.inputs[1].default_value=.6

    for i,off in enumerate(
        ((1,-2,2),(-1,-1,1),(0,2,1))
    ):

        l=bpy.data.lights.new(
            'CostumeLight'+str(i),'AREA'
        )

        l.energy=110*size*size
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
        'Costume render failed'
    )

try:

    if mode in ('verify','after'):

        rig,bound,body,inv=state()

        approved=r['inspection']
        plan=approved['plan']

        ob=bpy.data.objects.get(NAME)

        require(
            detail(ob,rig,plan)==r['built'],
            'Saved costume changed'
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
                ob,rig,plan,
                approved['manifest']['frames']
            )

            # Remove only the new geometry in this disposable
            # verification process to inspect the preserved source.

            me=ob.data

            bpy.data.objects.remove(
                ob,
                do_unlink=True
            )

            bpy.data.meshes.remove(me)

            for name in MATS:

                bpy.data.materials.remove(
                    bpy.data.materials[name]
                )

            rig,bound,again=inspect()

            check_manifest(
                again['manifest'],
                approved['manifest']
            )

            require(
                again['graphs']==approved['graphs']
                and again['values']==approved['values']
                and again['plan']==plan,
                'Original materials, shape values or fit changed'
            )

            result={
                'verified':True,
                'motion':moved
            }

    else:

        rig,bound,inv=inspect()
        plan=inv['plan']

        if mode=='inspect':

            result=inv

        else:

            require(
                json.loads(json.dumps(inv))==r['inspection'],
                'Approved costume inspection changed'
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
                    'Costume save failed'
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