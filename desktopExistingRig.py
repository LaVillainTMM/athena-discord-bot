"""Copy-only existing-rig motion, separate from the generated rig pipeline."""
import json,tempfile,math
from pathlib import Path
from desktopEditing import current,fingerprint,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

CLIPS={'idle':(0,2,0,-2,0),'attentive':(0,5,3,-3,0),
       'speaking':(0,3,-2,3,0),'thinking':(0,-4,-2,2,0)}
PREFIX='AthenaExisting_'
LIMIT=256*1024

class ExistingRigError(ValueError):
    """A local, phase-specific failure; never a provider response."""

def diagnostic(phase,error):
    if isinstance(error,ExistingRigError): return str(error)
    if isinstance(error,(ValueError,RuntimeError,TimeoutError,PermissionError)):
        detail=''.join(c if c.isprintable() else ' ' for c in str(error))[:240]
    else:
        detail=type(error).__name__
    return phase+': '+(detail or type(error).__name__)

def compare_results(a,b,manifest):
    if a.get('manifest')!=manifest or b.get('manifest')!=manifest:
        raise ValueError('Reopened manifest differs from approved project')
    if set(a.get('clips',{}))!=set(CLIPS) or set(b.get('clips',{}))!=set(CLIPS):
        raise ValueError('Missing or extra animation clips')
    for name in CLIPS:
        first=dict(a['clips'][name]); second=dict(b['clips'][name])
        x=first.pop('peak_relative_mesh_motion',None)
        y=second.pop('peak_relative_mesh_motion',None)
        if first!=second:
            raise ValueError(name+' action metadata differs after reopening')
        if first.get('action')!=manifest.get('clipPrefix',PREFIX)+name or first.get('frames')!=manifest['frames']:
            raise ValueError(name+' action or frame range is invalid')
        if type(first.get('curves')) is not int or first['curves']<=0:
            raise ValueError(name+' has no verified curves')
        if not all(type(v) in (int,float) and math.isfinite(v) and 1e-5<=v<=.25 for v in (x,y)):
            raise ValueError(name+' motion measurement is invalid')
        if not math.isclose(x,y,rel_tol=1e-3,abs_tol=2e-6):
            raise ValueError(name+' mesh movement differs after reopening')

def read(path):
    with Path(path).open('rb') as f: raw=f.read(LIMIT+1)
    if len(raw)>LIMIT: raise ValueError('Existing-rig report too large')
    data=json.loads(raw)
    if not isinstance(data,dict): raise ValueError('Invalid existing-rig report')
    if data.get('error'): raise ValueError(str(data['error'])[:240])
    return data

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'continueExistingRig.py'

def animated_adapter():
    return Path(__file__).resolve().parent/'scripts'/'continueAnimatedRig.py'

def prepare(exe,source,active,authorize,runner=run_stage):
    authorize(); current(active)
    exe=blender_path(exe); source=selected(source,False)
    stamp=fingerprint(source,active)
    with tempfile.TemporaryDirectory(prefix='Athena-existing-inspect-') as tmp:
        p=Path(tmp); req=p/'request.json'; req.write_text('{}',encoding='utf-8')
        report=p/'inspect.json'
        runner(exe,source,adapter(),'inspect',req,p/'unused.blend',report,active)
        try:
            data=read(report)
        except ValueError as error:
            if 'Existing rig actions protected' not in str(error):raise
            authorize(); current(active)
            report.unlink()
            runner(exe,source,animated_adapter(),'inspect',req,p/'unused.blend',report,active)
            data=read(report)
    authorize(); current(active)
    if fingerprint(source,active)!=stamp: raise ValueError('Original changed during inspection')
    if not isinstance(data,dict) or not data.get('rig') or not data.get('controls') or not data.get('bound'):
        raise ValueError('No supported neutral local rig and bound mesh')
    return stamp,data

def continue_copy(exe,source,stamp,manifest,parent,active,authorize,runner=run_stage):
    phase='Authorization and source selection'
    folder=None; success=False
    try:
        authorize(); current(active)
        exe=blender_path(exe); source=selected(source,False)
        phase='Output folder selection'
        parent=selected(parent,True)
        phase='Source fingerprint verification'
        if fingerprint(source,active)!=stamp: raise ValueError('Original changed after approval')
        phase='Create working folder'
        folder=Path(tempfile.mkdtemp(prefix='Athena-existing-',dir=parent))
        out=folder/'Athena_Styled_Continued.blend'
        req=folder/'request.json'; first=folder/'creation.json'; second=folder/'verification.json'
        phase='Create animation in Blender'
        req.write_text(json.dumps(manifest,sort_keys=True),encoding='utf-8')
        script=animated_adapter() if manifest.get('animated') is True else adapter()
        runner(exe,source,script,'create',req,out,first,active)
        if not first.is_file(): raise ValueError('Blender produced no creation report')
        a=read(first)
        phase='Verify source and saved copy'
        authorize(); current(active)
        candidate=fingerprint(out,active)
        if fingerprint(source,active)!=stamp: raise ValueError('Original changed during construction')
        phase='Reopen and verify animation in Blender'
        runner(exe,out,script,'verify',req,out,second,active)
        if not second.is_file(): raise ValueError('Blender produced no verification report')
        b=read(second)
        phase='Compare independently verified animation results'
        compare_results(a,b,manifest)
        if fingerprint(out,active)!=candidate or fingerprint(source,active)!=stamp:
            raise ValueError('Source or candidate changed during verification')
        phase='Authorize and save receipt'
        authorize(); current(active)
        receipt=folder/'ExistingRig.json'
        receipt.write_text(json.dumps(dict(source_sha256=stamp[-1],candidate_sha256=candidate[-1],
            result=b),indent=2),encoding='utf-8')
        success=True
        return dict(path=str(out),receipt=str(receipt),clips=b['clips'],missing=manifest['missing'])
    except Exception as e:
        raise ExistingRigError(diagnostic(phase,e)) from e
    finally:
        if folder is not None:
            for name in ('request.json','creation.json','verification.json'):
                (folder/name).unlink(missing_ok=True)
            if not success:
                for name in ('Athena_Styled_Continued.blend','ExistingRig.json'):
                    (folder/name).unlink(missing_ok=True)
                try: folder.rmdir()
                except OSError: pass
