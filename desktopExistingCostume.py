"""Copy-only, reference-bound existing clothing and accessory workflow."""
import json,re,tempfile
from pathlib import Path
from desktopEditing import fingerprint,current,run_stage
from desktopExistingRig import read
from desktopExistingFace import find_references
from desktopExistingAppearance import comparison,render_difference,open_verified
from desktopRigging import blender_path
from desktopWorkflows import selected
from desktopMesh import bind_references

NAME='Athena_Styled_Costume.blend'

def design(spec):
    text=' '.join(spec['fields'].values()).lower()

    color=re.search(r'#[0-9a-fA-F]{6}\b',spec['fields'].get('outfit',''))

    if not color:
        raise ValueError('Saved outfit color required')

    return dict(
        color=color.group().upper(),
        cuffs=any(x in text for x in ('cuff','bracelet','bangle')),
        earrings='earring' in text
    )

def receipt(source,stamp,refs):

    if source.name!='Athena_Styled_Hair.blend':
        raise ValueError('Select the verified Stage 2AH25H hair copy')

    r=read(selected(source.parent/'Hair.json',False))

    if r.get('candidate_sha256')!=stamp[-1] or r.get('references')!=refs:
        raise ValueError('Hair copy or reference bytes changed')

    h=r.get('hair')

    if (
        not isinstance(h,dict)
        or h.get('braids')!=2
        or h.get('feathers')!=5
        or not h.get('digest')
    ):
        raise ValueError('Verified hair receipt required')

    return h

def stage(exe,source,mode,request,output,folder,active,runner):
    q=folder/(mode+'.request.json')
    p=folder/(mode+'.report.json')

    q.write_text(json.dumps(request),encoding='utf-8')

    runner(
        exe,source,
        Path(__file__).parent/'scripts'/'refineExistingCostume.py',
        mode,q,output,p,active,timeout=300
    )

    return read(p)

def prepare(exe,source,spec,paths,active,authorize,runner=run_stage):
    authorize()
    current(active)

    exe=blender_path(exe)
    source=selected(source,False)

    stamp=fingerprint(source,active)
    refs,_=bind_references(spec,paths,active)

    prior=receipt(source,stamp,refs)
    d=design(spec)

    with tempfile.TemporaryDirectory(prefix='Athena-costume-inspect-') as tmp:
        p=Path(tmp)

        inv=stage(
            exe,source,'inspect',
            dict(prior=prior,design=d),
            p/'unused',p,active,runner
        )

    authorize()
    current(active)

    if fingerprint(source,active)!=stamp:
        raise ValueError('Source changed during inspection')

    return dict(
        stamp=stamp,refs=refs,prior=prior,
        design=d,inspection=inv
    )

def apply(exe,source,spec,paths,prepared,parent,active,authorize,runner=run_stage):
    authorize()
    current(active)

    source=selected(source,False)
    parent=selected(parent,True)
    exe=blender_path(exe)

    refs,images=bind_references(spec,paths,active)
    stamp=prepared['stamp']

    if (
        fingerprint(source,active)!=stamp
        or refs!=prepared['refs']
        or receipt(source,stamp,refs)!=prepared['prior']
        or design(spec)!=prepared['design']
    ):
        raise ValueError('Approved costume source or reference design changed')

    front=next((r['id'] for r in refs if r['view']=='front'),None)

    if not front:
        raise ValueError('Saved front reference required')

    folder=Path(tempfile.mkdtemp(prefix='Athena-costume-',dir=parent))
    success=False

    before=folder/'Before.png'
    after=folder/'After.png'
    out=folder/NAME
    sheet=folder/'CostumeComparison.png'

    req={k:prepared[k] for k in ('prior','design','inspection')}

    try:
        stage(exe,source,'before',req,before,folder,active,runner)

        authorize()
        current(active)

        built=stage(exe,source,'build',req,out,folder,active,runner)
        stamp2=fingerprint(out,active)

        verified=stage(
            exe,out,'verify',dict(req,built=built),
            folder/'unused',folder,active,runner
        )

        rendered=stage(
            exe,out,'after',dict(req,built=built),
            after,folder,active,runner
        )

        if verified.get('verified') is not True or rendered.get('rendered') is not True:
            raise ValueError('Costume candidate failed reopening or rendering')

        if fingerprint(source,active)!=stamp or fingerprint(out,active)!=stamp2:
            raise ValueError('Source or candidate changed')

        metrics=render_difference(before,after)

        sha=comparison(
            before,after,images[front],sheet,review=True
        )

        authorize()
        current(active)

        p=folder/'Costume.json'

        p.write_text(json.dumps(dict(
            source_sha256=stamp[-1],
            candidate_sha256=stamp2[-1],
            references=refs,
            costume=built,
            motion=verified['motion'],
            visual_metrics=metrics,
            comparison_sha256=sha
        ),indent=2),encoding='utf-8')

        success=True

        return dict(
            path=str(out),sha256=stamp2[-1],
            comparison=str(sheet),comparison_sha256=sha,
            receipt=str(p),visual_metrics=metrics,
            geometry=built
        )

    finally:
        for mode in ('before','build','verify','after'):
            for suffix in ('.request.json','.report.json'):
                (folder/(mode+suffix)).unlink(missing_ok=True)

        if not success:
            for path in (before,after,out,sheet,folder/'Costume.json'):
                path.unlink(missing_ok=True)

            try:
                folder.rmdir()
            except OSError:
                pass