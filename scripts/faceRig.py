"""Generate and verify Blender shape keys on a disposable avatar copy."""
import bpy
from desktopFaceRig import face_parts,bounds,delta

def coords(co):
    return (
        float(co.x),
        float(co.z),
        float(co.y)
    )

def build_face(scene,advanced=False):
    for name,keys in face_parts(advanced).items():
        o=scene.objects.get(name)

        if o is None or o.type!='MESH' or o.data.shape_keys:
            raise ValueError('Unsupported face part: '+name)

        basis=o.shape_key_add(
            name='Basis',
            from_mix=False
        )

        points=[coords(v.co) for v in basis.data]
        box=bounds(points)

        for key in keys:
            shape=o.shape_key_add(
                name=key,
                from_mix=False
            )

            shape.slider_min=0
            shape.slider_max=1
            shape.value=0

            for v,p in zip(shape.data,points):
                dx,dz,dy=delta(key,p,box)

                v.co.x+=dx
                v.co.y+=dy
                v.co.z+=dz

    return inspect_face(scene,advanced)

def inspect_face(scene,advanced=False):
    parts=face_parts(advanced)
    result={}

    for o in scene.objects:
        if o.type!='MESH':
            continue

        sk=o.data.shape_keys

        if o.name not in parts:
            if sk is not None:
                raise ValueError('Unexpected shape keys')

            continue

        keys=list(parts[o.name])

        if (not sk
            or sk.animation_data
            or not sk.use_relative
            or list(sk.key_blocks.keys())!=['Basis',*keys]):

            raise ValueError('Wrong face shape keys: '+o.name)

        basis=sk.key_blocks[0]

        points=[coords(v.co) for v in basis.data]
        box=bounds(points)

        if len(points)!=len(o.data.vertices) or any(
            abs(a-b)>1e-6
            for p,v in zip(points,o.data.vertices)
            for a,b in zip(p,coords(v.co))):

            raise ValueError('Face basis changed')

        for key in keys:
            shape=sk.key_blocks[key]

            if (shape.relative_key!=basis
                or shape.value!=0
                or shape.slider_min!=0
                or shape.slider_max!=1
                or shape.mute):

                raise ValueError('Wrong face controls')

            for p,v in zip(points,shape.data):
                d=delta(key,p,box)
                q=coords(v.co)

                if any(abs(a+b-c)>1e-6 for a,b,c in zip(p,d,q)):
                    raise ValueError('Face control geometry changed')

        result[o.name]=keys

    if set(result)!=set(parts):
        raise ValueError('Incomplete facial rig')

    return result