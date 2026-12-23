"""Fit reference-inspired neck jewelry to a verified existing-rig copy."""

import json,tempfile,hashlib
from pathlib import Path
from desktopEditing import fingerprint,current,run_stage
from desktopExistingRig import read,diagnostic
from desktopExistingAppearance import comparison,render_difference,open_verified
from desktopRigging import blender_path
from desktopWorkflows import selected
from desktopMesh import bind_references

NAME='Athena_Styled_Detailed.blend'


def receipt(source,stamp,refs):
    if source.name!='Athena_Styled_Refined.blend':
        raise ValueError('Select the 2AH25E.2 refined copy')

    r=read(selected(source.parent/'Appearance.json',False))

    if r.get('candidate_sha256')!=stamp[-1] or r.get('references')!=refs:
        raise ValueError('Refined copy or original reference bytes changed')

    if 'visual_metrics' not in r or 'viewport' not in r:
        raise ValueError('Stage 2AH25E.2 appearance receipt required')

    return r['result']


def stage(exe,source,mode,request,output,folder,active,runner):
    q=folder/(mode+'.request.json')
    p=folder/(mode+'.report.json')

    q.write_text(json.dumps(request),encoding='utf-8')

    runner(
        exe,source,
        Path(__file__).parent/'scripts'/'detailExistingRig.py',
        mode,q,output,p,active,timeout=300
    )

    return read(p)


def prepare(exe,source,spec,paths,active,authorize,runner=run_stage):
    authorize()
    current(active)

    exe=blender_path(exe)
    source=selected(source,False)

    if not any(
        w in spec['fields'].get('accessories','').lower()
        for w in ('necklace','collar','bead')
    ):
        raise ValueError(
            'Saved reference specification does not describe neck jewelry'
        )

    stamp=fingerprint(source,active)
    refs,_=bind_references(spec,paths,active)
    prior=receipt(source,stamp,refs)

    with tempfile.TemporaryDirectory(prefix='Athena-detail-fit-') as tmp:
        inspected=stage(
            exe,source,'inspect',{'prior':prior},
            Path(tmp)/'unused',Path(tmp),active,runner
        )

    authorize()
    current(active)

    if fingerprint(source,active)!=stamp:
        raise ValueError('Source changed during inspection')

    return dict(
        stamp=stamp,
        refs=refs,
        prior=prior,
        inspection=inspected,
        plan=[
            dict(
                role='neck jewelry',
                material='gold-toned bands and turquoise stones',
                color='#36A6A4'
            )
        ]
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
    ):
        raise ValueError('Approved source or references changed')

    front=next(
        (r['id'] for r in refs if r['view']=='front'),
        None
    )

    if not front:
        raise ValueError('Saved front reference required')

    folder=Path(tempfile.mkdtemp(
        prefix='Athena-details-',dir=parent
    ))

    success=False

    before=folder/'Before.png'
    after=folder/'After.png'
    out=folder/NAME
    sheet=folder/'DetailComparison.png'

    request=dict(
        prior=prepared['prior'],
        inspection=prepared['inspection']
    )

    try:
        stage(
            exe,source,'before',request,before,
            folder,active,runner
        )

        authorize()
        current(active)

        built=stage(
            exe,source,'build',request,out,
            folder,active,runner
        )

        stamp2=fingerprint(out,active)

        verified=stage(
            exe,out,'verify',dict(request,built=built),
            folder/'unused',folder,active,runner
        )

        rendered=stage(
            exe,out,'after',dict(request,built=built),
            after,folder,active,runner
        )

        if rendered.get('rendered') is not True:
            raise ValueError('Reopened accessory render failed')

        if (
            verified.get('verified') is not True
            or fingerprint(out,active)!=stamp2
            or fingerprint(source,active)!=stamp
        ):
            raise ValueError(
                'Saved geometry or original failed verification'
            )

        metrics=render_difference(before,after)

        sha=comparison(
            before,after,images[front],sheet,
            review=True
        )

        authorize()
        current(active)

        p=folder/'Details.json'

        p.write_text(json.dumps(dict(
            source_sha256=stamp[-1],
            candidate_sha256=stamp2[-1],
            references=refs,
            fit=prepared['inspection']['fit'],
            geometry=built,
            visual_metrics=metrics,
            comparison_sha256=sha
        ),indent=2),encoding='utf-8')

        success=True

        return dict(
            path=str(out),
            sha256=stamp2[-1],
            comparison=str(sheet),
            comparison_sha256=sha,
            receipt=str(p),
            roles=['neck jewelry'],
            changes=prepared['plan'],
            visual_metrics=metrics,
            viewport=verified['viewport'],
            geometry=built
        )

    finally:
        for mode in ('before','build','verify','after'):
            for suffix in ('.request.json','.report.json'):
                (folder/(mode+suffix)).unlink(missing_ok=True)

        if not success:
            for path in (
                before,after,out,sheet,
                folder/'Details.json'
            ):
                path.unlink(missing_ok=True)

            try:
                folder.rmdir()
            except OSError:
                pass