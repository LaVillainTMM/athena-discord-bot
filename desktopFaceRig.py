"""Bounded face-shape definitions and validation of exported glTF morphs."""
import math,struct

MOUTH=(
    'Athena_A',
    'Athena_O',
    'Athena_E',
    'Athena_M',
    'Athena_Smile',
    'Athena_Frown'
)

FACE_PARTS={'Mouth':MOUTH}

for side in ('L','R'):
    for part in ('Eye','Iris','Pupil'):
        FACE_PARTS[part+'.'+side]=('Athena_Blink',)

    FACE_PARTS['Brow.'+side]=(
        'Athena_BrowUp',
        'Athena_BrowDown'
    )

def bounds(points):
    if not points or not all(
        len(p)==3 and all(math.isfinite(x) and abs(x)<=10 for x in p)
        for p in points):

        raise ValueError('Invalid face vertices')

    low=[min(p[i] for p in points) for i in range(3)]
    hi=[max(p[i] for p in points) for i in range(3)]

    sx,sy=hi[0]-low[0],hi[1]-low[1]

    if not .0001<=sx<=.5 or not .0001<=sy<=.5:
        raise ValueError('Invalid face dimensions')

    return (
        (hi[0]+low[0])/2,
        (hi[1]+low[1])/2,
        sx,
        sy
    )

def delta(name,point,box):
    """Coordinates ordered X, vertical, depth; no depth changes."""
    x,y,_=point
    cx,cy,sx,sy=box

    u=x-cx
    v=y-cy

    if name=='Athena_A':
        return (-.15*u,1.2*v,0)

    if name=='Athena_O':
        return (-.45*u,.8*v,0)

    if name=='Athena_E':
        return (.25*u,-.30*v,0)

    if name=='Athena_M':
        return (.04*u,-.9*v,0)

    if name=='Athena_Smile':
        return (.14*u,.35*sy*(2*u/sx)**2,0)

    if name=='Athena_Frown':
        return (-.06*u,-.28*sy*(2*u/sx)**2,0)

    if name=='Athena_Blink':
        return (0,-.95*v,0)

    if name=='Athena_BrowUp':
        return (0,.55*sy,0)

    if name=='Athena_BrowDown':
        return (0,-.35*sy,0)

    raise ValueError('Unsupported face shape')

def vec3(doc,data,index):
    if type(index) is not int or not 0<=index<len(doc['accessors']):
        raise ValueError('Invalid face accessor')

    a=doc['accessors'][index]

    if (a.get('type')!='VEC3'
        or a.get('componentType')!=5126
        or 'sparse' in a
        or type(a.get('count')) is not int
        or not 8<=a['count']<=20000):

        raise ValueError('Unsupported face accessor')

    vindex=a.get('bufferView')

    if type(vindex) is not int or not 0<=vindex<len(doc['bufferViews']):
        raise ValueError('Invalid face buffer view')

    v=doc['bufferViews'][vindex]

    offset=v.get('byteOffset',0)
    inner=a.get('byteOffset',0)
    size=v.get('byteLength')
    step=v.get('byteStride',12)

    if (v.get('buffer')!=0
        or any(type(x) is not int for x in (offset,inner,size,step))
        or min(offset,inner,size)<0
        or step<12
        or step%4):

        raise ValueError('Wrong face buffer layout')

    start=offset+inner
    end=start+(a['count']-1)*step+12

    if end>min(len(data),offset+size):
        raise ValueError('Face accessor exceeds buffer')

    rows=[
        struct.unpack_from('<fff',data,start+i*step)
        for i in range(a['count'])
    ]

    if not all(math.isfinite(x) and abs(x)<=10 for p in rows for x in p):
        raise ValueError('Invalid face coordinates')

    return rows

def verify_face(doc,data):
    nodes=doc['nodes']
    meshes=doc['meshes']
    found={}

    for node in nodes:
        if 'mesh' not in node:
            continue

        name=node.get('name')
        mesh=meshes[node['mesh']]

        keys=mesh.get('extras',{}).get('targetNames',[])
        primitives=mesh.get('primitives',[])

        if name not in FACE_PARTS:
            if keys or any(p.get('targets') for p in primitives):
                raise ValueError('Unexpected morph mesh')

            continue

        expected=list(FACE_PARTS[name])

        if keys!=expected or mesh.get('weights')!=[0]*len(keys) or len(primitives)!=1:
            raise ValueError('Wrong face targets: '+name)

        if node.get('weights',[0]*len(keys))!=[0]*len(keys):
            raise ValueError('Nonneutral face node')

        prim=primitives[0]

        positions=vec3(doc,data,prim['attributes']['POSITION'])
        box=bounds(positions)

        targets=prim.get('targets',[])

        if len(targets)!=len(keys):
            raise ValueError('Missing face target')

        for key,target in zip(keys,targets):
            if set(target)!={'POSITION'}:
                raise ValueError('Unexpected morph channels')

            offsets=vec3(doc,data,target['POSITION'])

            if len(offsets)!=len(positions):
                raise ValueError('Face vertex count changed')

            if any(
                abs(a-b)>0.00008
                for p,q in zip(positions,offsets)
                for a,b in zip(q,delta(key,p,box))):

                raise ValueError(
                    'Face displacement mismatch: '+name+' '+key)

            if max(abs(x) for q in offsets for x in q)<.0001:
                raise ValueError('Empty facial target')

        found[name]=keys

    if set(found)!=set(FACE_PARTS):
        raise ValueError('Incomplete face rig')

    if any(
        c['target'].get('path')=='weights'
        for a in doc['animations']
        for c in a['channels']):

        raise ValueError('Body animation must not override face controls')

    return found