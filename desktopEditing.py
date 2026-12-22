import hashlib
import json
import math
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from desktopPlanning import project_stamp

MAX_PROJECT=512*1024*1024


def material_spec(name,slot,color,roughness):
    if (not isinstance(name,str) or not name.strip() or
        len(name)>128 or not name.isprintable()):
        raise ValueError('Invalid object name')
    if type(slot) is not int or not 0<=slot<64:
        raise ValueError('Invalid material slot')
    if not isinstance(color,str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',color):
        raise ValueError('Use #RRGGBB')
    if type(roughness) not in (int,float) or not 0<=roughness<=1:
        raise ValueError('Roughness must be 0 to 1')
    return {'name':name,'slot':slot,'color':color.upper(),'roughness':float(roughness)}


def checked_spec(spec):
    if not isinstance(spec,dict) or set(spec)!={'name','slot','color','roughness'}:
        raise ValueError('Invalid edit fields')
    return material_spec(**spec)


def linear_color(color):
    rgb=[int(color[i:i+2],16)/255 for i in (1,3,5)]
    return [v/12.92 if v<=0.04045 else ((v+0.055)/1.055)**2.4 for v in rgb]+[1.0]


def current(check):
    if not check():
        raise PermissionError('Task canceled')


def fingerprint(project,check):
    before=project_stamp(project)
    if not 0<before[1]<=MAX_PROJECT:
        raise ValueError('Project size limit')
    h=hashlib.sha256()
    with Path(before[0]).open('rb') as f:
        while True:
            current(check)
            block=f.read(1024*1024)
            if not block:
                break
            h.update(block)
            if f.tell()>MAX_PROJECT:
                raise ValueError('Project size limit')
    if project_stamp(project)!=before:
        raise ValueError('Project changed while hashing')
    return (*before,h.hexdigest())


def run_stage(exe,source,script,mode,specfile,output,report,check,*,diagnostics=False,timeout=120):
    current(check)
    args=[
        str(exe),'--background','--factory-startup','--disable-autoexec',
        str(source),'--python-exit-code','1','--python',str(script),'--',
        mode,str(specfile),str(output),str(report)
    ]
    # Synthetic smoke tests can opt into a bounded local diagnostic tail. Normal
    # desktop operations continue to suppress subprocess output (private paths).
    with tempfile.TemporaryFile() as log:
        p=subprocess.Popen(args,stdout=log if diagnostics else subprocess.DEVNULL,
                           stderr=subprocess.STDOUT if diagnostics else subprocess.DEVNULL,
                           shell=False,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        deadline=time.monotonic()+min(300,max(1,timeout))
        try:
            while p.poll() is None:
                current(check)
                if time.monotonic()>=deadline:
                    raise TimeoutError('Blender operation timed out')
                time.sleep(0.15)
            current(check)
            if p.returncode!=0:
                if diagnostics:
                    log.seek(0,2); log.seek(max(0,log.tell()-8192))
                    tail=log.read(8192).decode('utf-8',errors='replace')
                    # Strip terminal control characters; output stays local to
                    # the explicitly initiated synthetic smoke test.
                    tail=''.join(c if c.isprintable() or c in '\n\r\t' else '?' for c in tail)
                    print('Blender diagnostic (last 8 KiB); exit code '+str(p.returncode)+':',file=sys.stderr,flush=True)
                    print(tail,file=sys.stderr,flush=True)
                raise RuntimeError('Blender rejected operation')
        finally:
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait(timeout=5)


def verify_report(path,spec):
    with path.open('rb') as f:
        raw=f.read(8193)
    if len(raw)>8192:
        raise ValueError('Report too large')
    r=json.loads(raw)
    if (not isinstance(r,dict) or r.get('name')!=spec['name'] or
        r.get('slot')!=spec['slot'] or not isinstance(r.get('material'),str) or
        not r['material'].startswith('AthenaEdit_')):
        raise ValueError('Wrong edited object or material')
    color=r.get('rgba')
    if not isinstance(color,list) or len(color)!=4:
        raise ValueError('Wrong color')
    def close(a,b):
        return type(a) in (int,float) and math.isfinite(a) and abs(a-b)<0.00001
    if not all(close(a,b) for a,b in zip(color,linear_color(spec['color']))):
        raise ValueError('Color verification failed')
    if not close(r.get('roughness'),spec['roughness']):
        raise ValueError('Roughness verification failed')
    return r['material']


def edit_copy(exe,source,approved,spec,check,runner=run_stage):
    spec=checked_spec(spec)
    if fingerprint(source,check)!=approved:
        raise ValueError('Approved source changed')
    source=Path(approved[0])
    exe=Path(exe).resolve(strict=True)
    if exe.name.lower()!='blender.exe' or not exe.is_file():
        raise ValueError('Select installed Blender')
    script=Path(__file__).resolve().parent/'scripts'/'editBlend.py'
    current(check)
    folder=Path(tempfile.mkdtemp(prefix='Athena-edit-',dir=source.parent))
    specfile=folder/'request.json'
    output=folder/'working.blend'
    first=folder/'edit.json'
    second=folder/'verify.json'
    success=False
    try:
        with specfile.open('x',encoding='utf-8') as f:
            json.dump(spec,f)
        runner(exe,source,script,'edit',specfile,output,first,check)
        a=verify_report(first,spec)
        candidate=fingerprint(output,check)
        if fingerprint(source,check)!=approved:
            raise ValueError('Original changed during editing')
        runner(exe,output,script,'verify',specfile,output,second,check)
        b=verify_report(second,spec)
        if a!=b or fingerprint(output,check)!=candidate:
            raise ValueError('Working copy verification failed')
        if fingerprint(source,check)!=approved:
            raise ValueError('Original changed during verification')
        current(check)
        success=True
        return {'path':str(output),'material':b,'sha256':candidate[-1]}
    finally:
        for p in (specfile,first,second):
            p.unlink(missing_ok=True)
        if not success:
            output.unlink(missing_ok=True)
            try:
                folder.rmdir()
            except OSError:
                pass
