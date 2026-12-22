import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import desktopAutoMotion as auto
import desktopProduction as production
from desktopCharacterAnimationEdit import original_revision, checked_revision
from desktopMotionReview import diagnostics
from desktopCharacterMotion import CLIPS
from desktopIntent import select,Intent

YES=lambda:True

class AutoMotionTests(unittest.TestCase):
    def test_all_actions_local_optimization_preserves_duration(self):
        for name in CLIPS:
            with self.subTest(name=name):
                old=original_revision(name)
                candidate=auto.safe_candidate(old)
                self.assertEqual(candidate,checked_revision(candidate))
                self.assertEqual(candidate['frames'][-1],old['frames'][-1])
                self.assertEqual(candidate['strengths'],old['strengths'])
                self.assertLessEqual(diagnostics(candidate)['max_euler_rate_deg_s'],
                    diagnostics(old)['max_euler_rate_deg_s'])

    def test_wrong_action_or_duration_rejected(self):
        old=original_revision('idle')
        for candidate in (original_revision('greeting'),dict(old,frames=[1,20,40,60,81])):
            with self.assertRaises(ValueError):
                auto.safe_candidate(old,candidate)

    def test_numbered_selection_no_view_inference(self):
        with tempfile.TemporaryDirectory() as td:
            folder=Path(td)
            for i in range(1,6): (folder/(str(i)+'.JPG')).write_bytes(b'fixture')
            (folder/'unrelated.png').write_bytes(b'ignored')
            self.assertEqual([Path(p).stem for p in auto.numbered_references(folder)],list('12345'))
            (folder/'3.png').write_bytes(b'ambiguous')
            with self.assertRaises(ValueError): auto.numbered_references(folder)
            (folder/'3.png').unlink()
            (folder/'3.JPG').unlink()
            with self.assertRaises(ValueError): auto.numbered_references(folder)

    def test_requires_explicit_export_approval(self):
        with self.assertRaises(PermissionError):
            auto.export_batch(None,None,None,None,None,None,None,YES,lambda:None)

    def test_routes(self):
        self.assertEqual(select(Intent('blender','Blender'),20)[0],'blender_auto_motion')
        s=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
        for key in ('use desktop reference pictures','optimize character production motion',
                    'Approve reviewed desktop avatar export'):
            self.assertIn(key,s)

    def test_review_batch_limits_and_records_observations(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td).resolve()
            (root/production.CHECKPOINT).write_text('checkpoint')
            done={}
            for name in CLIPS:
                clip=root/(name+'.blend');clip.write_bytes(name.encode())
                done['clip_'+name]=production.artifact(root,clip,YES)
            state=dict(plan=dict(advanced=False),done=done)
            def prepare(exe,source,*args):
                return None,dict(revision=original_revision(source.stem))
            def render(exe,source,prepared,*args):
                image=root/(source.stem+'.png');image.write_bytes(b'fixture')
                revision=prepared[1]['revision']
                return dict(sheets=dict(Sequence=dict(path=str(image))),revision=revision)
            def correction(exe,source,spec,paths,refpath,prepared,before,revision,view,active):
                clip=root/(source.stem+'_revised.blend');clip.write_bytes(b'revised')
                sheet=root/(source.stem+'_comp.png');sheet.write_bytes(b'comparison')
                return dict(status='awaiting_owner_review',candidate=dict(path=str(clip)),
                            sheet=str(sheet),after=dict(revision=revision)),None
            requests=[]
            def fetch(payload):
                requests.append(payload)
                return dict(observations={1:dict(source='E1',kind='observed',detail='Synthetic early pose')})
            with patch.object(production,'run') as run, patch.object(production,'load',return_value=state), \
                 patch.object(auto,'front_path',return_value=({'id':'R1'},'ref')), \
                 patch.object(auto,'spec_hash',return_value='b'*64), \
                 patch.object(auto.motion,'prepare_sequence',side_effect=prepare), \
                 patch.object(auto.motion,'render_sequence',side_effect=render), \
                 patch.object(auto.motion,'check_sequence'), \
                 patch.object(auto.motion,'proposal_payload',return_value={'stub':True}), \
                 patch.object(auto.motion,'proposal_revision',side_effect=lambda _,r,rev:rev), \
                 patch.object(auto.motion,'correct_sequence',side_effect=correction):
                result,stamp=auto.review_batch(root,None,None,'a'*64,[],YES,lambda:None,state,fetch)
                self.assertEqual(len(result['rows']),6)
                self.assertEqual(result['visual_calls'],len(requests))
                self.assertGreaterEqual(len(requests),6)
                self.assertLessEqual(len(requests),12)
                self.assertTrue(run.call_args.kwargs['stop_after_clips'])
                self.assertIn('Synthetic early pose',result['rows']['idle']['before_observations'][0])
                self.assertEqual(len(auto.verified_sources(root,None,'a'*64,result,stamp,YES)),6)

    def test_bound_batch_artifact_verification(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td).resolve()
            (root/production.CHECKPOINT).write_text('checkpoint')
            rows={}; done={}
            for name in CLIPS:
                clip=root/(name+'.blend');clip.write_bytes(name.encode())
                sheet=root/(name+'.png');sheet.write_bytes(b'fake fixture')
                original=production.artifact(root,clip,YES)
                rev=original_revision(name)
                rows[name]=dict(original=original, selected=original,
                    sheet=production.artifact(root,sheet,YES),revision=rev,
                    before=diagnostics(rev),after=diagnostics(rev),
                    before_ai='local_only',after_ai='not_needed')
                done['clip_'+name]=original
            batch=dict(version=1,scope='a'*64,spec_hash='b'*64,advanced=True,
                production=production.artifact(root,root/production.CHECKPOINT,YES),
                rows=rows,visual_calls=0)
            receipt=root/auto.RECEIPT
            receipt.write_text(json.dumps(batch))
            stamp=production.artifact(root,receipt,YES)
            with patch.object(auto,'spec_hash',return_value='b'*64),patch.object(production,'load',
                        return_value=dict(plan=dict(advanced=True),done=done)):
                result=auto.verified_sources(root,None,'a'*64,batch,stamp,YES)
                self.assertEqual(set(result),set(CLIPS))
                with self.assertRaises(ValueError):
                    auto.verified_sources(root,None,'c'*64,batch,stamp,YES)
                (root/'idle.png').write_bytes(b'changed')
                with self.assertRaises(ValueError):
                    auto.verified_sources(root,None,'a'*64,batch,stamp,YES)

if __name__=='__main__':
    unittest.main()
