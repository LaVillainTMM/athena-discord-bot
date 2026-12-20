import copy,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from desktopCharacterIteration import (VISIBLE,visible_fields,check_review,
    prepare_iteration,proposal_payload,proposal_factors,pair_sheet,apply_iteration)
from desktopCharacterRefine import FIELDS
from desktopCharacterReview import sha
from desktopEditing import fingerprint
from desktopIntent import Intent,select

class IterationTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory(); self.addCleanup(t.cleanup)
        self.root=Path(t.name); self.source=self.root/'rig.blend'
        self.source.write_bytes(b'original')
        self.active=lambda:True
        self.stamp=fingerprint(self.source,self.active)
        self.old={'rig':{'manifest':{'parts':{'Head':{},'Nose':{},'HairCap':{}}}}}
        self.m=dict(parts={'Head':100,'Nose':100,'HairCap':100},
                    actions=0,armatures=1,materials=3,range=[1,10])
        self.ref=dict(id='R1',view='face',sha256='a'*64)
        p=self.root/'reference.jpg'; Image.new('RGB',(32,64),'red').save(p)
        self.raw=p.read_bytes()
        self.before=self.review(self.root,self.stamp,'blue')
        self.prepared=(self.stamp,self.old,self.m,self.ref,self.raw,1)
        self.plan=dict(status='proposed_only',
            source_hashes=[sha(self.raw),self.before['review_preview_sha256']],
            observations={1:dict(source='E1',kind='observed'),2:dict(source='E2',kind='observed')},
            steps=[dict(proposal='FACTOR nose_size=0.95; Nose appears larger in render.',refs=[1,2])])

    def review(self,folder,stamp,color):
        folder.mkdir(exist_ok=True)
        ref=folder/'ref.jpg'; ref.write_bytes(self.raw)
        preview=folder/'preview.jpg'; Image.new('RGB',(32,64),color).save(preview)
        render=folder/'render.png'; Image.new('RGBA',(32,64),color).save(render)
        return dict(reference=str(ref),preview=str(preview),render=str(render),
            source_sha256=stamp[-1],reference_sha256=self.ref['sha256'],
            reference_preview_sha256=sha(self.raw),view='face',frame=1,
            review_preview_sha256=sha(preview.read_bytes()),render_sha256=sha(render.read_bytes()))

    def factors(self):
        return proposal_factors(self.plan,self.before,self.old)

    def test_route(self):
        self.assertEqual(select(Intent('blender','Blender'),11)[0],'blender_character_iteration')

    def test_valid_proposal(self):
        result=self.factors()
        self.assertEqual(set(result),set(FIELDS))
        self.assertEqual(result['nose_size'],.95)
        self.assertEqual(result['eye_size'],1)
        payload=proposal_payload(self.before,self.m,self.old)
        self.assertEqual(len(payload['files']),2)
        self.assertIn('FACTOR field=0.95',payload['text'])

    def test_visible_fields(self):
        self.assertNotIn('hair_length',visible_fields('front',{'HairCap'}))
        self.assertNotIn('hair_volume',visible_fields('face',{'Head'}))
        self.assertNotIn('torso_depth',VISIBLE['front'])

    def test_reject_unbound_proposal(self):
        self.plan['source_hashes'][0]='b'*64
        with self.assertRaises(ValueError): self.factors()

    def test_exclude_invalid_and_unsupported_factors(self):
        for proposal in ('FACTOR nose_size=1.15; bigger','FACTOR hip_width=1.05; bigger',
                         'FACTOR nose_size=0.95; x\nFACTOR eye_size=1.10; y',
                         'run arbitrary code'):
            self.plan['steps'][0]['proposal']=proposal
            self.assertTrue(all(v==1 for v in self.factors().values()))
        self.plan['steps'][0]['proposal']='FACTOR nose_size=0.95; visible'
        self.plan['observations'][2]['kind']='reported'
        self.assertTrue(all(v==1 for v in self.factors().values()))

    def test_duplicate_factors_rejected(self):
        self.plan['steps'].append(copy.deepcopy(self.plan['steps'][0]))
        with self.assertRaises(ValueError): self.factors()

    def test_preparation_rejects_changed_or_animated_scene(self):
        args=('exe',self.source,{},[],None,'R1','face',self.active)
        with patch('desktopCharacterIteration.prepare_refinement',return_value=(self.stamp,self.old)):
            m=dict(self.m,actions=1)
            with patch('desktopCharacterIteration.prepare_review',return_value=(self.stamp,m,self.ref,self.raw)):
                with self.assertRaises(ValueError): prepare_iteration(*args)
            with patch('desktopCharacterIteration.prepare_review',return_value=(self.stamp,self.m,self.ref,self.raw)):
                self.assertEqual(prepare_iteration(*args),self.prepared)

    def test_tampering_blocks_apply_and_payload(self):
        Path(self.before['preview']).write_bytes(b'tampered')
        with self.assertRaises(ValueError):
            check_review(self.before,self.stamp,self.ref,self.raw,'face',1)
        with patch('desktopCharacterIteration.refine_copy') as fn:
            with self.assertRaises(ValueError):
                apply_iteration('exe',self.source,{},None,self.prepared,self.before,self.factors(),'face',self.active)
            fn.assert_not_called()

    def test_success_and_partial_failure(self):
        output=self.root/'candidate'/'refined.blend'
        output.parent.mkdir(); output.write_bytes(b'candidate')
        stamp=fingerprint(output,self.active)
        candidate=dict(path=str(output),sha256=stamp[-1])
        after=self.review(self.root/'after',stamp,'green')
        args=('exe',self.source,{},None,self.prepared,self.before,self.factors(),'face',self.active)
        with patch('desktopCharacterIteration.refine_copy',return_value=candidate):
            with patch('desktopCharacterIteration.prepare_review',return_value=(stamp,self.m,self.ref,self.raw)):
                with patch('desktopCharacterIteration.render_review',return_value=after):
                    r,error=apply_iteration(*args)
                    self.assertIsNone(error)
                    self.assertEqual(r['status'],'awaiting_owner_review')
                    self.assertEqual(sha(Path(r['sheet']).read_bytes()),r['sheet_sha256'])
                    with Image.open(r['sheet']) as im: self.assertEqual(im.size,(1200,580))
                    self.assertEqual(self.source.read_bytes(),b'original')
                    Path(r['sheet']).unlink(); Path(r['receipt']).unlink()
                with patch('desktopCharacterIteration.render_review',side_effect=RuntimeError('failure')):
                    r,error=apply_iteration(*args)
                    self.assertEqual(r['status'],'candidate_only')
                    self.assertEqual(error,'RuntimeError')
                    self.assertTrue(output.exists())
                    self.assertFalse((output.parent/'Iteration.json').exists())

if __name__=='__main__': unittest.main()
