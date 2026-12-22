import copy,json,tempfile,unittest
from pathlib import Path
import desktopCombat as c
import desktopGaming as g
from desktopPlayer2 import Player2Error,target_path
from desktopIntent import Intent,select
from scripts.test_stage2AH7 import profile

YES=lambda:True

def calibrated(slot=2,mode='versus'):
    p=profile();p.update(version=3,slot=slot,mode=mode)
    return c.validate(p)

class Timeline:
    def __init__(self,game,slots):
        self.t=0.;self.target=(target_path(game),123,456,789);self.slots=slots
        self.new=max(slots)+1;self.created=False;self.closed=False;self.pad=c.ZERO
        self.events=[];self.stop_at=999;self.focus_at=999;self.cancel_at=999
        self.chords=((.2,.5),(.75,1.0));self.actual_slot=self.new
    def clock(self): return self.t
    def sleep(self,n): self.t+=n
    def active(self): return self.t<self.cancel_at
    def foreground(self): return self.target if self.t<self.focus_at else None
    def read(self):
        r={s:c.ZERO for s in self.slots}
        if self.created: r[self.actual_slot]=self.pad
        return r
    def make(self): self.created=True;return self
    def apply_state(self,state): self.pad=state;self.events.append((self.t,state))
    def neutral(self): self.pad=c.ZERO
    def close(self): self.neutral();self.created=False;self.closed=True
    def confirm(self): return any(a<=self.t<b for a,b in self.chords)
    def emergency(self): return self.t>=self.stop_at
    def run(self,p,data,s,frames):
        frames=iter(frames)
        return g.session(s,p,data,15,self.active,self.foreground,self.read,self.make,self.confirm,
                         self.emergency,self.clock,self.sleep,lambda _:next(frames,None))

class GamingTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.game=Path(self.tmp.name)/'LocalGame.exe';self.game.write_bytes(b'test')
    def fixture(self,slots=(1,2)):
        f=Timeline(self.game,list(slots))
        return f,g.snapshot(f.target,list(slots),True)
    def test_routes_and_preservation(self):
        self.assertEqual(g.command('join the game'),'play')
        self.assertEqual(g.command('play as next available player'),'play')
        self.assertIsNone(g.command('launch arbitrary game executable'))
        self.assertEqual(c.command('play local versus'),'play_versus')
        self.assertEqual(select(Intent('player2','Naruto Storm Connections'),13)[0],'game_managed_play')
    def test_discover_no_input(self):
        f,s=self.fixture()
        result=g.detect(f.active,f.foreground,f.read,lambda:True,f.clock,f.sleep)
        self.assertEqual(result,s);self.assertGreaterEqual(f.t,5);self.assertFalse(f.created)
        self.assertEqual(f.events,[])
    def test_slots_and_blocked_exe(self):
        f,_=self.fixture()
        for slots,want in [([1],2),([1,2],3),([1,2,3],4),([],None),([1,3],None),([1,2,3,4],None)]:
            self.assertEqual(g.snapshot(f.target,slots,True)['next'],want)
        exe=Path(self.tmp.name)/'powershell.exe';exe.write_bytes(b'test')
        with self.assertRaises(Player2Error): g.approved_target([str(exe),1,2,3])
        with self.assertRaises(ValueError): g.snapshot(f.target,[1,1],True)
    def test_probe_is_read_only_and_fails_if_focus_changes(self):
        p=calibrated(3);f,s=self.fixture()
        attack=p['states']['attack']['examples'][0]
        r=g.probe_session(s,p,YES,f.foreground,f.read,f.clock,f.sleep,lambda _:attack)
        self.assertEqual(r['labels'],['attack']*5);self.assertFalse(f.created);self.assertEqual(f.events,[])
        f,s=self.fixture();f.focus_at=.3
        with self.assertRaises(Player2Error):
            g.probe_session(s,p,YES,f.foreground,f.read,f.clock,f.sleep,lambda _:attack)
        self.assertFalse(f.created);self.assertEqual(f.events,[])
    def test_probe_slow_frame_is_unknown(self):
        p=calibrated(3);f,s=self.fixture();attack=p['states']['attack']['examples'][0]
        def slow(_):
            f.sleep(.7);return attack
        r=g.probe_session(s,p,YES,f.foreground,f.read,f.clock,f.sleep,slow)
        self.assertEqual(r['labels'],[None]*5)
        self.assertFalse(f.created)
    def test_profile_identity_changes_only_calibration(self):
        p=calibrated();q=copy.deepcopy(p);q['states']['attack']['ratings'][0]=[2,1]
        self.assertEqual(g.profile_id(p),g.profile_id(q))
        q['states']['attack']['actions'][0][0]['ms']=200
        self.assertNotEqual(g.profile_id(p),g.profile_id(q))
        self.assertNotEqual(g.profile_id(p),g.profile_id(calibrated(3)))
    def test_two_fresh_confirmations_and_partial_sequence(self):
        p=calibrated(3);data=g.new_learning(p)
        f,s=self.fixture()
        attack=p['states']['attack']['examples'][0];defend=p['states']['defend']['examples'][0];halt=p['states']['halt']['examples'][0]
        r=f.run(p,data,s,[attack,attack,defend,defend,halt])
        self.assertEqual(r['slot'],3);self.assertEqual(r['reason'],'halt')
        self.assertEqual(r['decisions'],[dict(state='attack',action=0,steps=1,after='defend')])
        self.assertEqual(r['verified_pulses'],2)
        self.assertGreaterEqual(f.events[0][0],.2);self.assertGreaterEqual(f.events[1][0],.75)
        self.assertTrue(f.closed);self.assertEqual(set(f.read()),{1,2})
    def test_full_combo_with_fresh_observations(self):
        p=calibrated(4,'coop');data=g.new_learning(p)
        f,s=self.fixture((1,2,3));a=p['states']['attack']['examples'][0];d=p['states']['defend']['examples'][0];h=p['states']['halt']['examples'][0]
        r=f.run(p,data,s,[a,a,a,a,d,d,h])
        self.assertEqual(r['slot'],4);self.assertEqual(r['decisions'][0]['steps'],2)
        self.assertEqual(r['verified_pulses'],3);self.assertTrue(f.closed)
    def test_no_first_confirmation_never_sends_input(self):
        p=calibrated(3);f,s=self.fixture();f.chords=()
        with self.assertRaisesRegex(Player2Error,'no join input sent'): f.run(p,g.new_learning(p),s,[])
        self.assertEqual(f.events,[]);self.assertTrue(f.closed)
    def test_held_first_confirmation_not_second(self):
        p=calibrated(3);f,s=self.fixture();f.chords=((.2,100),)
        with self.assertRaisesRegex(Player2Error,'mapping'): f.run(p,g.new_learning(p),s,[])
        self.assertEqual(len(f.events),1);self.assertTrue(f.closed)
    def test_stale_window_or_inventory(self):
        p=calibrated(3)
        for change in ('window','slots'):
            f,s=self.fixture()
            if change=='window': f.target=(*f.target[:3],999)
            else: f.slots=[1]
            with self.assertRaises(Player2Error): f.run(p,g.new_learning(p),s,[])
            self.assertFalse(f.created);self.assertEqual(f.events,[])
    def test_unknown_during_sequence(self):
        p=calibrated(3);f,s=self.fixture();a=p['states']['attack']['examples'][0]
        r=f.run(p,g.new_learning(p),s,[a,a])
        self.assertEqual(r['reason'],'transition_unknown');self.assertEqual(r['verified_pulses'],2)
        self.assertIsNone(r['decisions'][0]['after']);self.assertTrue(f.closed)
    def test_focus_loss_emergency_and_cancellation_release(self):
        p=calibrated(3);a=p['states']['attack']['examples'][0]
        for field in ('focus_at','stop_at','cancel_at'):
            f,s=self.fixture();setattr(f,field,.9)
            with self.assertRaises(Player2Error): f.run(p,g.new_learning(p),s,[a]*30)
            self.assertTrue(f.closed);self.assertEqual(set(f.read()),{1,2})
    def test_wrong_virtual_slot_aborts(self):
        p=calibrated(3);f,s=self.fixture();f.actual_slot=4
        with self.assertRaisesRegex(Player2Error,'next available'): f.run(p,g.new_learning(p),s,[])
        self.assertTrue(f.closed);self.assertEqual(f.events,[])
    def test_learning_transition_and_review(self):
        p=calibrated(3);goals={s:[] for s in c.profile_states(p)[:-1]};goals['attack']=['defend']
        data=g.new_learning(p,goals)
        receipt=dict(status='completed',slot=3,reason='halt',observations=4,verified_pulses=3,
            decisions=[dict(state='attack',action=0,steps=2,after='defend')])
        new=g.learn(p,data,receipt,[('attack',0,'good')])
        self.assertEqual(new['counts']['attack'][0],[1,0,0,1,0]);self.assertEqual(data['sessions'],0)
        self.assertEqual(new['sessions'],1)
        receipt['decisions'][0]['steps']=1;receipt['verified_pulses']=2
        new=g.learn(p,new,receipt)
        self.assertEqual(new['counts']['attack'][0],[1,0,1,1,0])
        changed=g.with_goals(p,new,dict(goals,attack=['approach']))
        self.assertEqual(changed['counts']['attack'][0],[0,0,0,1,0])
        with self.assertRaises(ValueError): g.learn(p,data,receipt,[('approach',0,'good')])
        with self.assertRaises(ValueError): g.with_goals(p,data,dict(goals,attack=['attack']))
    def test_policy_exploration_and_review_rejection(self):
        p=calibrated(3);d=g.new_learning(p);counts=d['counts']
        self.assertEqual(g.choice(p,d,'attack',counts),0)
        counts['attack'][0][2]=1
        self.assertEqual(g.choice(p,d,'attack',counts),1)
        counts['attack'][0][4]=2;counts['attack'][1][4]=2
        self.assertIsNone(g.choice(p,d,'attack',counts))
    def test_receipt_rejects_unapproved_pulses_and_slot(self):
        p=calibrated(3);r=dict(status='completed',slot=3,reason='halt',observations=2,verified_pulses=2,
            decisions=[dict(state='attack',action=0,steps=1,after='halt')])
        self.assertEqual(g.verify_receipt(r,p),r)
        for key,v in [('slot',2),('verified_pulses',9)]:
            with self.assertRaises(Player2Error): g.verify_receipt(dict(r,**{key:v}),p)
        with self.assertRaises(Player2Error): g.verify_receipt(dict(r,decisions=[dict(r['decisions'][0],steps=3)]),p)
        with self.assertRaises(Player2Error): g.verify_receipt(dict(r,reason='time_limit'),p)
    def test_private_learning_store(self):
        p=calibrated(3);d=g.new_learning(p)
        def seal(raw,scope): return scope+b'|'+raw
        def unseal(raw,scope):
            if not raw.startswith(scope+b'|'): raise ValueError('Wrong scope')
            return raw[len(scope)+1:]
        a=g.LearningStore(self.tmp.name,'a'*64,p,seal,unseal)
        b=g.LearningStore(self.tmp.name,'b'*64,p,seal,unseal)
        a.save(d,None,YES);self.assertEqual(a.load(),d);self.assertIsNone(b.load())
        with self.assertRaises(ValueError): a.save(d,None,YES)
        with self.assertRaises(Player2Error): a.save(d,d,lambda:False)
        a.forget(YES);self.assertIsNone(a.load())

if __name__=='__main__': unittest.main()
