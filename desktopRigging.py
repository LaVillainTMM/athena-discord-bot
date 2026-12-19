import json
import math
import os
import tempfile
from pathlib import Path
from desktopEditing import fingerprint, current, run_stage

AXES = ('X','Y','Z')


def rig_command(s):
    return {'inspect blender rig':'inspect',
            'animate blender rig':'animate',
            'create bone animation':'animate'}.get(s)


def name_ok(value):
    return (isinstance(value,str) and 0<len(value)<=128
            and value.isprintable() and bool(value.strip()))


def pose_spec(armature,bone,axis,angle,start,length):
    if not name_ok(armature) or not name_ok(bone):
        raise ValueError('Invalid rig or bone name')
    if axis not in AXES or type(angle) not in (int,float) or not (
            math.isfinite(angle) and 1<=abs(angle)<=90):
        raise ValueError('Use X/Y/Z and 1-90 degrees')
    if (type(start) is not int or type(length) is not int
            or not -1000<=start<=100000
            or not 2<=length<=240 or length%2):
        raise ValueError('Use an even duration of 2-240 frames')
    return dict(armature=armature,bone=bone,axis=axis,angle=float(angle),
                start=start,length=length)


def checked_spec(spec):
    if not isinstance(spec,dict) or set(spec)!={
            'armature','bone','axis','angle','start','length'}:
        raise ValueError('Invalid pose fields')
    return pose_spec(**spec)


def frames(spec):
    return [spec['start'],spec['start']+spec['length']//2,
            spec['start']+spec['length']]


def read_report(path):
    with Path(path).open('rb') as f:
        raw=f.read(65537)
    if len(raw)>65536:
        raise ValueError('Rig report too large')
    data=json.loads(raw)
    if not isinstance(data,dict):
        raise ValueError('Invalid rig report')
    return data


def blender_path(exe):
    p=Path(exe).resolve(strict=True)
    names={'blender.exe'} if os.name=='nt' else {'blender'}
    if p.name.lower() not in names or not p.is_file():
        raise ValueError('Select installed Blender')
    return p


def adapter():
    return Path(__file__).resolve().parent/'scripts'/'animateRig.py'


def inspect_rigs(exe,source,check,runner=run_stage):
    exe=blender_path(exe)
    approved=fingerprint(source,check)
    with tempfile.TemporaryDirectory(prefix='Athena-rig-inspect-') as tmp:
        folder=Path(tmp)
        request=folder/'request.json'
        request.write_text('{}',encoding='utf-8')
        report=folder/'report.json'
        runner(exe,approved[0],adapter(),'inspect',request,
               folder/'unused.blend',report,check)
        data=read_report(report)
    if fingerprint(source,check)!=approved:
        raise ValueError('Original changed during inspection')
    current(check)
    return approved,data


def verify_pose(report,spec):
    data=read_report(report)
    if (data.get('spec')!=spec or data.get('frames')!=frames(spec)
            or not isinstance(data.get('action'),str)
            or not data['action'].startswith('AthenaPose_')):
        raise ValueError('Wrong animation target or action')
    values=data.get('samples')
    if (not isinstance(values,list) or len(values)!=3
            or any(not isinstance(v,list) or len(v)!=3
                   or any(type(x) not in (int,float)
                          or not math.isfinite(x) for x in v)
                   for v in values)):
        raise ValueError('Invalid pose samples')
    base,mid,end=values
    axis=AXES.index(spec['axis'])
    for i,x in enumerate(base):
        expected=x+(math.radians(spec['angle']) if i==axis else 0)
        if abs(mid[i]-expected)>0.0001 or abs(end[i]-x)>0.0001:
            raise ValueError('Pose verification failed')
    return data


def animate_copy(exe,source,approved,spec,check,runner=run_stage):
    exe=blender_path(exe)
    spec=checked_spec(spec)
    if fingerprint(source,check)!=approved:
        raise ValueError('Approved project changed')
    source=Path(approved[0])
    current(check)
    folder=Path(tempfile.mkdtemp(prefix='Athena-pose-',dir=source.parent))
    request=folder/'request.json'
    output=folder/'animated.blend'
    first=folder/'edit.json'
    second=folder/'verify.json'
    success=False
    try:
        request.write_text(json.dumps(spec),encoding='utf-8')
        runner(exe,source,adapter(),'animate',request,output,first,check)
        a=verify_pose(first,spec)
        candidate=fingerprint(output,check)
        if fingerprint(source,check)!=approved:
            raise ValueError('Original changed during animation')
        runner(exe,output,adapter(),'verify',request,output,second,check)
        b=verify_pose(second,spec)
        if a!=b or fingerprint(output,check)!=candidate:
            raise ValueError('Reopened animation differs')
        if fingerprint(source,check)!=approved:
            raise ValueError('Original changed during verification')
        current(check)
        success=True
        return dict(path=str(output),action=b['action'],frames=b['frames'],
                    sha256=candidate[-1])
    finally:
        for path in (request,first,second):
            path.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True)
            try:
                folder.rmdir()
            except OSError:
                pass