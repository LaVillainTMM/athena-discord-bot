import unittest
from desktopHandoff import mobile_game_intent,tournament_intent,task_row,summary
class Stage36To40(unittest.TestCase):
    def test_screenshot_game_command_routing(self):
        self.assertTrue(mobile_game_intent("Open and play 1 Casual Match of Dragon ball legends on my phone."))
        self.assertTrue(tournament_intent("Start Storm Connections on Steam and a play local tournament, offline by yourself as player one. Max participants and Very Hard Difficulty."))
        self.assertFalse(tournament_intent("Start Storm Connections on Steam"))
    def test_immutable_tournament_plan_display(self):
        row=dict(id='a'*24,target='b'*24,kind='offline_tournament_plan',app='Storm Connections',status='queued',
            tournament=dict(platform='steam',mode='offline_local_tournament',player=1,settings='max_participants_very_hard'))
        self.assertEqual(task_row(row),row)
        self.assertIn('preparation only',summary(row))
        with self.assertRaises(ValueError):task_row(dict(row,tournament=dict(row['tournament'],player=2)))
    def test_folder_selects_hashes_not_names_and_rejects_duplicates(self):
        import tempfile,hashlib
        from pathlib import Path
        from unittest.mock import patch
        from desktopReferenceFolder import resolve_folder
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp);a=base/'arbitrary.webp';b=base/'other.webp'
            a.write_bytes(b'first');b.write_bytes(b'second')
            spec={'references':[{'sha256':hashlib.sha256(b'second').hexdigest()},{'sha256':hashlib.sha256(b'first').hexdigest()}]}
            with patch('desktopReferenceFolder.validate'):
                self.assertEqual(resolve_folder(base,spec,lambda:True),(str(b),str(a)))
                (base/'copy.webp').write_bytes(b'first')
                with self.assertRaises(ValueError):resolve_folder(base,spec,lambda:True)
if __name__=='__main__':unittest.main()
