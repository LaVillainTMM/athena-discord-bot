"""Reference-bound, copy-only facial paint and recognized static morphs."""
import json,tempfile,os
from pathlib import Path
from desktopEditing import fingerprint,current,run_stage
from desktopExistingRig import read
from desktopExistingAppearance import comparison,render_difference,open_verified
from desktopRigging import blender_path
from desktopWorkflows import selected
from desktopMesh import bind_references

NAME='Athena_Styled_Facial.blend'

def find_references(spec,active):
    from desktopAutoMotion import numbered_references
    folders=[Path.home()/'Desktop']
    for key in ('OneDrive','OneDriveConsumer','OneDriveCommercial'):
        if os.environ.get(key):
            folders.append(Path(os.environ[key])/'Desktop')
    for folder in dict.fromkeys(folders):
        current(active)
        try:
            paths=numbered_references(folder)
            bind_references(spec,paths,active)
            return paths
        except (ValueError,OSError):
            current(active)
    return ()

def receipt(source,stamp,refs):
    if source.name!='Athena_Styled_Detailed.blend':
        raise ValueError('Select the verified Stage 2AH25F detail copy')
    r=read(selected(source.parent/'Details.json',False))
    if r.get('candidate_sha256')!=stamp[-1] or r.get('references')!=refs:
        raise ValueError('Detail copy or reference bytes changed')
    if not isinstance(r.get('geometry'),dict) or not r['geometry'].get('digest'):
        raise ValueError('Verified Stage 2AH25F geometry receipt required')
    return r['geometry']

def stage(exe,source,mode,request,output,folder,active,runner):
    q=folder/(mode+'.request.json')
    p=folder/(mode+'.report.json')
    q.write_text(json.dumps(request),encoding='utf-8')
    runner(exe,source,Path(__file__).parent/'scripts'/'refineExistingFace.py',
        mode,q,output,p,active,timeout=300)
    return read(p)

def prepare(exe,source,spec,paths,active,authorize,runner=run_stage):
    authorize()
    current(active)
    exe=blender_path(exe)
    source=selected(source,False)
    face=spec['fields'].get('face','').lower()
    if 'red' not in face or 'cheek' not in face:
        raise ValueError('Saved facial design does not specify red cheek markings')
    stamp=fingerprint(source,active)
    refs,_=bind_references(spec,paths,active)
    prior=receipt(source,stamp,refs)
    with tempfile.TemporaryDirectory(prefix='Athena-face-inspect-') as tmp:
        inv=stage(exe,source,'inspect',{'prior':prior},
            Path(tmp)/'unused',Path(tmp),active,runner)
    authorize()
    current(active)
    if fingerprint(source,active)!=stamp:
        raise ValueError('Source changed during inspection')
    return dict(stamp=stamp,refs=refs,prior=prior,inspection=inv)

def apply(exe,source,spec,paths,prepared,parent,active,authorize,runner=run_stage):
    authorize()
    current(active)
    source=selected(source,False)
    parent=selected(parent,True)
    exe=blender_path(exe)
    refs,images=bind_references(spec,paths,active)
    stamp=prepared['stamp']
    if fingerprint(source,active)!=stamp or refs!=prepared['refs'] or receipt(source,stamp,refs)!=prepared['prior']:
        raise ValueError('Approved face source or references changed')
    front=next((r['id'] for r in refs if r['view']=='front'),None)
    if not front:
        raise ValueError('Saved front reference required')
    folder=Path(tempfile.mkdtemp(prefix='Athena-facial-',dir=parent))
    success=False
    before=folder/'Before.png'
    after=folder/'After.png'
    out=folder/NAME
    sheet=folder/'FaceComparison.png'
    request=dict(prior=prepared['prior'],inspection=prepared['inspection'])
    try:
        stage(exe,source,'before',request,before,folder,active,runner)
        authorize()
        current(active)
        built=stage(exe,source,'build',request,out,folder,active,runner)
        stamp2=fingerprint(out,active)
        verified=stage(exe,out,'verify',dict(request,built=built),
            folder/'unused',folder,active,runner)
        rendered=stage(exe,out,'after',dict(request,built=built),
            after,folder,active,runner)
        if verified.get('verified') is not True or rendered.get('rendered') is not True:
            raise ValueError('Facial candidate failed reopening or rendering')
        if fingerprint(source,active)!=stamp or fingerprint(out,active)!=stamp2:
            raise ValueError('Source or candidate changed')
        metrics=render_difference(before,after)
        sha=comparison(before,after,images[front],sheet,review=True)
        authorize()
        current(active)
        p=folder/'Face.json'
        p.write_text(json.dumps(dict(
            source_sha256=stamp[-1],
            candidate_sha256=stamp2[-1],
            references=refs,
            face=built,
            visual_metrics=metrics,
            comparison_sha256=sha,
            viewport=verified['viewport']
        ),indent=2),encoding='utf-8')
        success=True
        return dict(
            path=str(out),sha256=stamp2[-1],
            comparison=str(sheet),comparison_sha256=sha,
            receipt=str(p),visual_metrics=metrics,
            geometry=built,viewport=verified['viewport']
        )
    finally:
        for mode in ('before','build','verify','after'):
            for suffix in ('.request.json','.report.json'):
                (folder/(mode+suffix)).unlink(missing_ok=True)
        if not success:
            for path in (before,after,out,sheet,folder/'Face.json'):
                path.unlink(missing_ok=True)
            try:
                folder.rmdir()
            except OSError:
                pass