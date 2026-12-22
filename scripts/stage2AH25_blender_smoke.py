"""Synthetic local Blender validation; no user data or provider calls."""

import argparse,hashlib,json,sys,tempfile

from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from PIL import Image

import desktopCharacter as character
import desktopFidelityBuild as fidelity
import desktopMesh as mesh
import desktopProduction as production
import desktopCharacterMotion as motion
import desktopAvatar as avatar

from desktopCharacterAnimationEdit import original_revision
from desktopEditing import fingerprint,run_stage
from desktopRigging import blender_path

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--blender',required=True)
    parser.add_argument('--full-export',action='store_true')
    args=parser.parse_args()

    exe=blender_path(args.blender)
    active=lambda:True

    def runner(*a):
        return run_stage(*a,diagnostics=True)

    with tempfile.TemporaryDirectory(
        prefix='Athena-atelier-smoke-'
    ) as tmp:

        root=Path(tmp)
        paths=[]

        for i,view in enumerate(
            ('front','side','back','face','detail'),1
        ):
            ref=root/(str(i)+'.png')

            Image.new(
                'RGB',(144,256),(i*25,70,110)
            ).save(ref)

            paths.append((ref,view))

        originals=[
            hashlib.sha256(p.read_bytes()).hexdigest()
            for p,_ in paths
        ]

        spec=character.draft(
            character.inspect_references(paths,active)[0]
        )

        scope='a'*64
        files=[p for p,_ in paths]

        shape=mesh.checked_plan(dict(
            fidelity.initial(spec,studio=True,atelier=True),
            hair_style='long',
            finger_length=1.08
        ))

        details=dict(
            groups=['jacket','belt','fringe'],
            trim='#31495D',
            metal='#D5AE61',
            thickness=1.
        )

        r=fidelity.run(
            root,exe,spec,scope,files,{'R2':'left'},
            True,None,active,lambda:None,
            notify=lambda s:print(s,flush=True),
            studio=True,
            atelier=True,
            initial_shape=shape,
            initial_detail=details
        )

        assert r['status']=='candidate_ready'
        assert r['calls']==0
        assert r['coverage']['missing']==[]

        folder=Path(r['checkpoint']).parent

        state=production.load(
            folder,spec,scope,active
        )

        assert state['plan']['shape']==shape

        rig=production.record_path(
            folder,state['done']['detail'],active
        )

        stamp,base=motion.prepare_motion(
            exe,rig,spec,active,runner=runner
        )

        m=base['rig']['manifest'] if 'rig' in base else base['manifest']

        assert len(m['bones'])==52

        weights=base['rig']['weights'] if 'rig' in base else base['weights']

        assert all(
            len(weights['Hand.'+s]['groups'])==16 and
            weights['Hand.'+s]['mixed']>0
            for s in ('L','R')
        )

        result=motion.motion_copy(
            exe,rig,stamp,base,'idle',active,runner=runner
        )

        assert Path(result['path']).is_file()

        if args.full_export:

            revisions={
                n:original_revision(n) for n in motion.CLIPS
            }

            req=root/'export-request.json'
            out=root/'Athena.glb'
            report=root/'export.json'

            req.write_text(
                json.dumps(dict(
                    spec_hash=m['spec_hash'],
                    manifest=m
                )),
                encoding='utf-8'
            )

            runner(
                exe,
                result['path'],
                Path(__file__).with_name('exportDesktopAvatar.py'),
                'advanced-face-export:'+json.dumps(
                    revisions,separators=(',',':')
                ),
                req,out,report,active
            )

            verified=avatar.verify_glb(
                out.read_bytes(),
                revisions,
                sorted(m['parts']),
                True,
                True,
                expected_bones=m['bones']
            )

            assert set(verified)==set(
                avatar.clip_names(revisions).values()
            )

            print(
                'Verified all six exported clips and advanced facial morphs.',
                flush=True
            )

        assert fingerprint(rig,active)==stamp

        assert originals==[
            hashlib.sha256(p.read_bytes()).hexdigest()
            for p,_ in paths
        ]

        print(
            'SUCCESS: Five local references, 52-bone rig, normalized hand '
            'weights, fitted detail, render and idle clip verified.',
            flush=True
        )

if __name__=='__main__':
    main()
