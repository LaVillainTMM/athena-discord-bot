"""Optional Stage 2AH22 sculpt vocabulary. Values are artist controls, not measured likeness."""
import math

RING_SEGMENTS=64
PROFILE_SUBDIVISIONS=5
TORSO_RINGS=4*PROFILE_SUBDIVISIONS+1

FIELDS={
    'cheek_relief':(0.,.035,.018),
    'brow_relief':(0.,.025,.012),
    'chin_projection':(-.025,.035,.012),
    'socket_depth':(0.,.030,.012),
    'nose_bridge':(.75,1.25,1.),
    'lip_cupid':(0.,.35,.15),
    'waist_curve':(.85,1.15,1.),
    'cloth_fold':(0.,.035,.012),
    'limb_taper':(.85,1.15,1.),
    'hair_flow':(-.12,.12,.04),
    'hair_ridge':(0.,.045,.025),
}
FACE=('cheek_relief','brow_relief','chin_projection','socket_depth','nose_bridge','lip_cupid')
BODY=('waist_curve','cloth_fold','limb_taper')
HAIR=('hair_flow','hair_ridge')
VISIBLE={
    'front':FACE+BODY+HAIR,
    'face':FACE+HAIR,
    'back':BODY+HAIR,
    'left':('chin_projection','nose_bridge','cheek_relief','brow_relief','socket_depth','waist_curve','cloth_fold','limb_taper')+HAIR,
    'right':('chin_projection','nose_bridge','cheek_relief','brow_relief','socket_depth','waist_curve','cloth_fold','limb_taper')+HAIR,
}

def defaults(): return {k:v[2] for k,v in FIELDS.items()}

def profile(rings,subdivisions=PROFILE_SUBDIVISIONS):
    """Shape-preserving Hermite interpolation of z/radii/centre.
    Preserve every anchor exactly, never overshoot adjacent values, avoid pinched seams.
    """
    if type(subdivisions) is not int or not 1<=subdivisions<=8 or len(rings)<2:
        raise ValueError('Invalid sculpt profile')
    if any(len(r)!=4 or any(not math.isfinite(v) for v in r) or min(r[1:3])<=0 for r in rings):
        raise ValueError('Invalid profile anchor')
    if any(a[0]>=b[0] for a,b in zip(rings,rings[1:])): raise ValueError('Nonascending profile')
    z=[r[0] for r in rings]; n=len(rings)
    h=[b-a for a,b in zip(z,z[1:])]
    slopes=[]
    for k in range(1,4):
        d=[(rings[i+1][k]-rings[i][k])/h[i] for i in range(n-1)]
        m=[d[0]]
        for i in range(1,n-1):
            if d[i-1]*d[i]<=0: m.append(0.)
            else:
                w1=2*h[i]+h[i-1];w2=h[i]+2*h[i-1]
                m.append((w1+w2)/(w1/d[i-1]+w2/d[i]))
        m.append(d[-1]);slopes.append(m)
    out=[]
    for i in range(n-1):
        for j in range(subdivisions):
            if j==0: out.append(tuple(rings[i]));continue
            t=j/subdivisions;t2=t*t;t3=t2*t
            vals=[]
            for k,m in enumerate(slopes,1):
                a,b=rings[i][k],rings[i+1][k]
                v=(2*t3-3*t2+1)*a+(t3-2*t2+t)*h[i]*m[i]+(-2*t3+3*t2)*b+(t3-t2)*h[i]*m[i+1]
                vals.append(max(min(a,b),min(max(a,b),v)))
            out.append((z[i]+h[i]*t,*vals))
    return out+[tuple(rings[-1])]

def gauss(x,z,cx,cz,sx,sz):
    return math.exp(-((x-cx)/sx)**2-((z-cz)/sz)**2)

def head_relief(x,y,z,hz,hh,f):
    """Front-only, symmetric shallow anatomical accents in height units."""
    if y>=0: return 0.
    u=abs(x)/hh;v=(z-hz)/hh
    # Fade naturally at the side and crown. Negative result shifts toward front (-Y).
    facing=min(1.,max(0.,-y/(hh*.24)))**2
    chin=f['chin_projection']*gauss(u,v,.0,-.39,.16,.115)
    cheek=f['cheek_relief']*gauss(u,v,.23,-.08,.13,.13)
    brow=f['brow_relief']*gauss(u,v,.15,.16,.16,.095)
    socket=f['socket_depth']*gauss(u,v,.15,.045,.11,.08)
    return -hh*facing*(chin+cheek+brow-socket)

def hair_displacement(x,y,z,H,extent,f):
    """Small directional S-wave plus fine locks. Keep envelope bounded."""
    angle=math.atan2(y,x); rise=z/max(extent,1e-8)
    wave=f['hair_ridge']*(.65*math.cos(12*angle+4*rise)+.35*math.cos(23*angle-3*rise))
    drift=f['hair_flow']*extent*math.sin(rise*2)*(.5-.5*math.cos(math.pi*min(1,abs(rise))))
    return (x*(1+wave)+drift,y*(1+wave),z)

def limb_surface(name,x,y,z,radius,f):
    """Contour forearms, calves and other limb segments while preserving axial anchors."""
    kind=name.split('.')[0]
    if kind not in ('UpperArm','Forearm','Hand','Thigh','Shin'): return x,y,z
    t=max(-1.,min(1.,z/max(radius,1e-8)))
    # Local -Z is proximal in the existing rig adapter. Avoid changing its exact Z extrema.
    taper={'UpperArm':.18,'Forearm':.30,'Hand':.08,'Thigh':.22,'Shin':.30}[kind]*f['limb_taper']
    swell={'UpperArm':.14,'Forearm':.16,'Hand':.04,'Thigh':.17,'Shin':.18}[kind]
    factor=1-taper*t+swell*math.exp(-((t+.38)/.40)**2)
    if kind=='Hand':
        # Rounded palm with thumb-side contour; not individually articulated fingers.
        x*=1+.10*math.exp(-((t+.10)/.50)**2)
        y*=.87
    return x*factor,y*factor,z
