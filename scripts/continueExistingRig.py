"""Read, retain and animate a compatible existing neutral rig."""
import bpy,json,math,sys,hashlib,os
from pathlib import Path
from mathutils import Quaternion
from array import array

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
sys.path.insert(0,str(Path(__file__).resolve().parent))
from desktopExistingRig import CLIPS,PREFIX
from animationCompat import bound_curves,bind_action

mode,req,output,report=sys.argv[sys.argv.index('--')+1:]
scene=bpy.context.scene
phase='Inspect scene'

def fail(condition,message):
    if condition: raise ValueError(message)

def write(data):
    with open(report,'x',encoding='utf-8') as f: json.dump(data,f,sort_keys=True)

def local(o):
    return not o.library and not o.override_library

def matrix(m):
    return [round(float(x),6) for row in m for x in row]

def snapshot():
    fail(len(scene.objects)>256 or len(bpy.data.libraries)>0,'Unsupported scene size or linked libraries')
    rigs=[o for o in scene.objects if o.type=='ARMATURE']
    fail(len(rigs)!=1,'Exactly one local armature required')
    rig=rigs[0]
    fail(not local(rig) or not local(rig.data) or rig.data.users!=1,'Shared or linked armature')
    fail(len(rig.pose.bones)>512,'Rig exceeds inspection boundary')
    bound=[o for o in scene.objects if o.type=='MESH' and any(m.type=='ARMATURE' and m.object==rig for m in o.modifiers)]
    fail(not bound or any(not local(o) or not local(o.data) for o in bound),'Missing local deforming meshes')
    fail(sum(len(o.data.vertices) for o in bound)>1000000,'Mesh inspection budget exceeded')
    controls={}
    for role,names in [('head',('head','Head')),('spine',('spine03','spine02','spine01','spine','chest'))]:
        for name in names:
            b=rig.pose.bones.get(name)
            if not b or b.constraints or b.rotation_mode not in ('XYZ','XZY','YXZ','YZX','ZXY','ZYX','QUATERNION'): continue
            axis=next((i for i in (0,2,1) if not b.lock_rotation[i]),None)
            if axis is None: continue
            path='rotation_quaternion' if b.rotation_mode=='QUATERNION' else 'rotation_euler'
            controls[role]=dict(name=name,axis=axis,path=path,base=list(getattr(b,path)),mode=b.rotation_mode)
            break
    fail('head' not in controls,'No supported unconstrained head control')
    meshes={}
    for o in sorted(bound,key=lambda o:o.name):
        me=o.data; h=hashlib.sha256()
        coords=array('f',[0.0])*(3*len(me.vertices))
        me.vertices.foreach_get('co',coords); h.update(coords.tobytes())
        loops=array('i',[0])*len(me.loops)
        me.loops.foreach_get('vertex_index',loops); h.update(loops.tobytes())
        for v in me.vertices:
            h.update(repr(tuple((g.group,round(g.weight,6)) for g in v.groups)).encode())
        if me.shape_keys:
            for k in me.shape_keys.key_blocks:
                coords=array('f',[0.0])*(3*len(k.data))
                k.data.foreach_get('co',coords); h.update(coords.tobytes())
        meshes[o.name]=dict(vertices=len(me.vertices),polygons=len(me.polygons),
            digest=h.hexdigest(),groups=[g.name for g in o.vertex_groups],
            materials=[s.material.name if s.material else None for s in o.material_slots],
            modifiers=[(m.name,m.type) for m in o.modifiers],
            shapes=[k.name for k in me.shape_keys.key_blocks] if me.shape_keys else [])
    static=dict(
        bones=[(b.name,b.parent.name if b.parent else None,b.use_deform,matrix(b.matrix_local),
                [c.type for c in rig.pose.bones[b.name].constraints]) for b in rig.data.bones],
        objects=sorted((o.name,o.type,o.parent.name if o.parent else None) for o in scene.objects),
        meshes=meshes,
        materials=sorted((m.name,sorted((n.name,n.type,n.image.name if n.type=='TEX_IMAGE' and n.image else '')
                 for n in m.node_tree.nodes) if m.node_tree else []) for m in bpy.data.materials),
        images=sorted((i.name,bool(i.packed_file)) for i in bpy.data.images)
    )
    missing=sorted(i.name for i in bpy.data.images if i.source=='FILE' and not i.packed_file
        and not os.path.isfile(bpy.path.abspath(i.filepath)))
    def digest(value):
        return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    component_digests={k:digest(v) for k,v in static.items()}
    original_actions=sorted(a.name for a in bpy.data.actions if not a.name.startswith(PREFIX))
    frame=scene.frame_start; step=min(24,(scene.frame_end-frame)//4)
    fail(step<2,'Scene timeline too short')
    return rig,bound,dict(rig=rig.name,bones=len(rig.data.bones),bound=sorted(meshes),
        controls=controls,actions=original_actions,missing=missing,static=component_digests,
        frames=[frame+i*step for i in range(5)])

def check_manifest(actual,approved):
    for field in ('rig','bones','bound','actions','missing','frames'):
        fail(actual[field]!=approved[field],'Project '+field+' changed')
    for field,value in approved['static'].items():
        fail(actual['static'].get(field)!=value,'Project '+field+' data changed')
    fail(set(actual['controls'])!=set(approved['controls']),'Rig controls changed')
    for role,c in actual['controls'].items():
        expected=dict(approved['controls'][role])
        base=expected.pop('base')
        actual_meta=dict(c)
        measured=actual_meta.pop('base')
        fail(actual_meta!=expected,'Rig '+role+' control definition changed')
        fail(len(base)!=len(measured) or not all(math.isclose(a,b,rel_tol=1e-6,abs_tol=2e-6)
             for a,b in zip(base,measured)),'Rig '+role+' neutral pose changed')

def preserve_unused():
    # Preserve source ID blocks which would otherwise be purged on a save.
    for collection in (bpy.data.actions,bpy.data.materials,bpy.data.images):
        for item in collection:
            if item.users==0: item.use_fake_user=True

def pose(c,angle):
    if angle==0: return list(c['base'])
    axis=c['axis']; base=c['base']
    if c['path']=='rotation_quaternion':
        vector=[0.,0.,0.]; vector[axis]=1.
        return list(Quaternion(base) @ Quaternion(vector,math.radians(angle)))
    out=base.copy(); out[axis]+=math.radians(angle); return out

def restore(rig,m):
    rig.animation_data_clear()
    for c in m['controls'].values():
        setattr(rig.pose.bones[c['name']],c['path'],c['base'])
    bpy.context.view_layer.update()

def coordinates(bound):
    dg=bpy.context.evaluated_depsgraph_get()
    result={}
    for o in bound:
        evaluated=o.evaluated_get(dg); me=evaluated.to_mesh()
        try:
            fail(not len(me.vertices),'Empty evaluated mesh')
            step=max(1,len(me.vertices)//1024)
            result[o.name]=[tuple(evaluated.matrix_world @ v.co) for v in (me.vertices[i] for i in range(0,len(me.vertices),step))]
        finally: evaluated.to_mesh_clear()
    return result

def displacement(a,b):
    fail(set(a)!=set(b),'Evaluated meshes changed')
    result=0.
    for k in a:
        fail(len(a[k])!=len(b[k]),'Evaluated topology changed')
        result=max(result,max(math.dist(x,y) for x,y in zip(a[k],b[k])))
    return result

def baseline(rig,bound,m):
    restore(rig,m); points={}
    for f in m['frames']:
        scene.frame_set(f); points[f]=coordinates(bound)
    return points

def angles(clip,role):
    return CLIPS[clip] if role=='head' else tuple(v*.25 for v in CLIPS[clip])

def create(rig,m):
    global phase
    for name in CLIPS:
        phase='Create '+name+' clip'
        restore(rig,m)
        for role,c in m['controls'].items():
            b=rig.pose.bones[c['name']]
            for f,v in zip(m['frames'],angles(name,role)):
                setattr(b,c['path'],pose(c,v))
                fail(not b.keyframe_insert(data_path=c['path'],frame=f,group=b.name),'Cannot insert keyframe')
        action=rig.animation_data.action
        action.name=PREFIX+name; action.use_fake_user=True
        fail(action.name!=PREFIX+name,'Action name conflict')
        for curve in bound_curves(rig,action):
            for k in curve.keyframe_points:k.interpolation='LINEAR'
            curve.update()

def verify(rig,bound,m):
    global phase
    phase='Measure neutral mesh'
    base=baseline(rig,bound,m); results={}
    scale=max(o.dimensions.length for o in bound)
    fail(not math.isfinite(scale) or scale<=0,'Invalid mesh scale')
    for name in CLIPS:
        phase='Verify '+name+' clip'
        restore(rig,m)
        action=bpy.data.actions.get(PREFIX+name)
        fail(action is None or not action.use_fake_user,'Missing retained clip')
        bind_action(rig,action)
        expected={}
        for role,c in m['controls'].items():
            b=rig.pose.bones[c['name']]
            values=[pose(c,v) for v in angles(name,role)]
            for i in range(len(values[0])):
                expected[(b.path_from_id(c['path']),i)]=[p[i] for p in values]
        curves=list(bound_curves(rig,action))
        fail(len(curves)!=len(expected) or {(c.data_path,c.array_index) for c in curves}!=set(expected),'Unexpected action channels')
        for c in curves:
            fail(c.mute or len(c.modifiers) or len(c.keyframe_points)!=5,'Unexpected keyframe layout')
            for k,f,v in zip(c.keyframe_points,m['frames'],expected[(c.data_path,c.array_index)]):
                fail(abs(k.co.x-f)>1e-5 or abs(k.co.y-v)>1e-5 or k.interpolation!='LINEAR','Unexpected keyframe')
        distances=[]
        for f in m['frames']:
            scene.frame_set(f); distances.append(displacement(base[f],coordinates(bound)))
        fail(not all(math.isfinite(v) for v in distances) or max(distances)<scale*1e-5,'No verified mesh movement')
        fail(max(distances)>.25*scale or max(distances[0],distances[-1])>scale*1e-5,'Motion exceeded bounds or failed loop')
        results[name]={'action':action.name,'frames':m['frames'],'curves':len(curves),
            'peak_relative_mesh_motion':round(max(distances)/scale,6)}
    restore(rig,m); bind_action(rig,bpy.data.actions[PREFIX+'idle'])
    scene.frame_set(m['frames'][0])
    return results

if __name__=='__main__':
    try:
        scene.frame_set(scene.frame_start)
        rig,bound,m=snapshot()
        if mode=='inspect':
            fail(rig.animation_data is not None or any(a.name.startswith(PREFIX) for a in bpy.data.actions),'Existing rig actions protected')
            write(m)
        elif mode in ('create','verify'):
            approved=json.loads(Path(req).read_text(encoding='utf-8'))
            # JSON converts tuples to lists, so canonicalize the manifest.
            phase='Compare scene with approved manifest'
            check_manifest(m,approved)
            m=approved
            if mode=='create':
                fail(rig.animation_data is not None or any(a.name.startswith(PREFIX) for a in bpy.data.actions),'Existing rig animation protected')
                fail(Path(output).exists() or Path(output).resolve()==Path(bpy.data.filepath).resolve(),'Refusing overwrite')
                preserve_unused()
                create(rig,m)
            fail(sorted(a.name for a in bpy.data.actions if a.name.startswith(PREFIX))!=sorted(PREFIX+n for n in CLIPS),'Unexpected actions')
            results=verify(rig,bound,m)
            if mode=='create':
                phase='Save separate animation copy'
                bpy.context.preferences.filepaths.save_version=0
                fail('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output,relative_remap=True),'Save failed')
            write(dict(manifest=m,clips=results))
        else: raise ValueError('Unknown operation')
    except Exception as e:
        if not Path(report).exists():
            write({'error':phase+': '+(str(e)[:180] if isinstance(e,ValueError) else type(e).__name__)})
