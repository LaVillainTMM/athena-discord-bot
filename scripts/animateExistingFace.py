
"""Copy-only facial preview using verified existing relative morphs."""

import bpy,sys,json,math,hashlib
from pathlib import Path
from mathutils import Vector

sys.path[:0]=[
    str(Path(__file__).resolve().parents[1]),
    str(Path(__file__).resolve().parent)
]

from continueExistingRig import snapshot,check_manifest
from desktopExistingRig import CLIPS,PREFIX
from animationCompat import object_slot,curves_for_action
from desktopExistingExpression import ALIASES,ACTION,canonical

mode,q,output,report=sys.argv[sys.argv.index('--')+1:]

r=json.loads(Path(q).read_text(encoding='utf-8'))
scene=bpy.context.scene

def need(ok,message):
    if not ok:
        raise ValueError(message)

def digest(value):
    return hashlib.sha256(
        json.dumps(value,sort_keys=True).encode()
    ).hexdigest()

def mesh_digest(ob):
    return digest([
        [
            [round(float(x),6) for x in v.co]
            for v in ob.data.vertices
        ],
        [
            (list(p.vertices),p.material_index)
            for p in ob.data.polygons
        ],
        [
            [
                (
                    ob.vertex_groups[w.group].name,
                    round(w.weight,6)
                )
                for w in v.groups
            ]
            for v in ob.data.vertices
        ]
    ])

def state():

    scene.frame_set(scene.frame_start)

    rig,bound,m=snapshot()

    ad=rig.animation_data

    need(
        ad and ad.action and ad.action.name==PREFIX+'idle',
        'Expected existing idle action'
    )

    costume=bpy.data.objects.get('AthenaCostume_Details')

    need(
        costume in bound
        and mesh_digest(costume)==r['prior']['digest'],
        'Verified costume geometry changed'
    )

    bodies=[
        o for o in bound
        if o.name.lower()=='human' and not o.hide_render
    ]

    need(len(bodies)==1,'Expected one visible Human body')

    body=bodies[0]
    actions={}

    for clip in CLIPS:

        a=bpy.data.actions.get(PREFIX+clip)

        need(a and a.use_fake_user,'Body clip missing')

        actions[a.name]=digest([
            (
                c.data_path,c.array_index,c.mute,
                [
                    (list(k.co),k.interpolation)
                    for k in c.keyframe_points
                ]
            )
            for c in curves_for_action(a,object_slot(a))
        ])

    values={
        o.name:{
            k.name:round(k.value,6)
            for k in o.data.shape_keys.key_blocks
        }
        for o in bound if o.data.shape_keys
    }

    graphs={
        m.name:digest(sorted(
            (
                l.from_node.name,l.from_socket.identifier,
                l.to_node.name,l.to_socket.identifier
            )
            for l in m.node_tree.links
        ))
        for m in bpy.data.materials if m.node_tree
    }

    return rig,bound,body,dict(
        manifest=m,
        actions=actions,
        values=values,
        graphs=graphs
    )

def inspect():

    rig,bound,body,inv=state()

    sk=body.data.shape_keys

    need(
        sk and sk.use_relative and body.data.users==1,
        'No compatible relative facial morph library'
    )

    need(
        sk.animation_data is None,
        'Existing facial animation or drivers protected'
    )

    need(
        ACTION not in bpy.data.actions
        and not any(
            k.name.startswith(PREFIX)
            for k in sk.key_blocks
        ),
        'Expression action or morph already present'
    )

    head=rig.data.bones[
        inv['manifest']['controls']['head']['name']
    ]

    desc={
        head.name,
        *[b.name for b in head.children_recursive]
    }

    eyes=[]

    for side in ('l','r'):

        aliases={
            'eye'+side,
            'eyeball'+side,
            side+'eye',
            'eye'+('left' if side=='l' else 'right')
        }

        found=[
            b for b in head.children_recursive
            if canonical(b.name) in aliases
        ]

        need(
            len(found)==1,
            'Unique left and right eye landmarks required'
        )

        eyes.append(rig.matrix_world@found[0].head_local)

    a,b=eyes

    d=(a-b).length
    center=(a+b)/2

    up=(
        rig.matrix_world.to_3x3()@Vector((0,0,1))
    ).normalized()

    side=(a-b).normalized()

    need(
        abs(up.dot(side))<.25 and d>1e-5,
        'Invalid eye spacing'
    )

    front=side.cross(up).normalized()

    if front.dot(
        rig.matrix_world.to_3x3()@Vector((0,-1,0))
    )<0:

        front=-front

    groups={
        g.index for g in body.vertex_groups
        if g.name in desc
    }

    basis=sk.reference_key
    roles={}
    held={}

    for role,names in ALIASES.items():

        matches=[
            k for k in sk.key_blocks
            if canonical(k.name) in names
        ]

        if len(matches)!=1:

            held[role]='missing or ambiguous target'
            continue

        key=matches[0]

        if (
            key.relative_key!=basis
            or key.mute
            or key.vertex_group
            or abs(key.value)>1e-6
            or key.slider_min>0
            or key.slider_max<1
        ):

            held[role]='not an inactive, unmasked basis-relative morph'
            continue

        count=0
        peak=0.
        valid=True

        for i,(p,q) in enumerate(
            zip(basis.data,key.data)
        ):

            delta=(
                body.matrix_world.to_3x3()@(q.co-p.co)
            ).length

            if delta<d*1e-5:
                continue

            v=body.matrix_world@p.co-center

            z=v.dot(up)/d
            x=v.dot(side)/d

            w=sum(
                g.weight
                for g in body.data.vertices[i].groups
                if g.group in groups
            )

            lower=role in (
                'A','O','E','M','Smile','Frown'
            )

            zone=(
                -1.65<=z<=-.12
                if lower
                else -.48<=z<=.85
            )

            if (
                not zone
                or abs(x)>1.2
                or abs(v.dot(front))>d*1.8
                or w<.55
                or not math.isfinite(delta)
                or delta>d*.65
            ):

                valid=False
                break

            count+=1
            peak=max(peak,delta)

        if not valid or not count:

            held[role]=(
                'deformation is absent or outside '
                'conservative facial bounds'
            )

            continue

        roles[role]=dict(
            source=key.name,
            vertices=count,
            peak=round(peak,7)
        )

    if 'Blink' in roles:

        for name in ('Blink.L','Blink.R'):

            if name in roles:

                held[name]='combined blink selected'
                roles.pop(name)

    need(
        roles,
        'No verified existing facial morphs; '
        'compatible expressions must be authored first'
    )

    step=min(
        6,
        (scene.frame_end-scene.frame_start)//(
            2*len(roles)+1
        )
    )

    need(step>=2,'Timeline too short for expression preview')

    schedule=[[scene.frame_start,None]]

    for i,name in enumerate(roles):

        schedule.extend([
            [scene.frame_start+(2*i+1)*step,name],
            [scene.frame_start+(2*i+2)*step,None]
        ])

    inv['plan']=dict(
        roles=roles,
        held=held,
        schedule=schedule,
        center=list(center),
        front=list(front),
        spacing=d
    )

    return rig,bound,body,inv

def face_curves(sk):

    ad=sk.animation_data

    need(
        ad and ad.action and ad.action.name==ACTION,
        'Expected facial preview action'
    )

    a=ad.action
    slots=getattr(a,'slots',None)

    if slots is None:
        return list(a.fcurves)

    need(
        len(slots)==1
        and slots[0].target_id_type=='KEY'
        and ad.action_slot==slots[0],
        'Unexpected facial action slot'
    )

    need(
        len(a.layers)==1
        and len(a.layers[0].strips)==1,
        'Unexpected facial action layers'
    )

    strip=a.layers[0].strips[0]

    need(
        strip.type=='KEYFRAME'
        and len(strip.channelbags)==1,
        'Unexpected facial action strip'
    )

    bag=strip.channelbag(slots[0],ensure=False)

    need(
        bag is not None,
        'Missing facial animation channelbag'
    )

    return list(bag.fcurves)

def build(body,plan):

    sk=body.data.shape_keys

    for role,v in plan['roles'].items():

        key=body.shape_key_add(
            name=PREFIX+role,
            from_mix=False
        )

        source=sk.key_blocks[v['source']]

        for p,q in zip(key.data,source.data):

            p.co=q.co

    for frame,role in plan['schedule']:

        for name in plan['roles']:

            k=sk.key_blocks[PREFIX+name]

            k.value=.8 if name==role else 0.

            need(
                k.keyframe_insert(
                    data_path='value',
                    frame=frame
                ),
                'Facial keyframe failed'
            )

    a=sk.animation_data.action

    a.name=ACTION
    a.use_fake_user=True

    for c in face_curves(sk):

        for k in c.keyframe_points:

            k.interpolation='LINEAR'

        c.update()

    scene.frame_set(scene.frame_start)

    return dict(
        roles=plan['roles'],
        held=plan['held'],
        action=ACTION,
        frames=plan['schedule'],
        mouth_ready=all(
            k in plan['roles']
            for k in ('A','O','E','M')
        ),
        blink_ready=(
            'Blink' in plan['roles']
            or all(
                k in plan['roles']
                for k in ('Blink.L','Blink.R')
            )
        )
    )

def points(body):

    bpy.context.view_layer.update()

    o=body.evaluated_get(
        bpy.context.evaluated_depsgraph_get()
    )

    return [
        o.matrix_world@v.co
        for v in o.data.vertices
    ]

def verify(body,plan):

    sk=body.data.shape_keys

    expected={
        sk.key_blocks[PREFIX+name].path_from_id('value'):name
        for name in plan['roles']
    }

    cs=face_curves(sk)

    need(
        sk.animation_data.action.use_fake_user,
        'Facial action not retained'
    )

    need(
        len(cs)==len(expected)
        and {c.data_path for c in cs}==set(expected),
        'Facial action channels changed'
    )

    for c in cs:

        need(
            not c.mute
            and not c.modifiers
            and len(c.keyframe_points)==len(plan['schedule']),
            'Unexpected facial curve structure'
        )

        for k,(frame,role) in zip(
            c.keyframe_points,plan['schedule']
        ):

            need(
                abs(k.co.x-frame)<1e-5
                and abs(
                    k.co.y-(
                        .8 if role==expected[c.data_path] else 0
                    )
                )<1e-5
                and k.interpolation=='LINEAR',
                'Facial keyframes changed'
            )

    for frame,role in plan['schedule']:

        scene.frame_set(frame)

        need(
            all(
                abs(
                    sk.key_blocks[PREFIX+n].value
                    -(.8 if role==n else 0)
                )<1e-5
                for n in plan['roles']
            ),
            'Saved facial action does not evaluate as expected'
        )

    scene.frame_set(scene.frame_start)

    # Isolate face movement from skeletal movement.

    action=sk.animation_data.action

    sk.animation_data.action=None

    scene.frame_set(scene.frame_start)

    keys={
        name:sk.key_blocks[PREFIX+name]
        for name in plan['roles']
    }

    for name,k in keys.items():

        old=sk.key_blocks[
            plan['roles'][name]['source']
        ]

        need(
            all(
                (p.co-q.co).length<=1e-7
                for p,q in zip(k.data,old.data)
            ),
            'Facial target changed'
        )

        k.value=0.

    neutral=points(body)
    motion={}

    for name,k in keys.items():

        k.value=.8

        posed=points(body)

        k.value=0.

        need(
            len(posed)==len(neutral),
            'Evaluated topology changed'
        )

        peak=max(
            (p-q).length
            for p,q in zip(posed,neutral)
        )

        need(
            math.isfinite(peak)
            and plan['spacing']*1e-5<peak<plan['spacing'],
            'No safe evaluated facial deformation'
        )

        motion[name]=round(peak,7)

    sk.animation_data.action=action

    if getattr(action,'slots',None) is not None:

        sk.animation_data.action_slot=action.slots[0]

    scene.frame_set(scene.frame_start)

    return motion

def render(plan,bound,body,posed=False):

    if posed:

        sk=body.data.shape_keys

        role=(
            'A' if 'A' in plan['roles']
            else next(iter(plan['roles']))
        )

        sk.animation_data.action=None

        scene.frame_set(scene.frame_start)

        for name in plan['roles']:

            sk.key_blocks[PREFIX+name].value=(
                .8 if name==role else 0.
            )

    c=Vector(plan['center'])
    f=Vector(plan['front'])
    size=plan['spacing']*3.6

    for o in scene.objects:

        if o not in bound:

            o.hide_render=True

    cam=bpy.data.objects.new(
        'ExpressionPreview',
        bpy.data.cameras.new('ExpressionPreview')
    )

    scene.collection.objects.link(cam)

    cam.location=c+f*size*3

    cam.rotation_euler=(
        c-cam.location
    ).to_track_quat('-Z','Y').to_euler()

    cam.data.type='ORTHO'
    cam.data.ortho_scale=size

    scene.camera=cam

    scene.world=bpy.data.worlds.new(
        'ExpressionPreviewWorld'
    )

    scene.world.use_nodes=True

    scene.world.node_tree.nodes[
        'Background'
    ].inputs[1].default_value=.6

    for i,off in enumerate(
        ((1,-2,2),(-1,-1,1))
    ):

        l=bpy.data.lights.new(
            'ExpressionLight'+str(i),
            'AREA'
        )

        l.energy=150*size*size
        l.size=size

        ob=bpy.data.objects.new(l.name,l)

        scene.collection.objects.link(ob)

        ob.location=c+Vector(off)*size

        ob.rotation_euler=(
            c-ob.location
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

    need(
        not Path(output).exists(),
        'Refusing render overwrite'
    )

    need(
        'FINISHED' in bpy.ops.render.render(
            write_still=True
        ),
        'Face render failed'
    )

try:

    if mode in ('verify','after'):

        rig,bound,body,inv=state()

        approved=r['inspection']
        plan=approved['plan']

        motion=verify(body,plan)

        need(
            inv['actions']==approved['actions'],
            'Existing body actions changed'
        )

        if mode=='after':

            render(plan,bound,body,True)

            result={'rendered':True}

        else:

            sk=body.data.shape_keys
            a=sk.animation_data.action

            sk.animation_data_clear()

            bpy.data.actions.remove(a)

            for name in plan['roles']:

                body.shape_key_remove(
                    sk.key_blocks[PREFIX+name]
                )

            _,_,_,again=inspect()

            check_manifest(
                again['manifest'],
                approved['manifest']
            )

            need(
                again['graphs']==approved['graphs']
                and again['values']==approved['values']
                and again['plan']==plan,
                'Original facial data changed'
            )

            result={
                'verified':True,
                'motion':motion
            }

    else:

        rig,bound,body,inv=inspect()

        plan=inv['plan']

        if mode=='inspect':

            result=inv

        else:

            need(
                json.loads(json.dumps(inv))==r['inspection'],
                'Approved face inspection changed'
            )

            if mode=='before':

                render(plan,bound,body)

                result={'rendered':True}

            elif mode=='build':

                result=build(body,plan)

                verify(body,plan)

                bpy.context.preferences.filepaths.save_version=0

                need(
                    not Path(output).exists()
                    and Path(output).resolve()!=
                        Path(bpy.data.filepath).resolve(),
                    'Refusing overwrite'
                )

                need(
                    'FINISHED' in bpy.ops.wm.save_as_mainfile(
                        filepath=output,
                        relative_remap=True
                    ),
                    'Save failed'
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
