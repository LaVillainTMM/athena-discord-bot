"""Copy-only existing-rig motion, separate from the generated rig pipeline."""
import json,tempfile
from pathlib import Path
from desktopEditing import current,fingerprint,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

CLIPS={'idle':(0,2,0,-2,0),'attentive':(0,5,3,-3,0),
       'speaking':(0,3,-2,3,0),'thinking':(0,-4,-2,2,0)}
PREFIX='AthenaExisting_'
LIMIT=256*1024

def read(path):
    with Path(path).open('rb') as f: raw=f.read(LIMIT+1)
    if len(raw)>LIMIT: raise ValueError('Existing-rig report too large')
    data=json.loads(raw)
    if not isinstance(data,dict): raise ValueError('Invalid existing-rig report')
    if data.get('error'): raise ValueError(str(data['error'])[:240])
    return data

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'continueExistingRig.py'

def prepare(exe,source,active,authorize,runner=run_stage):
    authorize(); current(active)
    exe=blender_path(exe); source=selected(source,False)
    stamp=fingerprint(source,active)
    with tempfile.TemporaryDirectory(prefix='Athena-existing-inspect-') as tmp:
        p=Path(tmp); req=p/'request.json'; req.write_text('{}',encoding='utf-8')
        report=p/'inspect.json'
        runner(exe,source,adapter(),'inspect',req,p/'unused.blend',report,active)
        data=read(report)
    authorize(); current(active)
    if fingerprint(source,active)!=stamp: raise ValueError('Original changed during inspection')
    if not isinstance(data,dict) or not data.get('rig') or not data.get('controls') or not data.get('bound'):
        raise ValueError('No supported neutral local rig and bound mesh')
    return stamp,data

def continue_copy(exe,source,stamp,manifest,parent,active,authorize,runner=run_stage):
    authorize(); current(active)
    exe=blender_path(exe); source=selected(source,False); parent=selected(parent,True)
    if fingerprint(source,active)!=stamp: raise ValueError('Original changed after approval')
    folder=Path(tempfile.mkdtemp(prefix='Athena-existing-',dir=parent))
    out=folder/'Athena_Styled_Continued.blend'
    req=folder/'request.json'; first=folder/'creation.json'; second=folder/'verification.json'
    success=False
    try:
        req.write_text(json.dumps(manifest,sort_keys=True),encoding='utf-8')
        runner(exe,source,adapter(),'create',req,out,first,active)
        a=read(first)
        authorize(); current(active)
        candidate=fingerprint(out,active)
        if fingerprint(source,active)!=stamp: raise ValueError('Original changed during construction')
        runner(exe,out,adapter(),'verify',req,out,second,active)
        b=read(second)
        if a!=b or a.get('manifest')!=manifest or set(a.get('clips',{}))!=set(CLIPS):
            raise ValueError('Reopened existing-rig result did not verify')
        if fingerprint(out,active)!=candidate or fingerprint(source,active)!=stamp:
            raise ValueError('Source or candidate changed during verification')
        authorize(); current(active)
        receipt=folder/'ExistingRig.json'
        receipt.write_text(json.dumps(dict(source_sha256=stamp[-1],candidate_sha256=candidate[-1],
            result=b),indent=2),encoding='utf-8')
        success=True
        return dict(path=str(out),receipt=str(receipt),clips=b['clips'],missing=manifest['missing'])
    finally:
        for p in (req,first,second): p.unlink(missing_ok=True)
        if not success:
            for p in (out,folder/'ExistingRig.json'): p.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
