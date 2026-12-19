import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopPlayer2 import practice, Player2Error, BUTTONS, DRILL, player2_command


class Fixture:
    def __init__(self):
        self.t=0
        self.game='game.exe'
        self.target=(self.game,1,2,3)
        self.present=False
        self.mask=0
        self.events=[]
        self.active=True
        self.confirmed=True
        self.extra=False
        self.bad=False
        self.initial={1:0}
        self.cancel_at=None
        self.focus_at=None
        self.extra_at=None
        self.closed=False

    def clock(self):
        return self.t

    def sleep(self,n):
        self.t+=n

    def focus(self):
        if self.focus_at is not None and self.t>=self.focus_at:
            return ('other.exe',5,6,7)
        return self.target

    def read(self):
        result=dict(self.initial)
        if self.present:
            result[2]=self.mask if not self.bad else 0
        if self.extra or (self.extra_at is not None and self.t>=self.extra_at):
            result[3]=0
        return result

    def make(self):
        self.present=True
        return self

    def press(self,name):
        self.events.append(name)
        self.mask=BUTTONS[name]

    def neutral(self):
        self.mask=0

    def close(self):
        self.neutral()
        self.present=False
        self.closed=True

    def confirm(self):
        return self.confirmed and self.t>=.5

    def allowed(self):
        return self.active and (self.cancel_at is None or self.t<self.cancel_at)

    def run(self):
        return practice(self.game,self.allowed,self.focus,self.read,
                        self.make,self.confirm,self.clock,self.sleep)


class Player2Tests(unittest.TestCase):
    def test_routes(self):
        self.assertEqual(player2_command('join the game and play me as player 2'),'practice')
        self.assertIsNone(player2_command('game readiness'))
        self.assertIsNone(player2_command('play online'))

    def test_success_and_release(self):
        f=Fixture()
        result=f.run()
        self.assertEqual(f.events,['A',*DRILL])
        self.assertEqual(result,{'status':'completed','slot':2,'verified_pulses':7})
        self.assertEqual(f.read(),{1:0})
        self.assertTrue(f.closed)

    def test_cancel_before_creation(self):
        f=Fixture()
        f.active=False
        with self.assertRaises(Player2Error):
            f.run()
        self.assertFalse(f.present)
        self.assertEqual(f.events,[])

    def test_cancel_while_held(self):
        f=Fixture()
        f.cancel_at=.08
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,['A'])
        self.assertEqual(f.mask,0)
        self.assertTrue(f.closed)

    def test_focus_loss(self):
        f=Fixture()
        f.focus_at=.08
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,['A'])
        self.assertEqual(f.mask,0)
        self.assertTrue(f.closed)

    def test_wrong_target(self):
        f=Fixture()
        f.game='different.exe'
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,[])

    def test_missing_player1(self):
        f=Fixture()
        f.initial={}
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,[])

    def test_ambiguous_slots(self):
        f=Fixture()
        f.initial={1:0,4:0}
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,[])

    def test_mapping_not_confirmed(self):
        f=Fixture()
        f.confirmed=False
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,['A'])
        self.assertTrue(f.closed)

    def test_held_confirmation_rejected(self):
        f=Fixture()
        f.confirm=lambda:True
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,['A'])

    def test_missing_button_readback(self):
        f=Fixture()
        f.bad=True
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,['A'])
        self.assertTrue(f.closed)

    def test_new_controller_during_session(self):
        f=Fixture()
        f.extra_at=.08
        with self.assertRaises(Player2Error):
            f.run()
        self.assertEqual(f.events,['A'])
        self.assertTrue(f.closed)


if __name__=='__main__':
    unittest.main()