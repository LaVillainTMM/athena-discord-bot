import unittest,tempfile
from pathlib import Path
import xml.etree.ElementTree as ET
import desktopAppTask as app
from scripts.athena_system_readiness import readiness

class StageTests(unittest.TestCase):
    def test_offline_exact_control_plan(self):
        with tempfile.TemporaryDirectory() as folder:
            exe=Path(folder)/'Editor.exe';exe.write_bytes(b'fixture')
            grid=dict(id='grid',name='Show grid',type='ControlType.CheckBox',rid='1',state='off',bounds=[0,0,10,10])
            tab=dict(id='view',name='View',type='ControlType.TabItem',rid='2',state='unselected',bounds=[0,0,10,10])
            s=dict(status='inspected',path=str(exe.resolve()),window='1',process='2',start='3',limited=False,controls=[grid,tab])
            self.assertEqual(app.local_view_plan('enable show grid then select view',s),[{'id':'grid','desired':'on'},{'id':'view','desired':'selected'}])
            self.assertIsNone(app.local_view_plan('click unknown',s))
            self.assertIsNone(app.local_view_plan('enable show grid then enable show grid',s))
            self.assertIsNone(app.local_view_plan('enable show grid',dict(s,limited=True)))
    def test_game_tracker_is_private_and_no_input_injection(self):
        base=Path('android/app/src/main');ns='{http://schemas.android.com/apk/res/android}'
        root=ET.parse(base/'AndroidManifest.xml').getroot()
        activity=next(x for x in root.findall('application/activity') if x.get(ns+'name')=='.GameSessionActivity')
        self.assertEqual(activity.get(ns+'exported'),'false')
        src=(base/'java/com/athena/companion/GameSessionActivity.java').read_text()
        for x in ['record_match','Owner-played','hasWindowFocus','DeviceVault','AppLauncher.resolve']:
            self.assertIn(x,src)
        for x in ['dispatchGesture','AccessibilityService','MediaProjection','Runtime.getRuntime','input tap']:
            self.assertNotIn(x,src)
    def test_game_task_desktop_listing_and_routing(self):
        from desktopHandoff import task_row,summary,new_request,readiness as local_readiness,mobile_game_intent
        row=dict(id='a'*24,target='b'*24,kind='mobile_game_tracking',app='Dragon Ball Legends',status='claimed',game={'matches':10,'mode':'pride_ranked'},progress=dict(requested=10,reported=2,wins=1,losses=1,draws=0,evidence='owner_reported'))
        self.assertEqual(task_row(row),row)
        self.assertIn('2/10',summary(row))
        with self.assertRaises(ValueError): new_request(row['target'],row['kind'],row['app'])
        with self.assertRaises(PermissionError): local_readiness(row,None,lambda:True)
        with self.assertRaises(ValueError): task_row(dict(row,progress=dict(row['progress'],wins=100)))
        self.assertTrue(mobile_game_intent('Athena play 10 Pride Ranked Matches of Dragon Ball Legends on my mobile phone'))
        self.assertTrue(mobile_game_intent('Athena game status'))
        self.assertFalse(mobile_game_intent('play a game on my desktop'))
    def test_readiness_no_private_paths_or_live_success_claim(self):
        r=readiness(Path('/not-present'))
        self.assertIn('referenceCounts',r)
        self.assertNotIn('path',r)
        self.assertIn('not live',r['notice'])
if __name__=='__main__':unittest.main()
