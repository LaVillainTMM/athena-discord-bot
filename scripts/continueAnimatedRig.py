"""Append separately named actions to a saved copy; never save a detached original rig."""
import sys,json,hashlib,math
from pathlib import Path
import bpy
sys.path.insert(0,str(Path(__file__).resolve().parent))
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import continueExistingRig as base

mode,req,output,report=sys.argv[sys.argv.index('--')+1:]
scene=bpy.context.scene
phase='Inspect animated project'

def digest(x):
    return hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':')).encode()).hexdigest()

def prop(o,names):
    result={}
    for name in names:
        if hasattr(o,name):
            v=getattr(o,name)
            if isinstance(v,(str,int,float,bool)) or v is None:result[name]=v
    return result

def curve(c):
    return [prop(c,('data_path','array_index','extrapolation','mute','lock')),
            [[list(k.co),list(k.handle_left),list(k.handle_right),k.interpolation,k.handle_left_type,k.handle_right_type] for k in c.keyframe_points],
            [[m.type,prop(m,('mute','influence','use_restricted_range','frame_start','frame_end'))] for m in c.modifiers]]

def action_state(a):
    slots=getattr(a,'slots',None)
    layers=getattr(a,'layers',None)
    if layers and len(layers):
        values=[]
        for layer in layers:
            strips=[]
            for strip in layer.strips:
                base.fail(strip.type!='KEYFRAME','Unsupported non-keyframe action layer')
                strips.append([strip.type,[[bag.slot_handle,[curve(c) for c in bag.fcurves]] for bag in strip.channelbags]])
            values.append([layer.name,strips])
        return [a.name,[[x.identifier,x.target_id_type] for x in slots],values]
    return [a.name,[],[curve(c) for c in getattr(a,'fcurves',[])]]

def strip_state(strip):
    return [prop(strip,('name','type','frame_start','frame_end','action_frame_start','action_frame_end','blend_type','extrapolation','influence','repeat','scale','mute','use_animated_influence','use_animated_time','strip_time')),
            strip.action.name if strip.action else None,
            getattr(getattr(strip,'action_slot',None),'identifier',None),
            [curve(c) for c in getattr(strip,'fcurves',[])],
            [strip_state(x) for x in getattr(strip,'strips',[])]]

def preserved_state(rig,prefix):
    ad=rig.animation_data
    # Driver expressions may depend on scripts; never evaluate arbitrary autoexec.
    # The original bindings are retained, but animated-control testing rejects drivers.
    base.fail(ad is not None and len(ad.drivers)>0,'Rig has drivers; isolated driver-aware animation adapter required')
    binding=None if ad is None else [
        ad.action.name if ad.action else None,getattr(getattr(ad,'action_slot',None),'identifier',None),
        prop(ad,('action_blend_type','action_extrapolation','action_influence','use_nla','use_tweak_mode')),
        [[prop(t,('name','mute','is_solo','lock')), [strip_state(s) for s in t.strips]] for t in ad.nla_tracks]]
    actions=[action_state(a) for a in sorted(bpy.data.actions,key=lambda a:a.name) if not a.name.startswith(prefix)]
    return digest([binding,actions])

def next_prefix():
    names=[a.name for a in bpy.data.actions]
    for i in range(1,101):
        p='AthenaContinued_%03d_'%i
        if not any(n.startswith(p) for n in names):return p
    raise ValueError('No free continuation action namespace')

def canon(v):return json.loads(json.dumps(v))

def inspect_manifest(prefix):
    base.PREFIX=prefix
    rig,bound,m=base.snapshot()
    base.fail(rig.animation_data is not None and getattr(rig.animation_data,'use_tweak_mode',False),'Exit NLA tweak mode first')
    m.update(animated=True,clipPrefix=prefix,originalAnimationDigest=preserved_state(rig,prefix))
    return rig,bound,canon(m)

def check(actual,approved):
    base.check_manifest(actual,approved)
    base.fail(actual['originalAnimationDigest']!=approved['originalAnimationDigest'],'Original active action, NLA tracks or keyframes changed')
    base.fail(actual['clipPrefix']!=approved['clipPrefix'],'Continuation namespace changed')

def append_actions(rig,m):
    # Generate action datablocks on a temporary duplicate; only the duplicate loses animation data.
    clone=rig.copy()
    scene.collection.objects.link(clone)
    try:
        clone.animation_data_clear()
        base.create(clone,m)
    finally:
        bpy.data.objects.remove(clone,do_unlink=True)
        bpy.context.view_layer.update()

try:
    original_frame=scene.frame_current
    scene.frame_set(scene.frame_start)
    if mode=='inspect':
        _,_,m=inspect_manifest(next_prefix())
        base.write(m)
    elif mode in ('create','verify'):
        m=json.loads(Path(req).read_text(encoding='utf-8'))
        prefix=m.get('clipPrefix','')
        base.fail(not isinstance(prefix,str) or not __import__('re').fullmatch(r'AthenaContinued_[0-9]{3}_',prefix) or m.get('animated') is not True,'Invalid continuation manifest')
        rig,bound,actual=inspect_manifest(prefix)
        check(actual,m)
        if mode=='create':
            phase='Append protected motion actions'
            base.fail(any(a.name.startswith(prefix) for a in bpy.data.actions),'Continuation name conflict')
            base.fail(Path(output).exists() or Path(output).resolve()==Path(bpy.data.filepath).resolve(),'Refusing overwrite')
            base.preserve_unused()
            append_actions(rig,m)
            # The original rig's existing animation bindings are still intact.
            scene.frame_set(scene.frame_start)
            _,_,after=inspect_manifest(prefix)
            check(after,m)
            scene.frame_set(original_frame)
            phase='Save separate project with original animation intact'
            bpy.context.preferences.filepaths.save_version=0
            base.fail('FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output,relative_remap=True),'Save failed')
        phase='Verify appended clips in disposable Blender process'
        base.fail(sorted(a.name for a in bpy.data.actions if a.name.startswith(prefix))!=sorted(prefix+n for n in base.CLIPS),'Unexpected continuation actions')
        scene.frame_set(scene.frame_start)
        # base.verify temporarily detaches animation in memory. No save follows.
        clips=base.verify(rig,bound,m)
        base.write(dict(manifest=m,clips=clips))
    else:raise ValueError('Unknown operation')
except Exception as e:
    if not Path(report).exists():base.write({'error':phase+': '+(str(e)[:180] if isinstance(e,ValueError) else type(e).__name__+': '+str(e)[:120])})
