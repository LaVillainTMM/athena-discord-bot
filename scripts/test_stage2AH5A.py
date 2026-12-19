import sys
import tempfile
import unittest
import zipfile

from pathlib import Path

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1])
)

from desktopWorkflows import (
    workflow_command,
    inspect_project,
    inspect_zip,
    game_report
)


class Workflows(unittest.TestCase):

    def test_routing(self):

        cases = [
            (
                'athena join the game and play me as player 2',
                'game'
            ),
            (
                'athena i downloaded the naruto mod manager file fix the application',
                'repair'
            ),
            (
                'athena configure set up and install my star wars mod packs',
                'mods'
            ),
            ('open tekken 8', None),
            ('inspect animation', None),
            ('chat history', None)
        ]

        for text, expected in cases:

            self.assertEqual(
                workflow_command(text),
                expected
            )

    def test_project(self):

        with tempfile.TemporaryDirectory() as tmp:

            p = Path(tmp)

            (p / 'package.json').write_text(
                '{"main":"missing.js"}'
            )

            before = (
                p / 'package.json'
            ).read_bytes()

            result = inspect_project(
                p,
                lambda: True
            )

            self.assertIn(
                'Declared main not seen',
                result
            )

            self.assertEqual(
                (p / 'package.json').read_bytes(),
                before
            )

            self.assertEqual(
                len(list(p.iterdir())),
                1
            )

    def test_zip(self):

        with tempfile.TemporaryDirectory() as tmp:

            p = Path(tmp) / 'mods.zip'

            with zipfile.ZipFile(p, 'w') as z:

                z.writestr('../outside.exe', 'test')
                z.writestr('Folder/a.txt', 'a')
                z.writestr('folder/A.txt', 'b')

            result = inspect_zip(
                p,
                lambda: True
            )

            for flag in (
                'Unsafe Windows path',
                'Duplicate Windows path',
                'Executable or script content'
            ):

                self.assertIn(flag, result)

            self.assertEqual(
                list(Path(tmp).iterdir()),
                [p]
            )

    def test_cancel(self):

        with self.assertRaises(PermissionError):

            inspect_project(
                'unused',
                lambda: False
            )

    def test_game(self):

        result = game_report(
            'Tekken 8',
            lambda _: (
                'steam',
                '123',
                'Tekken 8'
            ),
            lambda: True,
            lambda: [1, 2]
        )

        self.assertIn(
            'XInput slots: 1, 2',
            result
        )

        self.assertIn(
            'No online automation',
            result
        )

    def test_valid_archive(self):

        with tempfile.TemporaryDirectory() as tmp:

            p = Path(tmp) / 'mods.zip'

            with zipfile.ZipFile(p, 'w') as z:

                z.writestr('mod/data.txt', 'abc')

            self.assertIn(
                'none detected',
                inspect_zip(
                    p,
                    lambda: True
                )
            )


if __name__ == '__main__':

    unittest.main()