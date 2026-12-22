"""Fixed geometry adapter. Adjust a neutral generated rig; no model-generated code."""
import bpy,json,sys
from pathlib import Path
from mathutils import Matrix,Vector
sys.path.insert(0,str(Path(__file__).resolve().parent))
from rigCharacter import (mode,req,output,report,scene,meshes,RIG,H,
    manifest,verify,vec,digest,fail_if)
from fidelityMaterial import payload as fidelity_payload
from desktopCharacterRefine import (checked_plan,checked_record,verify_change,FACE,ARMS,LEGS)

rig=scene.objects.get(RIG)
fail_if(not rig or rig.type!='ARMATURE' or rig.animation_data or len(bpy.data.actions)!=0,
        'Select the neutral unanimated generated rig')
def identity(m):
    return all(abs(m[i][j]-(1 if i==j else 0))<1e-6 for i in range(4) for j in range(4))
fail_if(not identity(rig.matrix_world) or any(not identity(o.matrix_parent_inverse) for o in meshes.values()),
        'Unsupported rig transforms')

def record():
    m=manifest(True); r=verify(m)
    protected={}; bounds={}
    for n,o in meshes.items():
        mat=o.data.materials[0]; bsdf=mat.node_tree.nodes.get('Principled BSDF')
        protected[n]=digest([[list(f.vertices) for f in o.data.polygons],
            mat.name,list(mat.diffuse_color),list(bsdf.inputs['Base Color'].default_value),
            bsdf.inputs['Roughness'].default_value]+([fidelity_payload(o)] if scene.get('athena_fidelity')==1 else []))
        points=[o.matrix_world@v.co for v in o.data.vertices]
        bounds[n]=[[round(f(v[i] for v in points),6) for i in range(3)] for f in (min,max)]
    return checked_record(dict(rig=r,protected=protected,bounds=bounds),m['spec_hash'])

def scale_local(o,x=1,y=1,z=1,pivot=(0,0,0)):
    if (x,y,z)==(1,1,1): return
    for v in o.data.vertices:
        for i,f in enumerate((x,y,z)):
            if f!=1: v.co[i]=pivot[i]+(v.co[i]-pivot[i])*f
    o.data.update()

def face_scale(o,x,y):
    if x==y==1: return
    old=o.matrix_world.copy()
    f=Vector((x,y,1))
    def transform(v): return Vector(tuple(v[i]*f[i] for i in range(3)))
    new=old.copy(); new.translation=transform(old.translation)
    inv=new.inverted()
    for v in o.data.vertices: v.co=inv@transform(old@v.co)
    o.location+=new.translation-old.translation
    o.data.update()

def eye_scale(o,pivot,f):
    if f==1 or f==(1,1,1): return
    factors=(f,f,f) if isinstance(f,(int,float)) else f
    old=o.matrix_world.copy()
    def transform(v): return pivot+Vector(tuple((v[i]-pivot[i])*factors[i] for i in range(3)))
    new=old.copy(); new.translation=transform(old.translation)
    inv=new.inverted()
    for v in o.data.vertices: v.co=inv@transform(old@v.co)
    o.location+=new.translation-old.translation
    o.data.update()

def refine(p,old):
    b=old['rig']['manifest']['bones']
    hip=b['pelvis']['head'][2]; shoulder=b['chest']['tail'][2]
    torso=meshes['Torso']
    if p['shoulder_width']!=1 or p['hip_width']!=1 or p['torso_depth']!=1:
        for v in torso.data.vertices:
            z=(torso.matrix_world@v.co).z
            t=max(0,min(1,(z-hip)/(shoulder-hip)))
            f=p['hip_width']+(p['shoulder_width']-p['hip_width'])*t
            v.co.x*=f; v.co.y*=p['torso_depth']
        torso.data.update()
    scale_local(meshes['Pelvis'],p['hip_width'],p['torso_depth'])
    for s in ('L','R'):
        dx=b['upper_arm.'+s]['head'][0]*(p['shoulder_width']-1)
        for name in ARMS: meshes[name+s].location.x+=dx
        dx=b['thigh.'+s]['head'][0]*(p['hip_width']-1)
        for name in LEGS: meshes[name+s].location.x+=dx
        scale_local(meshes['UpperArm.'+s],p['sleeve_width'],p['sleeve_width'])
        for name in ('Thigh.','Shin.'): scale_local(meshes[name+s],p['leg_width'],p['leg_width'])
    for n,o in meshes.items():
        if n.startswith(FACE): face_scale(o,p['face_width'],p['face_depth'])
    bpy.context.view_layer.update()
    for s in ('L','R'):
        pivot=meshes['Eye.'+s].matrix_world.translation.copy()
        for name in ('Eye.','Iris.','Pupil.'): eye_scale(meshes[name+s],pivot,p['eye_size'])
        scale_local(meshes['Ear.'+s],*(p['ear_size'],)*3)
    scale_local(meshes['Nose'],*(p['nose_size'],)*3)
    scale_local(meshes['Mouth'],p['mouth_width'],z=p.get('mouth_height',1))
    scale_local(meshes['Nose'],p.get('nose_width',1),p.get('nose_depth',1))
    bpy.context.view_layer.update()
    for s in ('L','R'):
        pivot=meshes['Eye.'+s].matrix_world.translation.copy()
        for n in ('Eye.','Iris.','Pupil.'):
            eye_scale(meshes[n+s],pivot,(p.get('eye_width',1),1,p.get('eye_height',1)))
        scale_local(meshes['Brow.'+s],p.get('brow_width',1),z=p.get('brow_height',1))
    o=meshes['Head']
    jaw,cheek=p.get('jaw_width',1),p.get('cheek_width',1)
    if jaw!=1 or cheek!=1:
        lo=min(v.co.z for v in o.data.vertices)
        hi=max(v.co.z for v in o.data.vertices)
        fail_if(hi-lo<.0001,'Invalid head dimensions')
        for v in o.data.vertices:
            t=(v.co.z-lo)/(hi-lo)
            j=max(0,1-t/.45)
            c=max(0,1-abs(t-.48)/.28)
            v.co.x*=1+(jaw-1)*j+(cheek-1)*c
        o.data.update()
    for n in ('HairCap','HairBack'):
        if n in meshes: scale_local(meshes[n],p['hair_volume'],p['hair_volume'])
    if 'HairBack' in meshes and p['hair_length']!=1:
        o=meshes['HairBack']
        top=max(v.co.z for v in o.data.vertices)
        scale_local(o,z=p['hair_length'],pivot=(0,0,top))
    bpy.context.view_layer.update()
    m=manifest(True)
    # Move rest joints along with approved proportional changes.
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True); bpy.context.view_layer.objects.active=rig
    bpy.ops.object.mode_set(mode='EDIT')
    for bone in rig.data.edit_bones: bone.use_connect=False
    for n,bone in rig.data.edit_bones.items():
        bone.head=m['bones'][n]['head']; bone.tail=m['bones'][n]['tail']
    for bone in rig.data.edit_bones:
        if bone.parent: bone.use_connect=(bone.head-bone.parent.tail).length<.00001
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.context.view_layer.update()

if __name__=='__main__':
    old=record()
    if mode=='inspect':
        result=old
    elif mode.startswith('apply:'):
        fail_if(old['rig']['manifest']!=req['manifest'] or Path(output).exists(),'Approved source differs or output exists')
        p=checked_plan(json.loads(mode[6:]),meshes)
        refine(p,old)
        result=record()
        verify_change(old,result,p)
        bpy.context.preferences.filepaths.save_version=0
        fail_if('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output),'Save failed')
    elif mode=='verify':
        result=old
    else: raise ValueError('Unknown refinement operation')
    with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
