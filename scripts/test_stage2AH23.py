import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import desktopCombat as c
import desktopGameLive as live
import desktopGaming as g
from desktopIntent import Intent,select
from desktopPlayer2 import Player2Error
from scripts.test_stage2AH7 import vector
from scripts.test_stage2AH20 import Timeline,calibrated

YES=lambda:True


class LiveGameTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.game=Path(temp.name)/'LocalGame.exe'; self.game.write_bytes(b'test')
        self.p=calibrated(3)
        self.a=self.p['states']['attack']['examples']
        self.d=self.p['states']['defend']['examples']
        self.h=self.p['states']['halt']['examples']

    def fixture(self,slots=(1,2)):
        f=Timeline(self.game,list(slots))
        return f,g.snapshot(f.target,list(slots),True)

    def sample(self,f,s,frames,count=2):
        frames=iter(frames)
        return live.sample_session(s,self.p['regions'],count,f.active,f.foreground,
            f.read,f.confirm,f.clock,f.sleep,lambda _:next(frames,None))

    def test_live_capture_requires_fresh_chords_and_no_pad(self):
        f,s=self.fixture()
        r=self.sample(f,s,self.a)
        self.assertEqual(r,dict(status='sampled',samples=self.a))
        self.assertGreaterEqual(f.t,.75)
        self.assertFalse(f.created);self.assertEqual(f.events,[])

    def test_held_key_cannot_capture_second(self):
        f,s=self.fixture();f.chords=((.2,100),)
        with self.assertRaisesRegex(Player2Error,'expired'):
            self.sample(f,s,self.a)
        self.assertFalse(f.created);self.assertEqual(f.events,[])

    def test_focus_change_and_cancellation_reject_samples(self):
        for field in ('focus_at','cancel_at'):
            f,s=self.fixture();setattr(f,field,.55)
            with self.assertRaises(Player2Error): self.sample(f,s,self.a)
            self.assertFalse(f.created);self.assertEqual(f.events,[])

    def test_changed_controller_inventory_rejects(self):
        f,s=self.fixture();f.slots=[1]
        with self.assertRaisesRegex(Player2Error,'inventory'):
            self.sample(f,s,self.a)
        self.assertEqual(f.events,[])

    def test_duplicate_blank_and_slow_frames_rejected(self):
        f,s=self.fixture()
        with self.assertRaisesRegex(ValueError,'distinct'): self.sample(f,s,[self.a[0]]*2)
        f,s=self.fixture()
        with self.assertRaisesRegex(Player2Error,'Blank'): self.sample(f,s,[None])
        f,s=self.fixture()
        def slow(_): f.sleep(.7);return self.a[0]
        with self.assertRaisesRegex(Player2Error,'slow'):
            live.sample_session(s,self.p['regions'],2,YES,f.foreground,f.read,f.confirm,
                               f.clock,f.sleep,slow)

    def test_profile_matches_legacy_format_and_has_no_new_actions(self):
        samples={s:dict(status='sampled',samples=r['examples']) for s,r in self.p['states'].items()}
        mappings={s:r['actions'] for s,r in self.p['states'].items() if s!='halt'}
        result=live.build_profile(samples,mappings,self.p['regions'],'versus',3)
        self.assertEqual(result,self.p);self.assertIsNot(result,self.p)
        self.assertEqual(g.profile_id(result),g.profile_id(self.p))
        self.assertEqual(result['states']['halt']['actions'],[])
        broken=copy.deepcopy(samples);broken['defend']['samples']=broken['attack']['samples']
        with self.assertRaises(ValueError):
            live.build_profile(broken,mappings,self.p['regions'],'versus',3)

    def test_invalid_sample_receipts(self):
        for result,count in [(dict(status='sampled',samples=self.a),True),
                             (dict(status='sampled',samples=self.a),3),
                             (dict(status='sampled',samples=[self.a[0],None]),2)]:
            with self.assertRaises(ValueError): live.validate_samples(result,count)
        diff=copy.deepcopy(self.a);diff[1]['size']=[640,480]
        with self.assertRaisesRegex(ValueError,'aspect ratio'):
            live.validate_samples(dict(status='sampled',samples=diff),2)

    def test_diagnostic_agrees_with_existing_classifier(self):
        for label,state in self.p['states'].items():
            for f in state['examples']:
                r=live.diagnostic(f,self.p,.05)
                self.assertEqual(r['label'],c.classify(f,self.p))
                self.assertEqual(r['label'],label)
                self.assertEqual(r['latency_ms'],50)
        f=copy.deepcopy(self.a[0]);f['hud']=vector(100)
        r=live.diagnostic(f,self.p,.01)
        self.assertEqual(r['label'],c.classify(f,self.p))
        self.assertEqual(r['reason'],'hud_unrecognized')
        f=copy.deepcopy(self.a[0]);f['cue']=vector(108)
        r=live.diagnostic(f,self.p,.01)
        self.assertEqual(r['label'],c.classify(f,self.p))
        self.assertIn(r['reason'],('cue_unrecognized','cue_ambiguous'))
        f=copy.deepcopy(self.a[0]);f['size']=[640,480]
        self.assertEqual(live.diagnostic(f,self.p,.01)['reason'],'aspect_mismatch')
        self.assertEqual(live.diagnostic(None,self.p,.01)['reason'],'capture_unavailable')
        self.assertEqual(live.diagnostic(self.a[0],self.p,.7)['reason'],'slow_capture')

    def test_audit_no_input_and_receipt_validated(self):
        f,s=self.fixture()
        r=live.audit_session(s,self.p,YES,f.foreground,f.read,f.clock,f.sleep,lambda _:self.a[0])
        self.assertEqual(len(r['rows']),12);self.assertFalse(f.created)
        self.assertEqual(f.events,[])
        self.assertIn('attack',live.audit_summary(r,self.p))
        bad=copy.deepcopy(r);bad['rows'][0]['label']='halt'
        with self.assertRaises(ValueError): live.validate_audit(bad,self.p)
        bad=copy.deepcopy(r);bad['rows'][0]['cue_margin']=-1
        with self.assertRaises(ValueError): live.validate_audit(bad,self.p)

    def test_audit_stops_on_focus_change(self):
        f,s=self.fixture();f.focus_at=.5
        with self.assertRaises(Player2Error):
            live.audit_session(s,self.p,YES,f.foreground,f.read,f.clock,f.sleep,lambda _:self.d[0])
        self.assertFalse(f.created);self.assertEqual(f.events,[])

    def test_worker_commands_are_read_only(self):
        f,s=self.fixture()
        with patch.object(g,'call_worker',return_value='stub') as call:
            self.assertEqual(g.run_samples(s,self.p['regions'],2,YES),'stub')
            req=call.call_args.args[0]
            self.assertEqual(set(req),{'snapshot','regions','count','operation'})
            self.assertEqual(req['operation'],'samples')
            self.assertEqual(g.run_audit(s,self.p,YES),'stub')
            self.assertEqual(call.call_args.args[0]['operation'],'audit')
        self.assertEqual(g.command('calibrate live local game'),'live_calibrate')
        self.assertEqual(g.command('diagnose gameplay recognition'),'audit')
        self.assertEqual(g.command('play tactical local game'),'play')
        self.assertEqual(select(Intent('player2','Naruto Storm Connections'),14)[0],'game_live_calibrate')
        self.assertEqual(select(Intent('player2','Naruto Storm Connections'),15)[0],'game_recognition_audit')

    def test_tactical_switch_on_repeated_completed_stagnation_only(self):
        p=self.p;data=g.new_learning(p);data['goals']['attack']=['defend']
        counts=data['counts'];counts['attack'][0][3]=20;counts['attack'][1][3]=1
        a=dict(state='attack',action=0,steps=2,after='attack')
        self.assertEqual(g.choice(p,data,'attack',counts),0)
        self.assertEqual(g.tactical_choice(p,data,'attack',counts,[a,a]),1)
        self.assertEqual(g.tactical_choice(p,data,'attack',counts,[a]),0)
        self.assertEqual(g.tactical_choice(p,data,'attack',counts,[a,dict(a,steps=1)]),0)
        self.assertEqual(g.tactical_choice(p,data,'attack',counts,[a,dict(a,after='defend')]),0)
        no_goal=copy.deepcopy(data);no_goal['goals']['attack']=[]
        self.assertEqual(g.tactical_choice(p,no_goal,'attack',counts,[a,a]),0)
        # Explicit owner feedback veto still wins over tactical switching.
        counts['attack'][1][3]=0;counts['attack'][1][4]=2
        self.assertEqual(g.tactical_choice(p,data,'attack',counts,[a,a]),0)
        counts['attack'][0][3]=0;counts['attack'][0][4]=2
        self.assertIsNone(g.tactical_choice(p,data,'attack',counts,[a,a]))

    def test_tactical_session_switches_and_releases_slot_four(self):
        p=calibrated(4,'coop');data=g.new_learning(p);data['goals']['attack']=['defend']
        data['counts']['attack'][0][3]=20;data['counts']['attack'][1][3]=1
        f,s=self.fixture((1,2,3));attack=p['states']['attack']['examples'][0]
        halt=p['states']['halt']['examples'][0]
        # Two full two-pulse sequences (six observations each), then alternate.
        r=f.run(p,data,s,[attack]*14+[halt])
        self.assertEqual([row['action'] for row in r['decisions']],[0,0,1])
        self.assertEqual(r['reason'],'halt');self.assertEqual(r['slot'],4)
        self.assertTrue(f.closed);self.assertEqual(set(f.read()),{1,2,3})
        self.assertIn('same-state action switches: 1',g.summarize(p,data,r))

if __name__=='__main__': unittest.main()
