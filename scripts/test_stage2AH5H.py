import sys
import copy
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopGameAI import (N,STATES,validate,classify,choose,reviewed,GameStore,
    adaptive_drill,game_ai_command,parse_buttons,feature,read_example)
from desktopPlayer2 import practice, BUTTONS
from test_stage2AH5G import Fixture


def profile():
    rows={}
    for s,vals,buttons in [('attack',[0,50],['X','Y']),('defense',[180,240],['B','DOWN'])]:
        rows[s]={'size':[640,360],'pixels':(vals*(N//2)),
                 'buttons':buttons,'ratings':{b:[0,0] for b in buttons}}
    return validate({'version':1,'states':rows})


class GameAITests(unittest.TestCase):
    def test_routes(self):
        self.assertEqual(game_ai_command('adaptive player 2'),'play')
        self.assertIsNone(game_ai_command('join the game'))
        self.assertEqual(parse_buttons('x,y'),['X','Y'])

    def test_match(self):
        p=profile()
        for s in STATES:
            self.assertEqual(classify(p['states'][s],p),s)

    def test_unknown(self):
        p=profile()
        self.assertIsNone(classify({'size':[640,360],'pixels':[120]*N},p))
        f=copy.deepcopy(p['states']['attack'])
        f['size']=[640,480]
        self.assertIsNone(classify(f,p))

    def test_identical_examples_rejected(self):
        p=profile()
        p['states']['defense']['pixels']=p['states']['attack']['pixels']
        with self.assertRaises(ValueError): validate(p)

    def test_invalid_button_rejected(self):
        p=profile()
        p['states']['attack']['buttons']=['START']
        with self.assertRaises(ValueError): validate(p)

    def test_review_adapts(self):
        p=profile()
        self.assertEqual(choose(p,'attack'),'X')
        p=reviewed(p,[{'state':'attack','button':'X'}],['bad'])
        self.assertEqual(choose(p,'attack'),'Y')
        p=reviewed(p,[{'state':'attack','button':'Y'}],['good'])
        self.assertEqual(choose(p,'attack'),'Y')

    def test_all_bad_abstains(self):
        p=profile()
        rows=[{'state':'attack','button':b} for b in ('X','X','Y','Y')]
        p=reviewed(p,rows,['bad']*4)
        self.assertIsNone(choose(p,'attack'))

    def test_unapproved_feedback_rejected(self):
        with self.assertRaises(ValueError):
            reviewed(profile(),[{'state':'attack','button':'B'}],['good'])

    def test_scope_storage(self):
        with tempfile.TemporaryDirectory() as tmp:
            seal=lambda raw,scope:scope+b'|'+raw
            def unseal(raw,scope):
                if not raw.startswith(scope+b'|'): raise ValueError('Scope mismatch')
                return raw[len(scope)+1:]
            a=GameStore(tmp,'a'*64,seal,unseal)
            b=GameStore(tmp,'b'*64,seal,unseal)
            p=profile()
            a.save(p,None,lambda:True)
            self.assertEqual(a.load(),p)
            self.assertIsNone(b.load())
            with self.assertRaises(ValueError): a.save(p,None,lambda:True)
            a.forget(lambda:True)
            self.assertIsNone(a.load())

    def test_adaptive_integration(self):
        f=Fixture()
        p=profile()
        frames=iter([p['states']['attack']]*3+[p['states']['defense']]*3)
        def capture(_):
            return next(frames,None)
        def adapter(*args):
            return adaptive_drill(p,*args,capture=capture)
        result=practice(f.game,f.allowed,f.focus,f.read,f.make,f.confirm,
                        f.clock,f.sleep,adaptive=adapter)
        self.assertEqual(f.events,['A','X','B'])
        self.assertEqual(result['verified_pulses'],3)
        self.assertTrue(f.closed)

    def test_abstain_unknown(self):
        f=Fixture()
        def adapter(*args):
            return adaptive_drill(profile(),*args,capture=lambda _:None)
        result=practice(f.game,f.allowed,f.focus,f.read,f.make,f.confirm,
                        f.clock,f.sleep,adaptive=adapter)
        self.assertEqual(f.events,['A'])
        self.assertEqual(result['decisions'],[])

    def test_single_frame_not_enough(self):
        f=Fixture()
        p=profile()
        frames=iter([p['states']['attack']])
        def adapter(*args):
            return adaptive_drill(p,*args,capture=lambda _:next(frames,None))
        result=practice(f.game,f.allowed,f.focus,f.read,f.make,f.confirm,
                        f.clock,f.sleep,adaptive=adapter)
        self.assertEqual(result['decisions'],[])

    def test_slow_capture_abstains(self):
        f=Fixture()
        p=profile()
        def capture(_):
            f.sleep(.8)
            return p['states']['attack']
        def adapter(*args):
            return adaptive_drill(p,*args,capture=capture)
        result=practice(f.game,f.allowed,f.focus,f.read,f.make,f.confirm,
                        f.clock,f.sleep,adaptive=adapter)
        self.assertEqual(result['decisions'],[])

    def test_focus_loss_during_capture(self):
        f=Fixture()
        p=profile()
        def capture(_):
            f.focus_at=f.t
            return p['states']['attack']
        def adapter(*args):
            return adaptive_drill(p,*args,capture=capture)
        from desktopPlayer2 import Player2Error
        with self.assertRaises(Player2Error):
            practice(f.game,f.allowed,f.focus,f.read,f.make,f.confirm,
                     f.clock,f.sleep,adaptive=adapter)
        self.assertEqual(f.events,['A'])
        self.assertTrue(f.closed)

    def test_skip_does_not_change_ratings(self):
        p=profile()
        self.assertEqual(reviewed(p,[{'state':'attack','button':'X'}],['skip']),p)

    def test_image_adapter(self):
        try:
            from PIL import Image,ImageDraw
        except ImportError:
            self.skipTest('Optional Pillow missing')
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'example.png'
            image=Image.new('RGB',(640,360),'black')
            ImageDraw.Draw(image).rectangle((0,0,319,359),fill='white')
            image.save(p)
            self.assertEqual(len(read_example(p)['pixels']),N)
            with self.assertRaises(ValueError): feature(Image.new('RGB',(640,360),'black'))


if __name__=='__main__':
    unittest.main()