import unittest
from desktopIntent import interpret,Intent
from desktopPlayer2 import next_slot,Player2Error
from desktopRuntime import remote_launch_enabled,launch_discovered
from desktopHandoff import execute_claim
from test_stage2AH5G import Fixture

class NextPlayerFixture(Fixture):
    def read(self):
        result=dict(self.initial)
        if self.present: result[len(self.initial)+1]=self.mask
        return result

class Stage2AH10(unittest.TestCase):
    def test_voice_blender(self):
        self.assertEqual(interpret('Athena finish creating her character and animation rig in Blender'),Intent('blender','Blender'))
    def test_voice_local_multiplayer(self):
        self.assertEqual(interpret('Athena join me in Naruto Storm Connections as player 3'),Intent('player2','Naruto Storm Connections'))
    def test_slot_selection(self):
        for n in (1,2,3):
            self.assertEqual(next_slot(range(1,n+1)),n+1)
        for slots in ([],[2],[1,3],[1,2,3,4]):
            with self.assertRaises(Player2Error): next_slot(slots)
    def test_player3_and_4(self):
        for n in (2,3):
            f=NextPlayerFixture()
            f.initial=dict.fromkeys(range(1,n+1),0)
            result=f.run()
            self.assertEqual(result['slot'],n+1)
            self.assertTrue(f.closed)
            self.assertFalse(f.present)
    def test_session_cancellation(self):
        self.assertTrue(remote_launch_enabled(True,1,1,'o','o','d','d'))
        self.assertFalse(remote_launch_enabled(False,1,1,'o','o','d','d'))
        self.assertFalse(remote_launch_enabled(True,1,2,'o','o','d','d'))
        self.assertFalse(remote_launch_enabled(True,1,1,'o','o','d','e'))
    def test_arbitrary_launch_rejected(self):
        for row in [('steam','1 & cmd','bad'),('exe','cmd.exe','bad'),('shell','anything','bad')]:
            with self.assertRaises(ValueError): launch_discovered(row)
    def test_launch_receipt(self):
        target='a'*24
        row={'id':'b'*24,'target':target,'kind':'application_launch','app':'Blender','status':'queued'}
        claim='c'*64
        token='athena_registered_'+target+'.'+'d'*64
        launched=[]
        def request(url,bearer,oauth):
            if bearer['action']=='claim': return {'task':dict(row,status='claimed'),'claim':claim}
            self.assertEqual(bearer['outcome'],{'status':'launch_requested'})
            return {'task':dict(row,status='completed',outcome=bearer['outcome'])}
        result=execute_claim('https://example.test',request,'oauth',token,row,
            lambda name:('steam','123',name),lambda:True,launch=launched.append)
        self.assertEqual(result['outcome'],{'status':'launch_requested'})
        self.assertEqual(launched,[('steam','123','Blender')])
        with self.assertRaises(PermissionError):
            execute_claim('https://example.test',request,'oauth',token,row,
                lambda name:('steam','123',name),lambda:False,launch=launched.append)
