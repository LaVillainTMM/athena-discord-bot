import copy
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from desktopFrosty import (frosty_command, manager, normalize, pack_expected,
    pack_change, library_snapshot, import_plan, verify_import, import_mod)
from desktopMods import stage_plan, stage_pack

ACTIVE = lambda: True


def snap():
    return dict(window='1',process='2',start='3',path='FrostyModManager.exe',
        title='Frosty Mod Manager - 1.0.6.3 (Battlefront II)',pack='Test',
        available=[dict(name='Alpha',enabled=None),dict(name='Beta',enabled=None)],
        applied=[dict(name='Alpha',enabled=True)])


class FrostyTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.lib=self.root/'library'
        self.lib.mkdir()
        self.stages=self.root/'stages'
        self.stages.mkdir()
        z=self.root/'pack.zip'
        with zipfile.ZipFile(z,'w') as f:
            f.writestr('test.fbmod',b'fixture not a real Frosty file')
        plan=stage_plan(z,self.stages,'Battlefront II',ACTIVE)
        stage_pack(plan,ACTIVE)
        self.stage=Path(plan['destination'])

    def test_commands(self):
        for key,op in [('audit frosty mods','audit'),('import frosty mod','import'),
                       ('activate frosty mod','activate'),('deactivate frosty mod','deactivate'),
                       ('undo last frosty pack change','undo')]:
            self.assertEqual(frosty_command(key),op)
        self.assertIsNone(frosty_command('uninstall all mods'))

    def test_manager(self):
        p=self.root/'FrostyModManager.exe'
        p.write_bytes(b'fixture')
        self.assertEqual(manager(p),p)
        with self.assertRaises(ValueError): manager(self.stage/'test.fbmod')

    def test_add_undo(self):
        before=snap()
        after=pack_expected(before,'activate','Beta')
        self.assertEqual(after['applied'][-1],{'name':'Beta','enabled':True})
        self.assertEqual(pack_expected(after,'remove','Beta'),before)

    def test_deactivate_restore(self):
        before=snap()
        after=pack_expected(before,'deactivate','Alpha')
        self.assertFalse(after['applied'][0]['enabled'])
        self.assertEqual(pack_expected(after,'activate','Alpha'),before)

    def test_invalid_changes(self):
        for op,name in [('activate','Alpha'),('deactivate','Beta'),('activate','beta'),
                        ('delete','Alpha'),('remove','Beta')]:
            with self.assertRaises(ValueError): pack_expected(snap(),op,name)

    def test_duplicate(self):
        before=snap()
        before['available'].append(dict(name='alpha',enabled=None))
        with self.assertRaises(ValueError): normalize(before)

    def test_invalid_snapshot(self):
        before=snap()
        before['applied'][0]['enabled']='true'
        with self.assertRaises(ValueError): normalize(before)

    def test_version(self):
        before=snap()
        before['title']='Frosty Mod Manager - 2.0 (Battlefront II)'
        with self.assertRaises(ValueError): normalize(before)

    def test_verified_change(self):
        before=snap()
        after=pack_expected(before,'activate','Beta')
        self.assertEqual(pack_change('exe',before,'activate','Beta',ACTIVE,
            invoke=lambda *args:after),after)

    def test_changed_pack(self):
        after=pack_expected(snap(),'activate','Beta')
        after['pack']='Other'
        with self.assertRaises(ValueError):
            pack_change('exe',snap(),'activate','Beta',ACTIVE,invoke=lambda *args:after)

    def test_import_verify(self):
        plan=import_plan(self.stage,self.lib,ACTIVE)
        with self.assertRaises(ValueError): verify_import(plan,ACTIVE)
        (self.lib/'test.fbmod').write_bytes(Path(plan['source']).read_bytes())
        verify_import(plan,ACTIVE)

    def test_conflict(self):
        (self.lib/'TEST.fbmod').write_bytes(b'different')
        with self.assertRaisesRegex(ValueError,'conflict'): import_plan(self.stage,self.lib,ACTIVE)

    def test_identical(self):
        (self.lib/'test.fbmod').write_bytes((self.stage/'test.fbmod').read_bytes())
        with self.assertRaisesRegex(ValueError,'Identical'): import_plan(self.stage,self.lib,ACTIVE)

    def test_library_changed(self):
        (self.lib/'old.fbmod').write_bytes(b'original')
        plan=import_plan(self.stage,self.lib,ACTIVE)
        (self.lib/'old.fbmod').write_bytes(b'changed')
        (self.lib/'test.fbmod').write_bytes(Path(plan['source']).read_bytes())
        with self.assertRaises(ValueError): verify_import(plan,ACTIVE)

    def test_import_result(self):
        plan=import_plan(self.stage,self.lib,ACTIVE)
        after=snap()
        after['available'].append(dict(name='Imported',enabled=None))
        def invoke(*args):
            (self.lib/'test.fbmod').write_bytes(Path(plan['source']).read_bytes())
            return after
        self.assertEqual(import_mod('exe',snap(),plan,ACTIVE,invoke),after)

    def test_cancellation(self):
        with self.assertRaises(PermissionError):
            import_plan(self.stage,self.lib,lambda:False)

    def test_changed_stage(self):
        plan=import_plan(self.stage,self.lib,ACTIVE)
        (self.stage/'test.fbmod').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            import_mod('exe',snap(),plan,ACTIVE,lambda *args:self.fail('invoked'))

    def test_no_nested_library(self):
        (self.lib/'nested').mkdir()
        with self.assertRaises(ValueError): library_snapshot(self.lib,ACTIVE)

    def test_intent_route(self):
        from desktopIntent import interpret, options
        intent=interpret('Athena desktop task import mods through Frosty')
        self.assertEqual(intent.kind,'mods')
        self.assertIn('mods_frosty_import',[x[0] for x in options(intent)])
