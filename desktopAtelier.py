"""Bounded sculpt controls and connected articulated hands."""
import math

FIELDS={
    'palm_width':(.85,1.15,1.),
    'finger_length':(.85,1.15,1.),
    'palm_depth':(.85,1.15,1.),
    'brow_tilt':(-.25,.25,0.),
    'lip_fullness':(.75,1.25,1.),
    'nose_tip':(.75,1.25,1.)
}

DIGITS={
    'thumb':((-.019,.012),(-.039,.023)),
    'index':((-.016,.036),(-.016,.073)),
    'middle':((-.006,.036),(-.006,.079)),
    'ring':((.004,.036),(.004,.074)),
    'pinky':((.014,.036),(.014,.064))
}

RECTS=[
    (-.022,.022,-.008,.036),
    (-.034,-.022,.006,.028),
    (-.042,-.034,.014,.028),
    (-.020,-.012,.036,.076),
    (-.010,-.002,.036,.082),
    (0.,.008,.036,.077),
    (.010,.018,.036,.067)
]

HAND_KEYS=('palm_width','finger_length','palm_depth')

def defaults():
    return {k:r[2] for k,r in FIELDS.items()}

def controls(values):
    if len(values)!=3 or any(
        type(v) not in (int,float) or
        not math.isfinite(v) or
        not FIELDS[k][0]<=v<=FIELDS[k][1]
        for k,v in zip(HAND_KEYS,values)
    ):
        raise ValueError('Invalid hand controls')
    return tuple(values)

def mapped(x,z,values,side):
    w,l,_=controls(values)
    return (
        (1 if side=='L' else -1)*x*w,
        .036+(z-.036)*l if z>.036 else z
    )

def names(side):
    return tuple(
        d+'_'+str(i)+'.'+side
        for d in DIGITS for i in range(1,4)
    )

def segments(values,side):
    for digit,(a,b) in DIGITS.items():
        for i in range(3):
            points=[]
            for t in (i/3,(i+1)/3):
                x,z=mapped(
                    a[0]+(b[0]-a[0])*t,
                    a[1]+(b[1]-a[1])*t,
                    values,side
                )
                points.append((x,0.,z))
            yield digit+'_'+str(i+1)+'.'+side,*points

def hand_mesh(values,side):
    _,_,depth=controls(values)

    def axis(seq):
        points=sorted(set(seq))
        return sorted(
            points+[(a+b)/2 for a,b in zip(points,points[1:])]
        )

    xs=axis([v for a,b,_,_ in RECTS for v in (a,b)])
    zs=axis([v for _,_,a,b in RECTS for v in (a,b)])

    cells={
        (i,j)
        for i in range(len(xs)-1)
        for j in range(len(zs)-1)
        if any(
            a<(xs[i]+xs[i+1])/2<b and
            c<(zs[j]+zs[j+1])/2<d
            for a,b,c,d in RECTS
        )
    }

    verts=[]
    faces=[]
    indices={}

    def vertex(i,j,k):
        key=(i,j,k)

        if key not in indices:
            x,z=xs[i],zs[j]
            y=.008 if z<=.028 and abs(x)<=.022 else .005 if z<=.036 else .0045
            x,z=mapped(x,z,values,side)

            indices[key]=len(verts)
            verts.append((x,y*depth*k,z))

        return indices[key]

    for i,j in sorted(cells):
        corners=[
            (i,j),(i+1,j),(i+1,j+1),(i,j+1)
        ]

        front=[vertex(a,b,1) for a,b in corners]
        back=[vertex(a,b,-1) for a,b in corners]

        faces.extend((front,back[::-1]))

        for n,neighbor in enumerate(
            ((i,j-1),(i+1,j),(i,j+1),(i-1,j))
        ):
            if neighbor not in cells:
                m=(n+1)%4
                faces.append([
                    front[m],front[n],back[n],back[m]
                ])

    return verts,faces

def weights(x,z,values,side):
    w,l,_=controls(values)

    x=x/w*(1 if side=='L' else -1)
    z=.036+(z-.036)/l if z>.036 else z

    palm='hand.'+side

    if x<-.022 and z<.036:
        digit='thumb'

    elif z>.033:
        digit=min(
            tuple(DIGITS)[1:],
            key=lambda d:abs(x-DIGITS[d][0][0])
        )

    else:
        return {palm:1.}

    a,b=DIGITS[digit]
    dx=b[0]-a[0]
    dz=b[1]-a[1]

    t=max(0.,min(
        1.,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)
    ))

    blend=max(0.,min(1.,t*6))
    u=max(0.,min(2.,t*3-.5))
    i=int(u)
    frac=u-i

    result={
        palm:1-blend,
        digit+'_'+str(i+1)+'.'+side:blend*(1-frac)
    }

    if i<2:
        result[digit+'_'+str(i+2)+'.'+side]=blend*frac

    return {k:v for k,v in result.items() if v>0}

def reference_sheet(folder,refs,images):
    from PIL import Image,ImageOps,ImageDraw
    import hashlib,io,json
    from pathlib import Path

    if len(refs)!=5:
        raise ValueError('Stage 2AH25 requires five saved references')

    canvas=Image.new('RGB',(900,620),'#202832')
    draw=ImageDraw.Draw(canvas)

    for i,r in enumerate(refs):
        raw=images[r['id']]

        if hashlib.sha256(raw).hexdigest()!=r['preview_hash']:
            raise ValueError('Reference preview changed')

        with Image.open(io.BytesIO(raw)) as im:
            thumb=ImageOps.contain(im.convert('RGB'),(280,270))

        x=(i%3)*300
        y=(i//3)*310

        canvas.paste(thumb,(x+(300-thumb.width)//2,y))
        draw.text(
            (x+10,y+280),
            r['id']+' / '+r['view'],
            fill='white'
        )

    folder=Path(folder)
    path=folder/'ReferenceCoverage.png'

    with path.open('xb') as stream:
        canvas.save(stream,format='PNG')

    missing=sorted(
        {'front','side','back','face'}-
        {r['view'] for r in refs}
    )

    result=dict(
        path=str(path),
        sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        missing=missing
    )

    with (folder/'ReferenceCoverage.json').open(
        'x',encoding='utf-8'
    ) as stream:
        json.dump(dict(
            references=refs,
            sheet=result,
            limitations='Assigned view coverage, not pose recognition or likeness.'
        ),stream,indent=2)

    return result
