import json,os,tempfile,unittest
from pathlib import Path
import desktopExistingRig as existing
from desktopEditing import fingerprint

YES=lambda:True
AUTH=lambda:None

class ExistingRigTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.source=self.root/'Athena_Styled.blend'; self.source.write_bytes(b'original')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender'); self.exe.write_bytes(b'fixture')
        self.manifest=dict(rig='Human.rig',bones=160,bound=['Human'],controls={'head':{'name':'head'}},
                           missing=[],actions=['SceneAction'])
        self.bad=False
    def runner(self,exe,source,script,mode,req,out,report,active):
        if mode=='inspect': data=self.manifest
        else:
            if mode=='create': Path(out).write_bytes(b'candidate')
            data=dict(manifest=self.manifest,clips={k:{} for k in existing.CLIPS})
            if mode=='verify' and self.bad: data['clips'].pop('idle')
        Path(report).write_text(json.dumps(data))
    def test_copy_keeps_original(self):
        stamp,m=existing.prepare(self.exe,self.source,YES,AUTH,self.runner)
        result=existing.continue_copy(self.exe,self.source,stamp,m,self.root,YES,AUTH,self.runner)
        self.assertEqual(self.source.read_bytes(),b'original')
        self.assertEqual(Path(result['path']).read_bytes(),b'candidate')
        self.assertEqual(set(result['clips']),set(existing.CLIPS))
        self.assertTrue(Path(result['receipt']).is_file())
    def test_mismatch_cleans_candidate(self):
        stamp,m=existing.prepare(self.exe,self.source,YES,AUTH,self.runner)
        self.bad=True
        with self.assertRaises(ValueError):
            existing.continue_copy(self.exe,self.source,stamp,m,self.root,YES,AUTH,self.runner)
        self.assertEqual(self.source.read_bytes(),b'original')
        self.assertFalse(list(self.root.glob('Athena-existing-*')))
    def test_changed_source_refused(self):
        stamp,m=existing.prepare(self.exe,self.source,YES,AUTH,self.runner)
        self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            existing.continue_copy(self.exe,self.source,stamp,m,self.root,YES,AUTH,self.runner)

if __name__=='__main__':unittest.main()
