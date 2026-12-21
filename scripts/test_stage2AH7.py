import copy,tempfile,unittest
from PIL import Image
import desktopCombat as c
from desktopPlayer2 import Player2Error
from desktopIntent import Intent,select
YES=lambda:True

def vector(base,offset=0):
    return bytes([base+offset]*3+[base+offset+30]*3).hex()*(c.N//6)

def profile():
    rows={}
    for state,base in zip(c.STATES,(10,75,140,205)):
        examples=[dict(size=[640,360],hud=vector(200 if state=='halt' else 20,j),
                       cue=vector(base,j)) for j in (0,2)]
        actions=[] if state=='halt' else c.parse_actions('LSUP+X@100,A+RT@120;B@100')
        rows[state]=dict(examples=examples,actions=actions,ratings=[[0,0] for _ in actions])
    return c.validate(dict(version=2,regions=dict(hud=[0,0,100,22],cue=[10,22,90,95]),states=rows))

class Fixture:
    def __init__(self):
        self.t=0.; self.game='game.exe'; self.target=(self.game,100,200,300)
        self.slot=False; self.value=c.ZERO; self.events=[]; self.closed=False
        self.focus_at=999; self.stop_at=999; self.cancel_at=999; self.bad=False
    def clock(self): return self.t
    def sleep(self,n): self.t+=n
    def active(self): return self.t<self.cancel_at
    def focus(self): return self.target if self.t<self.focus_at else None
    def read(self): return {1:c.ZERO,2:self.value} if self.slot else {1:c.ZERO}
    def make(self): self.slot=True; return self
    def apply_state(self,v):
        self.events.append(v); self.value=v if not self.bad else (2,0,0,0,0,0,0)
    def neutral(self): self.value=c.ZERO
    def close(self): self.neutral(); self.slot=False; self.closed=True
    def confirm(self): return self.t>=.3
    def emergency(self): return self.t>=self.stop_at
    def run(self,p,capture):
        return c.match_session(self.game,p,15,self.active,self.focus,self.read,self.make,self.confirm,self.emergency,
                               self.clock,self.sleep,capture)

class CombatTests(unittest.TestCase):
    def test_route(self):
        self.assertEqual(c.command('join the game and play me as player 2'),'play')
        self.assertEqual(select(Intent('player2','Naruto Storm Connections'),5)[0],'game_combat_configure')
        self.assertEqual(select(Intent('player2','Naruto Storm Connections'),6)[0],'game_combat_play')
    def test_sequences(self):
        a=c.parse_actions('LSRIGHT+RB@100,X+RT@120;B@180')
        self.assertEqual(c.pad_state(a[0][0]),(512,24000,0,0,0,0,0))
        self.assertEqual(c.pad_state(a[0][1]),(16384,0,0,0,0,0,255))
        for text in ('START@100','A@301','A@79','LEFT+RIGHT@100','LSUP+LSDOWN@100','X+X@100',
                     'X@100,X@100,X@100,X@100','A@100;B@100;X@100','A@100;A@100','A','X@'):
            with self.assertRaises(ValueError): c.parse_actions(text)
    def test_feature_checks(self):
        from PIL import ImageDraw
        im=Image.new('RGB',(320,180),'red')
        with self.assertRaises(ValueError): c.features(im,profile()['regions'])
        draw=ImageDraw.Draw(im); draw.rectangle((0,0,159,180),fill='green')
        self.assertEqual(c.features(im,profile()['regions'])['size'],[320,180])
        with self.assertRaises(ValueError): c.parse_region('0,0,8,22')
    def test_states_and_gate(self):
        p=profile()
        for s in c.STATES:
            self.assertEqual(c.classify(p['states'][s]['examples'][0],p),s)
        f=copy.deepcopy(p['states']['attack']['examples'][0]); f['hud']=vector(100)
        self.assertIsNone(c.classify(f,p))
        f=copy.deepcopy(p['states']['attack']['examples'][0]); f['size']=[640,480]
        self.assertIsNone(c.classify(f,p))
    def test_reject_ambiguous_and_halt_input(self):
        p=profile(); p['states']['attack']['examples'][0]['cue']=p['states']['approach']['examples'][0]['cue']
        with self.assertRaises(ValueError): c.validate(p)
        p=profile(); p['states']['halt']['actions']=p['states']['attack']['actions']
        with self.assertRaises(ValueError): c.validate(p)
    def test_review(self):
        p=profile(); q=c.feedback(p,[('attack',0,'bad')])
        self.assertEqual(c.choose(q,'attack'),1); self.assertEqual(c.choose(p,'attack'),0)
        with self.assertRaises(ValueError): c.feedback(p,[('halt',0,'good')])
        with self.assertRaises(ValueError): c.feedback(p,[('attack',0,'good')]*2)
    def test_private_store(self):
        with tempfile.TemporaryDirectory() as t:
            seal=lambda raw,scope:scope+b'|'+raw
            def unseal(raw,scope):
                if not raw.startswith(scope+b'|'): raise ValueError('wrong scope')
                return raw[len(scope)+1:]
            a=c.CombatStore(t,'a'*64,seal,unseal); b=c.CombatStore(t,'b'*64,seal,unseal)
            p=profile(); a.save(p,None,YES)
            self.assertEqual(a.load(),p); self.assertIsNone(b.load())
            with self.assertRaises(ValueError): a.save(p,None,YES)
            a.forget(YES); self.assertIsNone(a.load())
    def test_match_full_sequence(self):
        p=profile(); f=Fixture()
        frames=iter([p['states']['attack']['examples'][0]]*2+
                    [p['states']['defend']['examples'][0]]*2+[p['states']['halt']['examples'][0]])
        r=f.run(p,lambda _:next(frames,None))
        self.assertEqual(r['reason'],'halt'); self.assertEqual(r['verified_pulses'],5)
        self.assertEqual([row['state'] for row in r['decisions']],['attack','defend'])
        self.assertEqual(f.events[1:3],[(16384,0,24000,0,0,0,0),(4096,0,0,0,0,0,255)])
        self.assertTrue(f.closed); self.assertEqual(f.read(),{1:c.ZERO})
    def test_unknown_and_single_frame(self):
        p=profile(); f=Fixture(); frames=iter([p['states']['attack']['examples'][0]])
        r=f.run(p,lambda _:next(frames,None))
        self.assertEqual(r['reason'],'unknown'); self.assertEqual(len(f.events),1)
        self.assertTrue(f.closed)
    def test_slow_capture(self):
        p=profile(); f=Fixture()
        def capture(_):
            f.sleep(.8); return p['states']['attack']['examples'][0]
        r=f.run(p,capture); self.assertEqual(r['reason'],'unknown'); self.assertEqual(len(f.events),1)
    def test_focus_loss_and_emergency(self):
        for field in ('focus_at','stop_at','cancel_at'):
            p=profile(); f=Fixture(); setattr(f,field,.47)
            with self.assertRaises(Player2Error): f.run(p,lambda _:p['states']['attack']['examples'][0])
            self.assertTrue(f.closed); self.assertEqual(f.read(),{1:c.ZERO})
    def test_bad_controller_feedback(self):
        p=profile(); f=Fixture(); f.bad=True
        with self.assertRaises(Player2Error): f.run(p,lambda _:None)
        self.assertTrue(f.closed)
    def test_unconfirmed_mapping(self):
        p=profile(); f=Fixture(); f.confirm=lambda:False
        with self.assertRaises(Player2Error): f.run(p,lambda _:None)
        self.assertEqual(len(f.events),1); self.assertTrue(f.closed)
    def test_receipt_tamper(self):
        p=profile(); f=Fixture(); r=f.run(p,lambda _:p['states']['halt']['examples'][0])
        r['verified_pulses']=2
        with self.assertRaises(Player2Error): c.verify_receipt(r,p)
    def test_session_timeout_bound(self):
        p=profile(); f=Fixture()
        r=f.run(p,lambda _:p['states']['approach']['examples'][0])
        self.assertEqual(r['reason'],'time_limit'); self.assertLess(f.t,17)
        self.assertTrue(f.closed)

    def test_topology_change_releases(self):
        p=profile(); f=Fixture(); read=f.read
        def changed():
            state=read()
            if f.t>=.47 and f.slot: state[3]=c.ZERO
            return state
        f.read=changed
        with self.assertRaises(Player2Error): f.run(p,lambda _:p['states']['attack']['examples'][0])
        self.assertTrue(f.closed)
    def test_max_action_limit(self):
        p=profile(); f=Fixture()
        r=c.match_session(f.game,p,90,f.active,f.focus,f.read,f.make,f.confirm,f.emergency,
                          f.clock,f.sleep,lambda _:p['states']['attack']['examples'][0])
        self.assertEqual(r['reason'],'action_limit')
        self.assertEqual(len(r['decisions']),48)
        self.assertEqual(r['verified_pulses'],97)
        self.assertTrue(f.closed)
    def test_virtual_pad_api(self):
        from desktopPlayer2 import VirtualPad
        from types import SimpleNamespace
        from unittest.mock import Mock
        pad=VirtualPad.__new__(VirtualPad)
        pad.vg=SimpleNamespace(XUSB_BUTTON=lambda n:n); pad.pad=Mock()
        pad.apply_state((4096|512,24000,0,0,0,255,0))
        self.assertEqual([a.kwargs['button'] for a in pad.pad.press_button.call_args_list],[512,4096])
        pad.pad.left_joystick.assert_called_once_with(x_value=24000,y_value=0)
        pad.pad.left_trigger.assert_called_once_with(value=255)
        pad.pad.update.assert_called_once()
if __name__=='__main__': unittest.main()
