"""New editable geometry only, fitted to an existing visible neck surface."""

import bpy,sys,json,math,hashlib
from pathlib import Path
from mathutils import Vector

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parent))

from continueExistingRig import snapshot,check_manifest
from desktopExistingRig import CLIPS,PREFIX
from animationCompat import object_slot,curves_for_action
from desktopEditing import linear_color

mode,q,output,report=sys.argv[sys.argv.index('--')+1:]

r=json.loads(Path(q).read_text(encoding='utf-8'))
scene=bpy.context.scene

OBJECT='AthenaDetail_NeckJewelry'

MATS=(
    'AthenaDetail_Gold',
    'AthenaDetail_Turquoise'
)

N=24


def require(ok,msg):
    if not ok:
        raise ValueError(msg)


def digest(value):
    return hashlib.sha256(
        json.dumps(value,sort_keys=True).encode()
    ).hexdigest()


def rounded(v):
    return [round(float(x),6) for x in v]


def actions():
    result={}

    for clip in CLIPS:
        a=bpy.data.actions.get(PREFIX+clip)

        require(
            a and a.use_fake_user,
            'Missing existing motion clip'
        )

        result[a.name]=digest(sorted(
            (
                c.data_path,c.array_index,c.mute,
                [(list(k.co),k.interpolation)
                 for k in c.keyframe_points]
            )
            for c in curves_for_action(a,object_slot(a))
        ))

    return result


def inspect():
    scene.frame_set(scene.frame_start)

    rig,bound,m=snapshot()

    require(
        rig.animation_data
        and rig.animation_data.action
        and rig.animation_data.action.name==PREFIX+'idle',
        'Expected verified idle action'
    )

    require(
        actions()==r['prior']['appearance']['actions']
        and m['static']['materials']==r['prior']['materials'],
        'Original material or action inventory differs from receipt'
    )

    return rig,bound,m


def fit(rig,bound,m):

    require(
        not any(
            o.name==OBJECT
            or any(k in o.name.lower()
                   for k in ('necklace','neck_jewel','pendant'))
            for o in bound
        ),
        'Existing neck jewelry needs manual review'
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
        body is not None,
        'Visible primary Human body mesh required'
    )

    h=rig.pose.bones[m['controls']['head']['name']]
    p=h.parent
    candidates=[]

    while p:
        if 'neck' in p.name.lower() and p.bone.use_deform:
            candidates.append(p)

        p=p.parent

    require(
        candidates,
        'No deforming neck bone in the head parent chain'
    )

    bone=max(
        candidates,
        key=lambda b:(
            rig.matrix_world@b.tail-rig.matrix_world@b.head
        ).length
    )

    start=rig.matrix_world@bone.head
    end=rig.matrix_world@bone.tail
    up=(end-start).normalized()

    u=up.cross(
        rig.matrix_world.to_3x3()@Vector((0,1,0))
    ).normalized()

    v=up.cross(u).normalized()

    require(
        u.length>.9 and v.length>.9,
        'Unsupported neck orientation'
    )

    obj=body.evaluated_get(
        bpy.context.evaluated_depsgraph_get()
    )

    inv=obj.matrix_world.inverted()

    size=(
        max((obj.matrix_world@Vector(x)).z for x in obj.bound_box)
        -
        min((obj.matrix_world@Vector(x)).z for x in obj.bound_box)
    )

    require(
        size>0 and (end-start).length>size*.008,
        'Neck region too small'
    )

    rows=[]
    radii=[]

    for f in (.22,.72):

        center=start.lerp(end,f)
        points=[]

        for i in range(N):

            direction=(
                u*math.cos(i*math.tau/N)
                +v*math.sin(i*math.tau/N)
            )

            hit,where,_,_=obj.ray_cast(
                inv@center,
                (inv.to_3x3()@direction).normalized()
            )

            require(
                hit,
                'Neck surface does not enclose the bone'
            )

            world=obj.matrix_world@where
            rad=(world-center).length

            require(
                size*.006<=rad<=size*.095,
                'Neck fit outside anatomical bounds'
            )

            points.append(
                rounded(world+direction*rad*.13)
            )

            radii.append(rad)

        rows.append(dict(
            center=rounded(center),
            points=points
        ))

    require(
        max(radii)/min(radii)<2.4,
        'Neck shape too irregular for automatic collar'
    )

    radius=sum(radii)/len(radii)

    require(
        (end-start).length*.5>=radius*.23,
        'Neck rows would overlap'
    )

    return dict(
        bone=bone.name,
        rows=rows,
        up=rounded(up),
        radius=round(radius,6),
        direction=rounded(
            (
                rig.matrix_world.to_3x3()@Vector((0,-1,0))
            ).normalized()
        )
    )


def build(rig,plan):

    require(
        OBJECT not in bpy.data.objects
        and not any(n in bpy.data.materials for n in MATS),
        'Existing detail name conflict'
    )

    bone=rig.pose.bones[plan['bone']]
    up=Vector(plan['up'])
    radius=plan['radius']

    bind=(
        rig.matrix_world
        @bone.bone.matrix_local
        @bone.matrix.inverted()
        @rig.matrix_world.inverted()
    )

    vertices=[]
    faces=[]
    slots=[]

    def add_face(indices,mat):
        faces.append(indices)
        slots.append(mat)

    def add_vertex(p):
        vertices.append(bind@p)
        return len(vertices)-1

    for row in plan['rows']:

        center=Vector(row['center'])
        points=[Vector(p) for p in row['points']]
        offset=len(vertices)

        # Construct the fitted gold band.

        for point in points:

            direction=(point-center).normalized()

            for j in range(8):

                angle=j*math.tau/8

                add_vertex(
                    point+radius*.043*(
                        up*math.cos(angle)
                        +direction*math.sin(angle)
                    )
                )

        for i in range(N):

            for j in range(8):

                add_face([
                    offset+i*8+j,
                    offset+((i+1)%N)*8+j,
                    offset+((i+1)%N)*8+(j+1)%8,
                    offset+i*8+(j+1)%8
                ],0)

        # Construct the faceted turquoise stones.

        for i in range(0,N,2):

            point=points[i]
            normal=(point-center).normalized()
            side=up.cross(normal).normalized()

            c=point+normal*radius*.045
            w=radius*.095

            indices=[]

            for j in range(8):

                angle=j*math.tau/8

                indices.append(add_vertex(
                    c+w*(
                        up*math.cos(angle)
                        +side*math.sin(angle)
                    )
                ))

            top=add_vertex(c+normal*w*.7)
            bottom=add_vertex(c-normal*w*.35)

            for j in range(8):

                add_face([
                    indices[j],
                    indices[(j+1)%8],
                    top
                ],1)

                add_face([
                    indices[(j+1)%8],
                    indices[j],
                    bottom
                ],1)

    mesh=bpy.data.meshes.new(OBJECT)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()

    obj=bpy.data.objects.new(OBJECT,mesh)
    scene.collection.objects.link(obj)

    # Editable gold and turquoise materials.

    for name,color,metallic in zip(
        MATS,
        ('#B78A43','#36A6A4'),
        (.78,.15)
    ):

        mat=bpy.data.materials.new(name)
        mat.use_nodes=True

        shader=mat.node_tree.nodes.get('Principled BSDF')

        shader.inputs['Base Color'].default_value=linear_color(color)
        shader.inputs['Metallic'].default_value=metallic
        shader.inputs['Roughness'].default_value=.32

        mesh.materials.append(mat)

    for poly,slot in zip(mesh.polygons,slots):
        poly.material_index=slot

    # Bind the independent accessory to the existing neck.

    group=obj.vertex_groups.new(name=bone.name)

    group.add(
        list(range(len(mesh.vertices))),
        1,
        'REPLACE'
    )

    mod=obj.modifiers.new(
        'Athena existing neck deformation',
        'ARMATURE'
    )

    mod.object=rig

    return verify_detail(rig,plan)


def verify_detail(rig,plan):

    obj=bpy.data.objects.get(OBJECT)

    require(
        obj and obj.type=='MESH' and not obj.hide_render,
        'Missing visible saved jewelry geometry'
    )

    require(
        len(obj.modifiers)==1
        and obj.modifiers[0].type=='ARMATURE'
        and obj.modifiers[0].object==rig,
        'Jewelry rig binding missing'
    )

    require(
        len(obj.vertex_groups)==1
        and obj.vertex_groups[0].name==plan['bone']
        and all(
            len(v.groups)==1
            and v.groups[0].group==0
            and abs(v.groups[0].weight-1)<1e-6
            for v in obj.data.vertices
        ),
        'Invalid jewelry weights'
    )

    require(
        tuple(m.name for m in obj.data.materials)==MATS
        and 0<len(obj.data.vertices)<2000,
        'Invalid accessory mesh'
    )

    for mat,color,metallic in zip(
        obj.data.materials,
        ('#B78A43','#36A6A4'),
        (.78,.15)
    ):

        shader=(
            mat.node_tree.nodes.get('Principled BSDF')
            if mat.node_tree else None
        )

        require(
            shader
            and all(
                abs(a-b)<1e-5
                for a,b in zip(
                    shader.inputs['Base Color'].default_value,
                    linear_color(color)
                )
            )
            and abs(
                shader.inputs['Metallic'].default_value-metallic
            )<1e-5
            and abs(
                shader.inputs['Roughness'].default_value-.32
            )<1e-5,
            'Saved jewelry material changed'
        )

    return dict(
        name=obj.name,
        bone=plan['bone'],
        vertices=len(obj.data.vertices),
        faces=len(obj.data.polygons),
        digest=digest([
            [rounded(v.co) for v in obj.data.vertices],
            [
                (list(p.vertices),p.material_index)
                for p in obj.data.polygons
            ]
        ])
    )


def render(plan,bound):

    center=sum(
        (Vector(row['center']) for row in plan['rows']),
        Vector()
    )/2

    size=plan['radius']*7

    direction=Vector(plan['direction'])
    visible=set(bound)

    for o in scene.objects:
        if o.type=='MESH' and o not in visible:
            o.hide_render=True

    for o in scene.objects:
        if o.type=='LIGHT':
            o.hide_render=True

    cam=bpy.data.objects.new(
        'AthenaDetailPreview',
        bpy.data.cameras.new('AthenaDetailPreview')
    )

    scene.collection.objects.link(cam)

    cam.location=center+direction*size*3

    cam.rotation_euler=(
        center-cam.location
    ).to_track_quat('-Z','Y').to_euler()

    cam.data.type='ORTHO'
    cam.data.ortho_scale=size
    cam.data.clip_start=size*.001
    cam.data.clip_end=size*20

    scene.camera=cam

    scene.world=bpy.data.worlds.new('AthenaDetailWorld')
    scene.world.use_nodes=True

    scene.world.node_tree.nodes[
        'Background'
    ].inputs[0].default_value=(.5,.5,.5,1)

    scene.world.node_tree.nodes[
        'Background'
    ].inputs[1].default_value=.6

    for i,offset in enumerate(
        ((1,-2,2),(-1,-1,1),(0,2,1))
    ):

        light=bpy.data.lights.new(
            'AthenaDetailLight'+str(i),
            'AREA'
        )

        light.energy=100*size*size
        light.size=size

        ob=bpy.data.objects.new(light.name,light)
        scene.collection.objects.link(ob)

        ob.location=center+Vector(offset)*size

        ob.rotation_euler=(
            center-ob.location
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
        'Preview render failed'
    )


def remove_detail():

    obj=bpy.data.objects[OBJECT]
    mesh=obj.data

    bpy.data.objects.remove(obj,do_unlink=True)
    bpy.data.meshes.remove(mesh)

    for name in MATS:
        bpy.data.materials.remove(bpy.data.materials[name])


try:

    if mode in ('verify','after'):

        scene.frame_set(scene.frame_start)

        rig,bound,_=snapshot()

        plan=r['inspection']['fit']

        require(
            verify_detail(rig,plan)==r['built'],
            'Saved accessory geometry changed'
        )

        views=[
            a.spaces.active.shading.type
            for screen in bpy.data.screens
            for a in screen.areas
            if a.type=='VIEW_3D'
        ]

        if mode=='after':

            render(plan,bound)

            result={'rendered':True}

        else:

            # In this unsaved verification process only,
            # exclude the added detail and verify the original.

            remove_detail()

            rig,bound,m=inspect()

            check_manifest(
                m,r['inspection']['manifest']
            )

            require(
                fit(rig,bound,m)==plan,
                'Neck fit changed after reopening'
            )

            result={
                'verified':True,
                'viewport':'Material Preview'
                if views and all(v=='MATERIAL' for v in views)
                else 'Use Z then Material Preview'
            }

    else:

        rig,bound,m=inspect()
        plan=fit(rig,bound,m)

        if mode=='inspect':

            result=dict(manifest=m,fit=plan)

        else:

            check_manifest(
                m,r['inspection']['manifest']
            )

            require(
                plan==r['inspection']['fit'],
                'Approved neck fit changed'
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
                    and Path(output).resolve()
                    !=Path(bpy.data.filepath).resolve(),
                    'Refusing overwrite'
                )

                require(
                    'FINISHED' in bpy.ops.wm.save_as_mainfile(
                        filepath=output,
                        relative_remap=True
                    ),
                    'Saving detail copy failed'
                )

            else:

                raise ValueError('Unknown detail operation')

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