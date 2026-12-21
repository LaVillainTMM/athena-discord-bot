"""Stage 2AH12 local multiplayer policy, isolation and simulated controller verification."""
import copy
import tempfile
import unittest
from pathlib import Path
import desktopCombat as c
from desktopIntent import Intent,select
from desktopPlayer2 import Player2Error,VirtualPad
from test_stage2AH7 import Fixture,vector,profile as legacy

def profile(mode='coop',slot=3,names=('follow','assist','revive','avoid')):
    states=c.local_states(names)
    result=dict(version=3,mode=mode,slot=slot,regions=legacy()['regions'],states={})
    for i,state in enumerate(states):
        actions=[] if state=='halt' else c.parse_actions('LSUP+RSLEFT+X@100;B@100')
        result['states'][state]=dict(
            examples=[dict(size=[640,360],hud=vector(200 if state=='halt' else 20,j),
                           cue=vector(8+i*32,j)) for j in (0,2)],
            actions=actions,ratings=[[0,0] for _ in actions])
    return c.validate(result)

class Seat(Fixture):
    def __init__(self,slot):
        super().__init__(); self.expected=slot; self.humans=set(range(1,slot))
    def read(self):
        rows={k:c.ZERO for k in self.humans}
        if self.slot: rows[self.expected]=self.value
        return rows

class MultiplayerTests(unittest.TestCase):
    def test_route_and_legacy(self):
        for mode,phrase in [('versus','local versus'),('coop','local co op')]:
            for action in ('configure','play','forget'):
                cmd=action+' '+phrase+(' profile' if action=='forget' else '')
                self.assertEqual(c.command(cmd),action+'_'+mode)
        self.assertEqual(c.command('play local match'),'play')
        self.assertEqual(select(Intent('player2','Naruto Storm Connections'),10)[0],'game_local_coop_play')
        self.assertEqual(c.profile_states(legacy()),c.STATES)
    def test_names(self):
        for names in (['one'],['one','halt'],['a','a'],['a','b c'],['a','B'],['a','b','c','d','e','f','g']):
            with self.assertRaises(ValueError): c.local_states(names)
        p=profile(names=('a','b','c','d','e','f'))
        self.assertEqual(len(c.profile_states(p)),7)
    def test_invalid_profile(self):
        for key,val in [('mode','online'),('slot',1),('slot',True),('version',4)]:
            p=profile(); p[key]=val
            with self.assertRaises(ValueError): c.validate(p)
        p=profile(); del p['states']['halt']
        with self.assertRaises(ValueError): c.validate(p)
        p=profile(); p['states']['assist']['examples']=p['states']['follow']['examples']
        with self.assertRaises(ValueError): c.validate(p)
    def test_dynamic_classification(self):
        p=profile()
        for s in c.profile_states(p):
            self.assertEqual(c.classify(p['states'][s]['examples'][0],p),s)
        f=copy.deepcopy(p['states']['revive']['examples'][0]); f['hud']=vector(100)
        self.assertIsNone(c.classify(f,p))
    def test_right_stick(self):
        state=c.pad_state(c.parse_actions('LSUP+RSLEFT+X@100')[0][0])
        self.assertEqual(state,(16384,0,24000,-24000,0,0,0))
        with self.assertRaises(ValueError): c.parse_actions('RSUP+RSDOWN@100')
        class Pad:
            def __init__(self): self.calls=[]
            def __getattr__(self,key): return lambda *a,**kw:self.calls.append((key,kw))
        pad=VirtualPad.__new__(VirtualPad); pad.pad=Pad(); pad.vg=type('VG',(),{'XUSB_BUTTON':staticmethod(int)})
        pad.apply_state(state)
        self.assertIn(('right_joystick',dict(x_value=-24000,y_value=0)),pad.pad.calls)
        with self.assertRaises(Player2Error): pad.apply_state((0,0,0,32000,0,0,0))
    def test_all_slots(self):
        for slot in (2,3,4):
            p=profile(slot=slot); f=Seat(slot)
            frames=[p['states'][s]['examples'][0] for s in ('follow','follow','revive','revive','halt')]
            it=iter(frames); r=f.run(p,lambda _:next(it,None))
            self.assertEqual(r['slot'],slot); self.assertEqual(r['reason'],'halt')
            self.assertEqual([row['state'] for row in r['decisions']],['follow','revive'])
            self.assertTrue(f.closed); self.assertEqual(set(f.read()),set(range(1,slot)))
    def test_mismatched_slot_before_input(self):
        f=Seat(4)
        with self.assertRaises(Player2Error): f.run(profile(slot=3),lambda _:None)
        self.assertEqual(f.events,[]); self.assertFalse(f.slot)
    def test_dynamic_topology_abort(self):
        f=Seat(3); p=profile()
        def capture(_):
            f.humans.remove(2)
            return p['states']['follow']['examples'][0]
        with self.assertRaises(Player2Error): f.run(p,capture)
        self.assertTrue(f.closed); self.assertEqual(len(f.events),1)
    def test_unknown_no_gameplay(self):
        f=Seat(3); r=f.run(profile(),lambda _:None)
        self.assertEqual(r['reason'],'unknown'); self.assertEqual(len(f.events),1)
    def test_feedback_and_receipt_binding(self):
        p=profile(); q=c.feedback(p,[('revive',0,'bad')])
        self.assertEqual(c.choose(q,'revive'),1)
        f=Seat(3); r=f.run(p,lambda _:p['states']['halt']['examples'][0])
        r['slot']=2
        with self.assertRaises(Player2Error): c.verify_receipt(r,p)
    def test_store_binding(self):
        with tempfile.TemporaryDirectory() as t:
            seal=lambda raw,scope:scope+b'|'+raw
            def unseal(raw,scope):
                if not raw.startswith(scope+b'|'): raise ValueError('wrong scope')
                return raw[len(scope)+1:]
            old=c.CombatStore(t,'a'*64,seal,unseal)
            coop=c.CombatStore(t,'b'*64,seal,unseal,identity=('coop',3))
            versus=c.CombatStore(t,'c'*64,seal,unseal,identity=('versus',3))
            old.save(legacy(),None,lambda:True)
            p=profile(); coop.save(p,None,lambda:True)
            self.assertEqual(coop.load(),p); self.assertIsNone(versus.load())
            for other in (profile(slot=4),profile(mode='versus'),legacy()):
                with self.assertRaises(ValueError): coop.save(other,p,lambda:True)
            with self.assertRaises(ValueError): old.save(p,legacy(),lambda:True)
            coop.forget(lambda:True); self.assertEqual(old.load(),legacy())
    def test_ui_present(self):
        root=Path(__file__).resolve().parents[1]
        s=(root/'AthenaDesktop.pyw').read_text(encoding='utf-8')
        for snippet in ('slot=next_slot(xinput_reader()())','identity=(mode,slot)',
                        'local_states([v.strip().lower()',"'game_local_coop_play':lambda:combat_task('play_coop')",
                        'run_combat(game,active,p,seconds)'):
            self.assertIn(snippet,s)
