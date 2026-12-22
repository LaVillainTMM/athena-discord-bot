"""Trusted, fixed mesh construction. No generated scripts or external assets."""
import bpy,json,math,sys
from collections import Counter
from pathlib import Path
from mathutils import Vector
sys.path.insert(0,str(Path(__file__).resolve().parent))
from rigCharacter import (mode,req,output,report,scene,meshes,roles,RIG,H,
    fail_if,movement,positions)
from refineCharacter import record
from desktopDetail import checked_plan,chosen,checked_report,verify_added,detail_targets
from desktopEditing import linear_color
from desktopFidelityFields import FIELDS as FIDELITY
from desktopStudioFields import RING_SEGMENTS,TORSO_RINGS
from fidelityMaterial import attach,strength_key

rig=scene.objects[RIG]
action,_,raw=mode.partition(':')
fail_if(action not in ('detail','verify-detail'),'Unknown detail operation')
p=checked_plan(json.loads(raw),req['manifest']['parts'])
parts=chosen(p); t=p['thickness']

def box(points):
    low=Vector([min(v[i] for v in points) for i in range(3)])
    high=Vector([max(v[i] for v in points) for i in range(3)])
    return (low+high)/2,(high-low)/2

def mat(role):
    if role=='hair': return meshes['HairCap'].data.materials[0]
    name='Athena_'+role
    m=bpy.data.materials.get(name)
    if m is not None: return m
    rgba=linear_color(p['trim' if role=='detail_trim' else 'metal'])
    m=bpy.data.materials.new(name); m.use_nodes=True; m.diffuse_color=rgba
    bsdf=m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value=rgba
    bsdf.inputs['Roughness'].default_value=.42 if role=='detail_trim' else .32
    bsdf.inputs['Metallic'].default_value=.65 if role=='detail_metal' else 0
    return m

def mesh(name,verts,faces):
    fail_if(name in meshes or bpy.data.objects.get(name) is not None,'Detail already exists')
    data=bpy.data.meshes.new(name+'Mesh'); data.from_pydata(verts,[],faces)
    fail_if(data.validate(),'Invalid generated mesh')
    data.update()
    obj=bpy.data.objects.new(name,data); scene.collection.objects.link(obj)
    role,bone=parts[name]; data.materials.append(mat(role))
    if scene.get('athena_fidelity')==1:
        key=strength_key(role); strength=scene['athena_surface_strengths'].get(key,0.) if key else 0.
        if key and not FIDELITY[key][0]<=strength<=FIDELITY[key][1]: raise ValueError('Invalid detail surface variation')
        attach(obj,role,strength)
    for f in data.polygons: f.use_smooth=True
    groups={b:obj.vertex_groups.new(name=b) for b in detail_targets(name)}
    if name=='DetailJacket':
        pivot=rig.data.bones['spine'].tail_local.z
        for vert in data.vertices:
            w=max(0,min(1,(vert.co.z-pivot+.06*H)/(.12*H)))
            w=w*w*(3-2*w)
            if w<1: groups['spine'].add([vert.index],1-w,'REPLACE')
            if w>0: groups['chest'].add([vert.index],w,'REPLACE')
    else:
        groups[bone].add(list(range(len(data.vertices))),1,'REPLACE')
    obj.parent=rig
    mod=obj.modifiers.new('Athena Armature','ARMATURE'); mod.object=rig
    mod.use_vertex_groups=True; mod.use_bone_envelopes=False
    meshes[name]=obj; roles[name]=role
    return obj

def ring(name,center,u,v,rx,ry,tube,width,transform=lambda x:x):
    # A rounded closed band with an elliptical center line.
    N=32; M=8; verts=[]; faces=[]
    normal=u.cross(v).normalized()
    for i in range(N):
        a=2*math.pi*i/N
        radial=u*math.cos(a)+v*math.sin(a)
        middle=center+u*(rx*math.cos(a))+v*(ry*math.sin(a))
        for j in range(M):
            b=2*math.pi*j/M
            verts.append(transform(middle+radial*(tube*math.cos(b))+normal*(width*math.sin(b))))
    for i in range(N):
        for j in range(M):
            a=i*M+j; b=((i+1)%N)*M+j; c=((i+1)%N)*M+(j+1)%M; d=i*M+(j+1)%M
            faces.append((a,b,c,d))
    return mesh(name,verts,faces)

def band(name,base,fraction,width):
    o=meshes[base]; c,r=box([v.co for v in o.data.vertices])
    center=c+Vector((0,0,r.z*fraction))
    f=math.sqrt(1-fraction*fraction)
    tube=min(r.x,r.y)*.12*t
    rx=r.x*f+tube*.1; ry=r.y*f+tube*.1
    ring(name,center,Vector((1,0,0)),Vector((0,1,0)),rx,ry,tube,width*t,
         transform=lambda v:o.matrix_world@v)
    return o,center,ry+tube

def ellipsoid(name,center,radii):
    # Rounded solid buckle with pole caps and closed quadrilateral rings.
    N=20; M=8; verts=[center+Vector((0,0,radii.z))]; faces=[]
    for j in range(1,M):
        phi=math.pi*j/M
        for i in range(N):
            a=2*math.pi*i/N
            verts.append(center+Vector((radii.x*math.sin(phi)*math.cos(a),
                radii.y*math.sin(phi)*math.sin(a),radii.z*math.cos(phi))))
    end=len(verts); verts.append(center-Vector((0,0,radii.z)))
    for i in range(N):
        k=(i+1)%N
        faces.append((0,1+i,1+k))
        for j in range(M-2):
            a=1+j*N+i; b=1+j*N+k
            faces.append((a,a+N,b+N,b))
        faces.append((end,1+(M-2)*N+k,1+(M-2)*N+i))
    mesh(name,verts,faces)

def hair():
    c,r=box([meshes['Head'].matrix_world@v.co for v in meshes['Head'].data.vertices])
    cap,cr=box([meshes['HairCap'].matrix_world@v.co for v in meshes['HairCap'].data.vertices])
    brow=max((meshes[n].matrix_world@v.co).z for n in ('Brow.L','Brow.R')
             for v in meshes[n].data.vertices)
    for i in range(5):
        x=(i-2)/2
        start=Vector((c.x+x*r.x*.58,cap.y-cr.y*.77,c.z+r.z*.87))
        end=Vector((c.x+x*r.x*.83+r.x*.10,c.y-r.y*1.01,
                    max(brow+.003*H,c.z+r.z*(.36+abs(x)*.05))))
        mid=(start+end)/2+Vector((r.x*.04,-r.y*.18,0))
        points=[start,start.lerp(mid,.65),mid,mid.lerp(end,.66),end]
        widths=[.50,1,.92,.55,.10]
        verts=[]; faces=[]; N=12
        for j,(pt,f) in enumerate(zip(points,widths)):
            tangent=(points[min(j+1,4)]-points[max(j-1,0)]).normalized()
            u=tangent.cross(Vector((0,1,0))).normalized()
            v=tangent.cross(u).normalized()
            for k in range(N):
                a=2*math.pi*k/N
                verts.append(pt+u*(r.x*.22*f*t*math.cos(a))+v*(r.y*.105*f*t*math.sin(a)))
        for j in range(4):
            for k in range(N):
                a=j*N+k; b=j*N+(k+1)%N
                faces.append((a,b,b+N,a+N))
        faces.extend((tuple(reversed(range(N))),tuple(range(4*N,5*N))))
        mesh('DetailHair.'+str(i+1),verts,faces)

def jacket():
    # Preserve the exact torso rings, including the opt-in contoured studio profile.
    torso=meshes['Torso']; studio=scene.get('athena_studio_sculpt')==1
    count=TORSO_RINGS if studio else 5
    segments=len(torso.data.vertices)//count
    allowed=(RING_SEGMENTS,) if studio else (24,48)
    fail_if(segments not in allowed or len(torso.data.vertices)!=count*segments,'Unsupported torso topology for jacket')
    rows=[]
    for j in range(count):
        points=[torso.matrix_world@torso.data.vertices[j*segments+i].co for i in range(segments)]
        fail_if(max(v.z for v in points)-min(v.z for v in points)>1e-5,'Torso rings changed')
        c=sum(points,Vector())/segments
        rows.append((c,points))
    # Leave a four-segment opening at the front, around -Y.
    start=round(segments*20/24); end=round(segments*40/24)
    angles=[i%segments for i in range(start,end+1)]
    N=len(angles); K=len(rows); verts=[]; faces=[]
    for factor in (1+.01*t,1+.065*t):
        for c,points in rows:
            for i in angles:
                verts.append(c+(points[i]-c)*factor)
    shift=N*K
    for j in range(K-1):
        for i in range(N-1):
            a=j*N+i; b=a+1; face=(a,b,b+N,a+N)
            faces.extend((tuple(reversed(face)),tuple(x+shift for x in face)))
        for i in (0,N-1):
            a=j*N+i; face=(a,a+N,a+N+shift,a+shift)
            faces.append(face if i==0 else tuple(reversed(face)))
    for j in (0,K-1):
        for i in range(N-1):
            a=j*N+i; face=(a,a+1,a+1+shift,a+shift)
            faces.append(face if j==K-1 else tuple(reversed(face)))
    mesh('DetailJacket',verts,faces)

def construct():
    if 'jacket' in p['groups']: jacket()
    if 'collar' in p['groups']: band('DetailCollar','Neck',-.12,.011*H)
    if 'belt' in p['groups']:
        o,c,r=band('DetailBelt','Pelvis',.05,.012*H)
        center=o.matrix_world@(c+Vector((0,-r-.003*H,0)))
        ellipsoid('DetailBuckle',center,Vector((.019*H,.007*H,.013*H)))
    for s in ('L','R'):
        if 'cuffs' in p['groups']: band('DetailCuff.'+s,'Forearm.'+s,.55,.010*H)
        if 'boots' in p['groups']: band('DetailBoot.'+s,'Shin.'+s,.43,.015*H)
        if 'earrings' in p['groups']:
            ear=meshes['Ear.'+s]
            c,r=box([ear.matrix_world@v.co for v in ear.data.vertices])
            c+=Vector((0,-r.y*.65,-r.z*1.05))
            ring('DetailEarring.'+s,c,Vector((1,0,0)),Vector((0,0,1)),
                 .006*H,.009*H,.0017*H*t,.0017*H*t)
    if 'fringe' in p['groups']: hair()
    bpy.context.view_layer.update()

def details():
    result={}
    for n,(role,bone) in parts.items():
        o=meshes[n]; edges=Counter()
        for f in o.data.polygons:
            vs=list(f.vertices)
            fail_if(f.area<=1e-12,'Degenerate detail face')
            for a,b in zip(vs,vs[1:]+vs[:1]): edges[tuple(sorted((a,b)))]+=1
        closed=bool(edges) and set(edges.values())=={2}
        rest=positions(o); moves=[]
        for target in detail_targets(n):
            pb=rig.pose.bones[target]
            try:
                pb.rotation_euler.x=math.radians(20)
                bpy.context.view_layer.update()
                moves.append(movement(rest,positions(o)))
            finally:
                pb.rotation_euler.x=0
                bpy.context.view_layer.update()
            fail_if(movement(rest,positions(o))>.00005,'Detail neutral reset failed')
        moved=min(moves)
        rgba=list(o.data.materials[0].diffuse_color)
        if role=='hair':
            fail_if(o.data.materials[0]!=meshes['HairCap'].data.materials[0],'Hair material changed')
        result[n]=dict(rgba=[round(x,6) for x in rgba],closed=closed,motion=round(moved,6))
    return result

if action=='detail':
    old=record()
    fail_if(old['rig']['manifest']!=req['manifest'] or Path(output).exists(),'Approved source changed')
    construct()
    new=record()
    result=dict(record=new,details=details())
    checked_report(result,old,p)
    bpy.context.preferences.filepaths.save_version=0
    fail_if('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output),'Save failed')
else:
    fail_if(set(meshes)!=set(req['manifest']['parts'])|set(parts),'Reopened mesh set differs')
    result=dict(record=record(),details=details())
with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
