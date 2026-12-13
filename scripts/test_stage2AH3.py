import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(
    0,str(Path(__file__).resolve().parents[1])
)

from desktopSession import exit_requested,verify_owner
from desktopTaskPolicy import project_inventory,animation_request,asset_query


class Tests(unittest.TestCase):

    def test_exit(self):
        self.assertTrue(
            exit_requested('Athena, Exit the System!')
        )
        self.assertTrue(
            exit_requested('Athena, Exit')
        )
        self.assertFalse(
            exit_requested('Athena exit Blender')
        )

    def test_owner(self):
        token='athena_registered_'+'a'*24+'.'+'b'*64

        d={
            'athenaUserId':'same',
            'discordId':'123456789012345678',
            'device':{
                'id':'a'*24,
                'profile':'desktop',
                'platform':'windows',
                'scopes':['desktop_actions']
            }
        }

        def req(url,token=None):
            return d if token.startswith(
                'athena_registered_'
            ) else {
                'athenaUserId':'same',
                'discordId':'123456789012345678',
                'device':None
            }

        self.assertEqual(
            verify_owner('https://example.org',req,token,'oauth'),
            'same'
        )

        d['device']['profile']='chat'

        with self.assertRaises(PermissionError):
            verify_owner('https://example.org',req,token,'oauth')

        with self.assertRaises(PermissionError):
            verify_owner('https://example.org',req,None,'oauth')

    def test_mismatch(self):
        token='athena_registered_'+'a'*24+'.'+'b'*64

        def req(url,token=None):
            return {
                'athenaUserId':'wrong',
                'device':None
            } if token=='oauth' else {
                'athenaUserId':'same',
                'device':{
                    'id':'a'*24,
                    'profile':'desktop',
                    'platform':'windows',
                    'scopes':['desktop_actions']
                }
            }

        with self.assertRaises(PermissionError):
            verify_owner('https://example.org',req,token,'oauth')

    def test_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:

            p=Path(tmp)

            (p/'a.blend').write_bytes(b'example')
            (p/'ref.png').write_bytes(b'example')
            (p/'secret.txt').write_text('not read')
            (p/'sub').mkdir()
            (p/'sub'/'hidden.blend').touch()

            result=project_inventory(
                p/'a.blend',
                p/'ref.png'
            )

            self.assertEqual(
                result['files'],
                ['a.blend','ref.png']
            )

            self.assertEqual(
                (p/'a.blend').read_bytes(),
                b'example'
            )

    def test_intent(self):
        self.assertTrue(
            animation_request(
                'Hey Athena, finish your animation in Blender'
            )
        )

        self.assertFalse(
            animation_request('Open Blender')
        )

        self.assertFalse(
            animation_request(
                'Should I finish the Blender animation?'
            )
        )

        self.assertEqual(
            asset_query(
                'Athena research asset: Blender fabric'
            ),
            'Blender fabric'
        )


if __name__=='__main__':
    unittest.main()
