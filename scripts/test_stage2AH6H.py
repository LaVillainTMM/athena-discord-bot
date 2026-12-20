import copy,json,os,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image,ImageDraw
from desktopMotionReview import (diagnostics,suggested_timing,prepare_sequence,render_sequence,
    check_sequence,proposal_payload,proposal_revision,correct_sequence)
from desktopCharacterAnimationEdit import original_revision,checked_revision
from desktopCharacterReview import DIMS
from desktopEditing import fingerprint
from desktopIntent import Intent,select

class MotionReviewTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory(); self.addCleanup(t.cleanup)
        self.root=Path(t.name); self.source=self.root/'greeting.blend'
        self.source.write_bytes(b'original')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender')
        self.exe.write_bytes(b'blender')
        self.active=lambda:True; self.stamp=fingerprint(self.source,self.active)
        self.r=original_revision('greeting')
        self.r['frames']=[1,5,25,45,49]
        self.old=dict(revision=self.r,clip={'rig':{'manifest':{'height':1.7,'parts':{'Head':{}}}}})
        self.m=dict(spec_hash='a'*64,parts={'Head':100},range=[1,49],actions=1,armatures=1)
        self.ref=dict(id='R1',view='front',sha256='b'*64)
        self.raw=b'preview'
        self.prepared=self.stamp,self.old,self.m,self.ref,self.raw

    def runner(self,exe,source,script,mode,request,output,report,active):
        self.assertEqual(mode,'fixed')
        p=json.loads(request.read_text())
        self.assertEqual(p['fixed_height'],1.7)
        im=Image.new('RGBA',DIMS[p['view']],(0,0,0,0))
        ImageDraw.Draw(im).rectangle((60,50,270,460),fill=(100,160,190,255))
        im.save(output)
        report.write_text(json.dumps(dict(scene=p['scene'],view=p['view'],frame=p['frame'],
            dimensions=list(DIMS[p['view']]),fixed_height=p['fixed_height'])))

    def rendered(self):
        return render_sequence(self.exe,self.source,self.prepared,'front',self.active,self.runner)

    def plan(self,result,text):
        return dict(status='proposed_only',source_hashes=[
            result['sheets'][k]['sha256'] for k in ('Early','Late')],
            observations={1:dict(source='E1',kind='observed'),
                          2:dict(source='E2',kind='observed')},
            steps=[dict(proposal=text,refs=[1,2])])

    def test_route(self):
        self.assertEqual(select(Intent('blender','Blender'),13)[0],'blender_character_motion_review')

    def test_local_timing_suggestion(self):
        out=suggested_timing(self.r)
        self.assertEqual(out['frames'][-1],self.r['frames'][-1])
        self.assertEqual(out['strengths'],self.r['strengths'])
        self.assertLess(diagnostics(out)['max_euler_rate_deg_s'],diagnostics(self.r)['max_euler_rate_deg_s'])
        self.assertEqual(checked_revision(out),out)
        self.assertEqual(self.r['frames'],[1,5,25,45,49])

    def test_prepare_consistency(self):
        with patch('desktopMotionReview.prepare_revision',return_value=(self.stamp,self.old)):
            with patch('desktopMotionReview.prepare_review',return_value=(self.stamp,self.m,self.ref,self.raw)):
                self.assertEqual(prepare_sequence(self.exe,self.source,{},[],None,'R1','front',self.active),self.prepared)
                with self.assertRaises(ValueError):
                    prepare_sequence(self.exe,self.source,{},[],None,'R1','left',self.active)

    def test_render_and_payload(self):
        result=self.rendered()
        self.assertEqual(len(result['rows']),5)
        self.assertEqual(check_sequence(result,self.prepared,'front'),result)
        payload=proposal_payload(result,self.r)
        self.assertEqual(len(payload['files']),2)
        self.assertIn('early-key-poses',payload['files'][0]['name'])
        self.assertEqual(self.source.read_bytes(),b'original')

    def test_ai_timing_and_strength(self):
        result=self.rendered()
        plan=self.plan(result,'TIMING 1,13,25,37,49; less uneven pacing')
        self.assertEqual(proposal_revision(plan,result,self.r)['frames'],[1,13,25,37,49])
        plan=self.plan(result,'STRENGTH hand.L:2=0.95; smaller wrist gesture')
        self.assertEqual(proposal_revision(plan,result,self.r)['strengths']['hand.L'][1],.95)

    def test_reject_unsafe_or_unbound_proposals(self):
        result=self.rendered()
        for text in ('TIMING 1,13,25,37,50; changed duration',
                     'TIMING 1,2,25,37,49; invalid gap',
                     'STRENGTH root:2=0.95; wrong bone',
                     'STRENGTH hand.L:2=1.50; invalid factor'):
            with self.assertRaises(ValueError):
                proposal_revision(self.plan(result,text),result,self.r)
        plan=self.plan(result,'TIMING 1,13,25,37,49; timing')
        plan['source_hashes'][0]='c'*64
        with self.assertRaises(ValueError): proposal_revision(plan,result,self.r)
        plan=self.plan(result,'STRENGTH hand.L:2=0.95; smaller')
        plan['observations'][2]['kind']='reported'
        self.assertEqual(proposal_revision(plan,result,self.r),self.r)

    def test_conflicting_proposals(self):
        result=self.rendered()
        plan=self.plan(result,'TIMING 1,13,25,37,49; timing')
        plan['steps'].append(dict(proposal='STRENGTH hand.L:2=0.95; smaller',refs=[1,2]))
        with self.assertRaises(ValueError): proposal_revision(plan,result,self.r)

    def test_tampered_sequence_blocks_correction(self):
        result=self.rendered()
        Path(result['sheets']['Early']['path']).write_bytes(b'changed')
        with self.assertRaises(ValueError): proposal_payload(result,self.r)
        with patch('desktopMotionReview.revise_copy') as fn:
            with self.assertRaises(ValueError):
                correct_sequence(self.exe,self.source,{},[],None,self.prepared,result,
                    suggested_timing(self.r),'front',self.active)
            fn.assert_not_called()

    def test_failed_render_cleanup(self):
        def fail(exe,source,script,mode,request,output,report,active):
            self.runner(exe,source,script,mode,request,output,report,active)
            raise RuntimeError('failed')
        with self.assertRaises(RuntimeError):
            render_sequence(self.exe,self.source,self.prepared,'front',self.active,fail)
        self.assertFalse(list(self.root.glob('Athena-motion-review-*')))

    def test_comparison_and_partial_failure(self):
        before=self.rendered(); r=suggested_timing(self.r)
        source=self.root/'candidate'/'revised.blend'; source.parent.mkdir(); source.write_bytes(b'new')
        stamp=fingerprint(source,self.active)
        candidate=dict(path=str(source),sha256=stamp[-1])
        old=copy.deepcopy(self.old); old['revision']=r
        new=(stamp,old,self.m,self.ref,self.raw)
        after=render_sequence(self.exe,source,new,'front',self.active,self.runner)
        args=(self.exe,self.source,{},[],None,self.prepared,before,r,'front',self.active)
        with patch('desktopMotionReview.revise_copy',return_value=candidate):
            with patch('desktopMotionReview.prepare_sequence',return_value=new):
                with patch('desktopMotionReview.render_sequence',return_value=after):
                    result,error=correct_sequence(*args)
                    self.assertIsNone(error)
                    self.assertEqual(result['status'],'awaiting_owner_review')
                    self.assertTrue(Path(result['sheet']).exists())
                    Path(result['sheet']).unlink(); Path(result['receipt']).unlink()
                with patch('desktopMotionReview.render_sequence',side_effect=RuntimeError('fail')):
                    result,error=correct_sequence(*args)
                    self.assertEqual(result['status'],'candidate_only')
                    self.assertTrue(source.exists())
                    self.assertEqual(error,'RuntimeError')

if __name__=='__main__': unittest.main()
