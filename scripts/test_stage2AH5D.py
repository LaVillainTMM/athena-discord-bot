import json
import sys
import tempfile
import unittest

from pathlib import Path

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1])
)

from desktopRepair import (
    repair_command,
    scan_project,
    trailing_candidate,
    prepare_json_repair,
    apply_repair,
    parse_json
)


class RepairTests(unittest.TestCase):

    def setUp(self):

        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

        root = Path(self.tmp.name)

        self.src = root / 'source'
        self.src.mkdir()

        self.dst = root / 'output'
        self.dst.mkdir()

        self.file = self.src / 'settings.json'

        self.raw = b'{"enabled":true,"values":[1,2,],}'

        self.file.write_bytes(self.raw)

        self.active = lambda: True

    def test_routing(self):

        self.assertEqual(
            repair_command('repair json configuration'),
            'json'
        )

        self.assertIsNone(
            repair_command('plan application repair')
        )

    def test_candidate_preserves_strings(self):

        raw = b'{"text":",}", "list":[1,],}'

        fixed, positions = trailing_candidate(raw)

        self.assertEqual(
            json.loads(fixed),
            {'text': ',}', 'list': [1]}
        )

        self.assertEqual(len(positions), 2)

    def test_no_repair_for_valid(self):

        self.assertIsNone(
            trailing_candidate(b'{"x":1}')
        )

    def test_unsupported(self):

        for raw in (
            b'[,]',
            b'{"x":,}',
            b'{"x":1,"x":2,}',
            b'{"x":NaN,}'
        ):

            with self.assertRaises(ValueError):

                trailing_candidate(raw)

    def test_verified_copy(self):

        p = prepare_json_repair(
            self.file,
            self.dst,
            self.active
        )

        result = apply_repair(p, self.active)

        self.assertIn(
            'Verified repaired JSON copy',
            result
        )

        self.assertEqual(
            self.file.read_bytes(),
            self.raw
        )

        self.assertEqual(
            parse_json(
                Path(p['output']).read_bytes()
            ),
            {
                'enabled': True,
                'values': [1, 2]
            }
        )

    def test_unchanged_required(self):

        p = prepare_json_repair(
            self.file,
            self.dst,
            self.active
        )

        self.file.write_bytes(b'{"changed":1,}')

        with self.assertRaises(ValueError):

            apply_repair(p, self.active)

        self.assertEqual(
            list(self.dst.iterdir()),
            []
        )

    def test_no_overwrite(self):

        p = prepare_json_repair(
            self.file,
            self.dst,
            self.active
        )

        out = Path(p['output'])

        out.write_bytes(b'keep')

        with self.assertRaises(FileExistsError):

            apply_repair(p, self.active)

        self.assertEqual(
            out.read_bytes(),
            b'keep'
        )

    def test_cancel(self):

        with self.assertRaises(PermissionError):

            prepare_json_repair(
                self.file,
                self.dst,
                lambda: False
            )

    def test_separate_folder(self):

        with self.assertRaises(ValueError):

            prepare_json_repair(
                self.file,
                self.src,
                self.active
            )

    def test_diagnostics_without_execution(self):

        (self.src / 'valid.py').write_text(
            'raise RuntimeError("not executed")'
        )

        (self.src / 'invalid.py').write_text(
            'def broken('
        )

        out = scan_project(
            self.src,
            self.active
        )

        self.assertIn(
            'Python syntax compiled; code not executed',
            out
        )

        self.assertIn(
            'Python syntax error',
            out
        )

        self.assertIn(
            'trailing-comma repair candidate',
            out
        )


if __name__ == '__main__':

    unittest.main()