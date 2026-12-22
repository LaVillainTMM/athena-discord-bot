"""Fixed Blender adapter for the generated segmented Athena blockout."""
import bpy,hashlib,json,math,sys,re
from pathlib import Path
from mathutils import Vector

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopCharacterRig import RIG,PARENTS,ATELIER_PARENTS,parents_for,probes_for,expected_parts,targets,checked_manifest,checked_result
sys.path.insert(0,str(Path(__file__).resolve().parent))
from fidelityMaterial import payload as fidelity_payload
from desktopAtelier import controls,segments,weights as hand_weights

mode,request,output,report=sys.argv[sys.argv.index('--')+1:]
req=json.loads(Path(request).read_text(encoding='utf-8'))
if set(req)!={'spec_hash','manifest'} or not re.fullmatch(r'[a-f0-9]{64}',req['spec_hash']):
    raise ValueError('Wrong request')
scene=bpy.context.scene
if scene.get('athena_spec_hash')!=req['spec_hash']: raise ValueError('Wrong reference specification')
meshes={o.name:o for o in scene.objects if o.type=='MESH'}
roles=expected_parts(meshes)
H=max((meshes['Head'].matrix_world@v.co).z for v in meshes['Head'].data.vertices)

def vec(v): return [round(float(x),6) for x in v]
def center(name): return meshes[name].matrix_world.translation.copy()
def digest(data): return hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()
def fail_if(test,message):
    if test: raise ValueError(message)

def segment(name,overlap):
    o=meshes[name]
    radius=(max(v.co.z for v in o.data.vertices)-min(v.co.z for v in o.data.vertices))/2
    axis=(o.matrix_world.to_3x3()@Vector((0,0,1))).normalized()
    half=radius-overlap*H
    fail_if(half<=0,'Invalid limb segment')
    return center(name)-axis*half,center(name)+axis*half

def join(a,b):
    fail_if((a-b).length>.002*H,'Incompatible limb geometry')
    return (a+b)*.5

def layout():
    result={}
    parents=ATELIER_PARENTS if scene.get('athena_atelier')==1 else PARENTS
    def bone(name,a,b):
        result[name]=dict(parent=parents[name],head=vec(a),tail=vec(b))
    def z(v): return Vector((0,0,v))
    chains={}
    for s in ('L','R'):
        a,b=segment('UpperArm.'+s,.022)
        c,d=segment('Forearm.'+s,.013)
        if parents is ATELIER_PARENTS:
            hand=meshes['Hand.'+s]
            controls(list(hand['athena_hand25']))
            e=hand.matrix_world.translation.copy()
            f=hand.matrix_world@Vector((0,0,.036*H))
        else:
            e,f=segment('Hand.'+s,.01)
        g,h=segment('Thigh.'+s,.033)
        i,j=segment('Shin.'+s,.018)
        chains[s]=(a,join(b,c),join(d,e),f,g,join(h,i),j)
    hip=sum(chains[s][4].z for s in chains)/2
    shoulder=sum(chains[s][0].z for s in chains)/2+.02*H
    head_base=min((meshes['Head'].matrix_world@v.co).z for v in meshes['Head'].data.vertices)
    waist=hip+.09*H; chest=shoulder-.09*H
    bone('root',z(0),z(.14*H))
    bone('pelvis',z(hip),z(waist)); bone('spine',z(waist),z(chest))
    bone('chest',z(chest),z(shoulder)); bone('neck',z(shoulder),z(head_base))
    bone('head',z(head_base),z(H))
    for s,(a,b,c,d,g,h,j) in chains.items():
        bone('clavicle.'+s,z(shoulder),a); bone('upper_arm.'+s,a,b)
        bone('forearm.'+s,b,c); bone('hand.'+s,c,d)
        if parents is ATELIER_PARENTS:
            hand=meshes['Hand.'+s]

            for n,u,v in segments(list(hand['athena_hand25']),s):
                bone(n,hand.matrix_world@(Vector(u)*H),hand.matrix_world@(Vector(v)*H))

        bone('thigh.'+s,g,h); bone('shin.'+s,h,j)
        bone('foot.'+s,j,center('Foot.'+s)+Vector((0,-.035*H,0)))
        eye=center('Eye.'+s); bone('eye.'+s,eye,eye+Vector((0,-.04*H,0)))
    return result

def manifest(rigged):
    fail_if(len(bpy.data.scenes)!=1,'Multiple scenes unsupported')
    parts={}; refs={}; cameras=0
    for o in scene.objects:
        fail_if(o.library or o.override_library or o.animation_data or o.constraints,'Linked or animated scene object')
        if o.type=='MESH':
            fail_if(o.data.library or o.data.users!=1 or o.data.shape_keys or len(o.data.materials)!=1,'Unsupported mesh')
            if not rigged:
                fail_if(o.parent or o.modifiers or o.vertex_groups,'Existing rig or mesh edits')
            mat=o.data.materials[0]
            fail_if(not mat or mat.name!='Athena_'+roles[o.name] or not mat.use_nodes,'Unexpected mesh material')
            bsdf=mat.node_tree.nodes.get('Principled BSDF')
            surface=fidelity_payload(o) if scene.get('athena_fidelity')==1 else None
            fail_if(not bsdf or (surface is None and bsdf.inputs['Base Color'].is_linked) or bsdf.inputs['Roughness'].is_linked,'Unsupported material')
            coords=[vec(v.co) for v in o.data.vertices]
            faces=[list(f.vertices) for f in o.data.polygons]
            transform=[vec(row[:3])+[round(float(row[3]),6)] for row in o.matrix_world]
            shader=[list(mat.diffuse_color),list(bsdf.inputs['Base Color'].default_value),bsdf.inputs['Roughness'].default_value]
            parts[o.name]=dict(vertices=len(coords),faces=len(faces),material=mat.name,digest=digest([coords,faces,transform,shader]+([surface] if surface else [])))
        elif o.type=='EMPTY':
            match=re.fullmatch(r'Reference_(R[1-6])_(front|side|back|face|detail|other)',o.name)
            fail_if(not match or o.empty_display_type!='IMAGE' or not o.data or not o.data.packed_file or not o.hide_render,'Unexpected reference')
            fail_if(match[1] in refs,'Duplicate reference')
            refs[match[1]]=hashlib.sha256(o.data.packed_file.data).hexdigest()
        elif o.type=='CAMERA': cameras+=1
        elif o.type=='ARMATURE' and rigged and o.name==RIG: pass
        else: raise ValueError('Unexpected scene object')
    fail_if(cameras!=1,'Expected one preview camera')
    m=dict(spec_hash=req['spec_hash'],height=round(H,6),parts=parts,references=refs,bones=layout())
    return checked_manifest(m,req['spec_hash'])

def create(m):
    fail_if(Path(output).exists() or bpy.data.objects.get(RIG) is not None,'Refusing overwrite or duplicate rig')
    arm=bpy.data.armatures.new(RIG+'Data')
    rig=bpy.data.objects.new(RIG,arm); scene.collection.objects.link(rig)
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True); bpy.context.view_layer.objects.active=rig
    rig.show_in_front=True; arm.display_type='OCTAHEDRAL'
    bpy.ops.object.mode_set(mode='EDIT')
    for name,parent in parents_for(m['bones']).items():
        b=arm.edit_bones.new(name); b.head=m['bones'][name]['head']; b.tail=m['bones'][name]['tail']
        b.use_deform=name!='root'
        if parent:
            b.parent=arm.edit_bones[parent]
            b.use_connect=(b.head-b.parent.tail).length<.00001
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in rig.pose.bones: pb.rotation_mode='XYZ'
    for name,o in meshes.items():
        groups={n:o.vertex_groups.new(name=n) for n in targets(name,m['bones'])}
        if name.startswith('Hand.') and len(groups)>1:
            for v in o.data.vertices:
                for n,w in hand_weights(
                    v.co.x/H,v.co.z/H,
                    list(o['athena_hand25']),name[-1]
                ).items():
                    groups[n].add([v.index],w,'REPLACE')

        elif name=='Torso':
            pivot=m['bones']['spine']['tail'][2]
            for v in o.data.vertices:
                w=max(0,min(1,((o.matrix_world@v.co).z-pivot+.06*H)/(.12*H)))
                w=w*w*(3-2*w)
                if w<1: groups['spine'].add([v.index],1-w,'REPLACE')
                if w>0: groups['chest'].add([v.index],w,'REPLACE')
        else:
            next(iter(groups.values())).add(list(range(len(o.data.vertices))),1,'REPLACE')
        o.parent=rig
        mod=o.modifiers.new('Athena Armature','ARMATURE'); mod.object=rig
        mod.use_vertex_groups=True; mod.use_bone_envelopes=False
    bpy.context.view_layer.update()

def positions(o):
    ev=o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    return [ev.matrix_world@v.co for v in ev.data.vertices]

def movement(a,b):
    fail_if(len(a)!=len(b),'Evaluated mesh count changed')
    return max((x-y).length for x,y in zip(a,b))/H

def verify(m):
    rig=bpy.data.objects.get(RIG)
    fail_if(not rig or rig.type!='ARMATURE' or rig.animation_data or set(rig.data.bones.keys())!=set(m['bones']),'Invalid rig')
    weights={}
    for name,parent in parents_for(m['bones']).items():
        b=rig.data.bones[name]; pb=rig.pose.bones[name]
        fail_if((b.parent.name if b.parent else None)!=parent or b.use_deform!=(name!='root') or
            (b.head_local-Vector(m['bones'][name]['head'])).length>.00001 or
            (b.tail_local-Vector(m['bones'][name]['tail'])).length>.00001 or pb.constraints or
            pb.location.length>1e-6 or pb.rotation_euler.to_quaternion().angle>1e-6 or
            max(abs(x-1) for x in pb.scale)>1e-6,'Wrong bone rest pose')
        fail_if(pb.rotation_mode!='XYZ','Wrong rotation mode')
    raw={}; rest={}
    for name,o in meshes.items():
        fail_if(o.parent!=rig or len(o.modifiers)!=1 or o.modifiers[0].type!='ARMATURE' or
            o.modifiers[0].object!=rig or not o.modifiers[0].use_vertex_groups or o.modifiers[0].use_bone_envelopes,'Wrong armature attachment')
        allowed=targets(name,m['bones']); mixed=0; weight_rows=[]
        fail_if(set(g.name for g in o.vertex_groups)!=set(allowed),'Wrong weight groups')
        for v in o.data.vertices:
            groups=[g for g in v.groups if g.weight>0]
            fail_if(not groups or any(o.vertex_groups[g.group].name not in allowed for g in groups) or
                abs(sum(g.weight for g in groups)-1)>1e-5,'Unnormalized vertex weights')
            mixed+=len(groups)>1
            weight_rows.append(sorted((o.vertex_groups[g.group].name,round(g.weight,6)) for g in groups))
        if name.startswith('Hand.') and len(allowed)>1:
            fail_if(
                set(n for row in weight_rows for n,w in row if w>0)!=set(allowed),
                'Unweighted finger bone'
            )
        weights[name]=dict(vertices=len(o.data.vertices),mixed=mixed,groups=list(allowed),digest=digest(weight_rows))
        raw[name]=[o.matrix_world@v.co for v in o.data.vertices]
        rest[name]=positions(o)
    rest_error=max(movement(raw[n],rest[n]) for n in meshes)
    moves={}
    for name,(moving,stationary) in probes_for(m['bones']).items():
        pb=rig.pose.bones[name]
        try:
            if name=='root': pb.location.x=.04*H
            else: pb.rotation_euler.x=math.radians(25 if name.startswith(('forearm','shin')) else 15)
            bpy.context.view_layer.update()
            moves[name]=dict(moving=[round(movement(rest[n],positions(meshes[n])),6) for n in moving],
                stationary=round(max((movement(rest[n],positions(meshes[n])) for n in stationary),default=0),6))
        finally:
            pb.location=(0,0,0); pb.rotation_euler=(0,0,0)
            bpy.context.view_layer.update()
    fail_if(max(movement(rest[n],positions(meshes[n])) for n in meshes)>.00005,'Neutral reset failed')
    return checked_result(dict(manifest=m,weights=weights,rest_error=round(rest_error,6),motion=moves),m)

if __name__=='__main__':
    if mode=='inspect':
        result=manifest(False)
    elif mode=='rig':
        m=manifest(False)
        fail_if(m!=req['manifest'],'Approved source differs')
        create(m)
        fail_if(manifest(True)!=m,'Rest geometry changed')
        result=verify(m)
        bpy.context.preferences.filepaths.save_version=0
        if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output): raise RuntimeError('Save failed')
    elif mode=='verify':
        m=manifest(True)
        fail_if(m!=req['manifest'],'Reopened source differs')
        result=verify(m)
    else: raise ValueError('Unknown rig operation')
    with open(report,'x',encoding='utf-8') as f: json.dump(result,f,sort_keys=True)
