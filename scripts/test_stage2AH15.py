"""Bounded autonomous appearance session; mocked provider and Blender adapter."""
import ast
import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import desktopAutoRefine as auto
from desktopIntent import Intent,select
from desktopAppearance import ALL_FIELDS

YES=lambda:True
NAMES=['Head','Torso','Pelvis','Nose','Eye.L','Eye.R','Iris.L','Iris.R',
       'Mouth','HairCap','HairBack','UpperArm.L','UpperArm.R','Thigh.L','Thigh.R']

def review(**factors):
    return dict(plan=dict(dict.fromkeys(ALL_FIELDS,1.),**factors),
                support={k:[('R1',v)] for k,v in factors.items()},
                held={},errors={},reports={})

class AutoRefineTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.original=self.batch(self.root/'original.blend')
        self.original['stamp'][0].write_bytes(b'original')
        self.count=0
    def batch(self,path):
        return dict(stamp=[path],rows=[dict(id='R1')],
                    old=dict(rig=dict(manifest=dict(parts=NAMES))))
    def apply(self,exe,source,spec,paths,views,before,plan,active):
        self.count+=1
        folder=self.root/str(self.count); folder.mkdir()
        path=folder/'copy.blend'; path.write_bytes(b'copy')
        return dict(status='awaiting_owner_review',candidate={'path':str(path)},
                    before=before,after=self.batch(path),plan=plan,sheets=[])
    def session(self,analyses,active=YES,authorize=lambda:None,apply=None):
        values=iter(analyses); calls=[]
        def analyse(batch,fetch,active):
            fetch(dict(test=True)); calls.append(batch)
            return next(values)
        with patch.object(auto.appearance,'check_batch'), \
             patch.object(auto.appearance,'check_originals'), \
             patch.object(auto.appearance,'analyse',side_effect=analyse), \
             patch.object(auto.appearance,'apply',side_effect=apply or self.apply):
            r=auto.run(None,{},[],[{'id':'R1'}],self.original,lambda _:None,active,authorize)
        self.assertEqual(r['calls'],len(calls))
        self.assertEqual(self.original['stamp'][0].read_bytes(),b'original')
        return r
    def test_two_passes_and_receipts(self):
        r=self.session([review(eye_size=1.04),review(eye_size=1.04),review()])
        self.assertEqual((len(r['history']),r['calls'],r['limit']),(2,3,3))
        self.assertAlmostEqual(r['history'][1]['cumulative']['eye_size'],1.0816)
        self.assertEqual(r['history'][1]['result']['before']['stamp'][0],
                         r['history'][0]['result']['after']['stamp'][0])
        for row in r['history']: self.assertTrue(Path(row['receipt']).is_file())
    def test_incomplete_analysis_stops(self):
        a=review(eye_size=1.04); a['errors']={'R1':'TimeoutError'}
        r=self.session([a]); self.assertEqual((self.count,r['calls']),(0,1))
    def test_incomplete_residual_stops(self):
        a=review(eye_size=1.04); a['errors']={'R1':'TimeoutError'}
        r=self.session([review(eye_size=1.04),a])
        self.assertEqual((self.count,r['calls']),(1,2))
        self.assertIn('incomplete',r['reason'])
    def test_no_proposal(self):
        r=self.session([review()]); self.assertEqual(self.count,0)
        self.assertIn('no supported',r['reason'])
    def test_compounded_limit_and_reversal(self):
        for factor in (1.10,.96):
            p,total,held=auto.select_plan(review(eye_size=factor),NAMES,{'eye_size':1.10})
            self.assertIsNone(p); self.assertEqual(total,{'eye_size':1.10})
            self.assertIn('eye_size',held)
    def test_overlapping_fields(self):
        p,total,held=auto.select_plan(review(eye_size=1.06,eye_width=1.05,nose_width=.96),NAMES,{})
        self.assertEqual(p['eye_width'],1)
        self.assertEqual(p['eye_size'],1.06)
        self.assertEqual(p['nose_width'],.96)
        self.assertIn('eye_width',held)
        p,_,_=auto.select_plan(review(eye_width=.96),NAMES,total)
        self.assertIsNone(p)
    def test_reject_malformed(self):
        with self.assertRaises(ValueError):
            auto.select_plan(review(eye_size=2),NAMES,{})
    def test_authorization_and_cancel(self):
        def deny(): raise PermissionError()
        for active,auth in ((lambda:False,lambda:None),(YES,deny)):
            with self.assertRaises(PermissionError):
                self.session([review(eye_size=1.05)],active,auth)
        self.assertEqual(self.count,0)
    def test_candidate_only_no_more_requests(self):
        def incomplete(*args):
            r=self.apply(*args); r['status']='candidate_only'; return r
        r=self.session([review(eye_size=1.05)],apply=incomplete)
        self.assertEqual(r['calls'],1)
        self.assertIsNone(r['history'][0]['residual'])
    def test_budget_enforced(self):
        def spam(batch,fetch,active):
            for _ in range(4): fetch({})
        with patch.object(auto.appearance,'check_batch'), \
             patch.object(auto.appearance,'check_originals'), \
             patch.object(auto.appearance,'analyse',side_effect=spam):
            with self.assertRaises(PermissionError):
                auto.run(None,{},[],[{'id':'R1'}],self.original,lambda _:None,YES,lambda:None)
    def test_menu_and_typed_voice_route(self):
        self.assertEqual(select(Intent('blender','Blender'),18)[0],'blender_auto_refine')
        src=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
        functions={n.name:n for n in ast.parse(src).body if isinstance(n,ast.FunctionDef)}
        task=ast.get_source_segment(src,functions['character_appearance_task'])
        send=ast.get_source_segment(src,functions['send'])
        self.assertIn('character_appearance_task(automatic=True)',send)
        self.assertIn('auto_refine.run(',task)
        self.assertNotIn('full.get()',task)
        self.assertIn('appearance.finish(result,residual,decision',task)

if __name__=='__main__': unittest.main()
