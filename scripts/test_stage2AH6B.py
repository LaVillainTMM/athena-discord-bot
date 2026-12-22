import ast
import unittest
from pathlib import Path

from desktopIntent import (
    Intent,interpret,options,preflight,report,select
)


class IntentTests(unittest.TestCase):

    def test_blender(self):
        result=interpret(
            'Athena, desktop task finish creating your desktop animation '
            'in Blender from reference pictures'
        )

        self.assertEqual(
            result,Intent('blender','Blender')
        )

        self.assertIn(
            'Whole-character generation',
            report(result,'found')
        )

    def test_conversational(self):
        self.assertEqual(
            interpret(
                'Athena, I want you to create your character in Blender'
            ),
            Intent('blender','Blender')
        )

    def test_game(self):
        self.assertEqual(
            interpret(
                'Athena desktop task join Naruto Storm Connections '
                'and play me as player 2'
            ),
            Intent('player2','Naruto Storm Connections')
        )

    def test_mods(self):
        self.assertEqual(
            interpret(
                'Desktop task: install these mods for Star Wars Battlefront II '
                'using Frosty Mod Manager'
            ),
            Intent('mods','STAR WARS Battlefront II')
        )

        self.assertIn(
            'Frosty import, activation',
            report(Intent('mods'),'not_selected')
        )

    def test_repair(self):
        self.assertEqual(
            interpret(
                'Desktop task fix the Naruto Storm Connections mod manager application'
            ),
            Intent('repair')
        )

    def test_launch(self):
        self.assertEqual(
            interpret('Athena desktop task open Blender'),
            Intent('launch','Blender')
        )

    def test_preserves_regular_chat(self):
        for text in (
            'open Blender',
            'Chat history',
            'Discord DM history',
            'Research asset: clothing',
            'Athena, tell me how to make a character',
            'Athena, I want you to explain physics',
            'Athena, I want you to create a poem',
            'Athena, I want you to research https://example.test',
            'Athena, I want you to create a poem about love/hate'
        ):
            self.assertIsNone(interpret(text),text)

    def test_ambiguous(self):
        self.assertEqual(
            interpret(
                'Desktop task finish Blender animation then play me as player 2'
            ).kind,'ambiguous'
        )

        self.assertEqual(
            interpret(
                'Desktop task open Blender and Tekken 8'
            ).kind,'ambiguous'
        )

    def test_blocked(self):
        for text in (
            'desktop task delete files',
            'desktop task open Blender; powershell',
            'desktop task download Blender',
            'desktop task do not open Blender',
            'desktop task open https://example.test',
            'desktop task'
        ):
            self.assertEqual(
                interpret(text).kind,'unsupported'
            )

    def test_preflight(self):
        result=Intent('blender','Blender')
        called=[]

        def discover(name):
            called.append(name)
            return ('exe','x','Blender')

        self.assertEqual(
            preflight(result,discover,lambda:True),
            'found'
        )

        self.assertEqual(called,['Blender'])

        self.assertEqual(
            preflight(Intent('repair'),discover,lambda:True),
            'not_selected'
        )

    def test_cancel(self):
        with self.assertRaises(PermissionError):
            preflight(
                Intent('blender','Blender'),
                lambda n:self.fail('discovery'),
                lambda:False
            )

        alive=[True]

        def discover(n):
            alive[0]=False

            return ('exe','x','Blender')

        with self.assertRaises(PermissionError):
            preflight(
                Intent('blender','Blender'),
                discover,
                lambda:alive[0]
            )

    def test_dispatch_allowlist(self):
        intent=Intent('blender','Blender')

        self.assertEqual(
            select(intent,1)[0],
            'blender_inventory'
        )

        self.assertEqual(select(intent,5)[0],'blender_character')

        self.assertEqual(select(intent,6)[0],'blender_mesh')

        self.assertEqual(select(intent,7)[0],'blender_character_rig')

        self.assertEqual(select(intent,8)[0],'blender_character_motion')

        self.assertEqual(select(intent,9)[0],'blender_character_visual')

        self.assertEqual(select(intent,10)[0],'blender_character_refine')

        self.assertEqual(select(intent,15)[0],'blender_character_detail')

        self.assertEqual(select(intent,17)[0],'blender_production')

        self.assertEqual(select(intent,23)[0],'blender_studio')

        self.assertEqual(select(intent,24)[0],'blender_atelier')

        for bad in (0,25,True,'1'):
            with self.assertRaises(ValueError):
                select(intent,bad)

        with self.assertRaises(ValueError):
            options(Intent('launch','powershell.exe'))

    def test_typed_route_guards(self):
        source=Path('AthenaDesktop.pyw').read_text(
            encoding='utf-8-sig'
        )

        module=ast.parse(source)

        route=next(
            n for n in module.body
            if isinstance(n,ast.FunctionDef)
            and n.name=='route_desktop_intent'
        )

        calls=[]

        class Mode:
            value=False

            def get(self):
                return self.value

        mode=Mode()

        ns={
            'interpret_intent':interpret,
            'full':mode,
            'device_ready':mode.get,
            'oauth_token':'verified',
            'show':lambda s:calls.append('show'),
            'owner_action':lambda *a:calls.append('approval')
        }

        exec(
            compile(
                ast.Module(body=[route],type_ignores=[]),
                'route',
                'exec'
            ),
            ns
        )

        run=ns['route_desktop_intent']

        self.assertFalse(run('Chat history'))

        self.assertTrue(
            run('desktop task open Blender')
        )

        self.assertEqual(calls,['show'])

        mode.value=True

        self.assertTrue(
            run('desktop task delete files')
        )

        self.assertEqual(calls,['show','show'])

        self.assertTrue(
            run('desktop task open Blender')
        )

        self.assertEqual(
            calls,['show','show','show','approval']
        )