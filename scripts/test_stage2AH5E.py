import stat
import sys
import tempfile
import unittest
import zipfile

from pathlib import Path

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1])
)

from desktopMods import (
    mod_command,
    archive_rows,
    stage_plan,
    stage_pack,
    install_plan,
    install_or_rollback,
    load_manifest,
    MANIFEST
)


class ModTests(unittest.TestCase):

    def setUp(self):

        self.tmp = tempfile.TemporaryDirectory()

        self.addCleanup(
            self.tmp.cleanup
        )

        self.root = Path(self.tmp.name)

        self.archive = self.root / 'mod.zip'

        self.stage = self.root / 'staging'
        self.stage.mkdir()

        self.loader = self.root / 'loader'
        self.loader.mkdir()

        self.active = lambda: True

    def archive_with(self, rows):

        with zipfile.ZipFile(self.archive, 'w') as z:

            for path, data in rows:

                z.writestr(path, data)

    def prepare(self):

        self.archive_with([
            ('Pack/asset.pak', b'example'),
            ('readme.txt', b'notes')
        ])

        return stage_plan(
            self.archive,
            self.stage,
            'Example game',
            self.active
        )

    def staged(self):

        p = self.prepare()

        stage_pack(p, self.active)

        return Path(p['destination'])

    def test_routing(self):

        self.assertEqual(
            mod_command('stage mod pack'),
            'stage'
        )

        self.assertIsNone(
            mod_command('plan mod installation')
        )

    def test_archive_constraints(self):

        for rows in (
            [('../outside.pak', b'x')],
            [('bad.exe', b'x')],
            [('CON.txt', b'x')],
            [('CON .txt', b'x')],
            [('p/a.pak', b'x'), ('P/b.pak', b'y')],
            [('file.pak', b'x'), ('file.pak/a.txt', b'y')],
            [('a.pak', b'x'), ('A.PAK', b'y')],
            [('athena-mod-manifest.json', b'{}')]
        ):

            self.archive_with(rows)

            with self.assertRaises(ValueError):

                archive_rows(
                    self.archive,
                    self.active
                )

    def test_symlink_rejected(self):

        row = zipfile.ZipInfo('link.txt')

        row.create_system = 3

        row.external_attr = (
            stat.S_IFLNK | 0o777
        ) << 16

        self.archive_with([
            (row, b'../x')
        ])

        with self.assertRaises(ValueError):

            archive_rows(
                self.archive,
                self.active
            )

    def test_stage_and_manifest(self):

        root = self.staged()

        _, m, _ = load_manifest(
            root,
            self.active
        )

        self.assertEqual(
            len(m['files']),
            2
        )

        self.assertEqual(
            (root / 'Pack/asset.pak').read_bytes(),
            b'example'
        )

        self.assertTrue(
            (root / MANIFEST).is_file()
        )

    def test_changed_archive(self):

        p = self.prepare()

        self.archive_with([
            ('different.txt', b'changed')
        ])

        with self.assertRaises(ValueError):

            stage_pack(
                p,
                self.active
            )

        self.assertEqual(
            list(self.stage.iterdir()),
            []
        )

    def test_stage_no_overwrite(self):

        p = self.prepare()

        dest = Path(p['destination'])
        dest.mkdir()

        with self.assertRaises(FileExistsError):

            stage_pack(
                p,
                self.active
            )

    def test_tampered_stage(self):

        root = self.staged()

        (root / 'readme.txt').write_bytes(b'changed')

        with self.assertRaises(ValueError):

            install_plan(
                root,
                self.loader,
                self.active
            )

    def test_unexpected_stage_file(self):

        root = self.staged()

        (root / 'extra.txt').write_bytes(b'x')

        with self.assertRaises(ValueError):

            install_plan(
                root,
                self.loader,
                self.active
            )

    def test_install_and_rollback(self):

        root = self.staged()

        p = install_plan(
            root,
            self.loader,
            self.active
        )

        receipt = install_or_rollback(
            p,
            self.active
        )

        dest = Path(p['destination'])

        self.assertIn(
            'Verified package copied',
            receipt
        )

        self.assertFalse(
            (dest / MANIFEST).exists()
        )

        self.assertEqual(
            (dest / 'Pack/asset.pak').read_bytes(),
            b'example'
        )

        rollback = install_plan(
            root,
            self.loader,
            self.active,
            True
        )

        install_or_rollback(
            rollback,
            self.active
        )

        self.assertFalse(dest.exists())
        self.assertTrue(root.exists())

    def test_do_not_remove_changed_install(self):

        root = self.staged()

        p = install_plan(
            root,
            self.loader,
            self.active
        )

        install_or_rollback(
            p,
            self.active
        )

        dest = Path(p['destination'])

        (dest / 'readme.txt').write_bytes(b'changed')

        with self.assertRaises(ValueError):

            install_plan(
                root,
                self.loader,
                self.active,
                True
            )

        self.assertTrue(dest.exists())

    def test_install_no_overwrite(self):

        root = self.staged()

        p = install_plan(
            root,
            self.loader,
            self.active
        )

        Path(p['destination']).mkdir()

        with self.assertRaises(FileExistsError):

            install_or_rollback(
                p,
                self.active
            )

    def test_cancel(self):

        self.prepare()

        with self.assertRaises(PermissionError):

            stage_plan(
                self.archive,
                self.stage,
                'Example game',
                lambda: False
            )


if __name__ == '__main__':

    unittest.main()