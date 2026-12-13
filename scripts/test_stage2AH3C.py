import json
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopEditing import material_spec,checked_spec,linear_color,fingerprint,edit_copy


class EditTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)
        self.source=self.folder/'original.blend'
        self.source.write_bytes(b'original')
        self.exe=self.folder/'blender.exe'
        self.exe.touch()
        self.spec=material_spec('Coat',0,'#336699',0.4)
        self.approved=fingerprint(self.source,lambda:True)
        self.calls=[]

    def runner(self,exe,source,script,mode,specfile,output,report,check):
        self.calls.append(mode)
        if mode=='edit':
            output.write_bytes(b'new copy')
        report.write_text(json.dumps({'name':'Coat','slot':0,'material':'AthenaEdit_test',
            'rgba':linear_color(self.spec['color']),'roughness':0.4}))

    def execute(self,runner=None,check=lambda:True):
        return edit_copy(self.exe,self.source,self.approved,self.spec,check,runner or self.runner)

    def test_validation(self):
        for args in [('Coat',-1,'#000000',0.4),('Coat',0,'red',0.4),
                     ('Coat',0,'#000000',float('nan')),('Coat',True,'#000000',0.4)]:
            with self.assertRaises(ValueError): material_spec(*args)
        with self.assertRaises(ValueError): checked_spec(dict(self.spec,command='anything'))
        self.assertAlmostEqual(linear_color('#808080')[0],0.21586,places=4)

    def test_copy_and_reopen(self):
        result=self.execute()
        self.assertEqual(self.calls,['edit','verify'])
        self.assertEqual(self.source.read_bytes(),b'original')
        self.assertEqual(Path(result['path']).read_bytes(),b'new copy')
        self.assertEqual(list(Path(result['path']).parent.iterdir()),[Path(result['path'])])

    def test_stale_source(self):
        self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError): self.execute()
        self.assertEqual(self.calls,[])

    def test_canceled(self):
        with self.assertRaises(PermissionError): self.execute(check=lambda:False)
        self.assertEqual(self.calls,[])

    def test_wrong_report(self):
        def runner(*args):
            self.runner(*args)
            if args[3]=='verify':
                p=args[6]
                r=json.loads(p.read_text())
                r['roughness']=0.9
                p.write_text(json.dumps(r))
        with self.assertRaises(ValueError): self.execute(runner)
        self.assertEqual(list(self.folder.glob('Athena-edit-*')),[])
        self.assertEqual(self.source.read_bytes(),b'original')

    def test_source_changed_during_edit(self):
        def runner(*args):
            self.runner(*args)
            self.source.write_bytes(b'outside change')
        with self.assertRaises(ValueError): self.execute(runner)
        self.assertEqual(self.calls,['edit'])
        self.assertEqual(list(self.folder.glob('Athena-edit-*')),[])
        self.assertEqual(self.source.read_bytes(),b'outside change')

    def test_cancel_after_edit(self):
        allowed=[True]
        def runner(*args):
            self.runner(*args)
            allowed[0]=False
        with self.assertRaises(PermissionError): self.execute(runner,lambda:allowed[0])
        self.assertEqual(self.calls,['edit'])
        self.assertEqual(list(self.folder.glob('Athena-edit-*')),[])


if __name__=='__main__':
    unittest.main()
