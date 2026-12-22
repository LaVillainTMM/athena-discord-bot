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
                           missing=[],actions=['SceneAction'],frames=[1,25,49,73,97])
        self.bad=False
    def runner(self,exe,source,script,mode,req,out,report,active):
        if mode=='inspect': data=self.manifest
        else:
            if mode=='create': Path(out).write_bytes(b'candidate')
            data=dict(manifest=self.manifest,clips={k:dict(action=existing.PREFIX+k,frames=self.manifest['frames'],curves=7,
                peak_relative_mesh_motion=.02) for k in existing.CLIPS})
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

    def test_reopen_roundoff_allowed_but_not_motion_loss(self):
        import copy
        clips={k:dict(action=existing.PREFIX+k,frames=self.manifest['frames'],curves=7,
                      peak_relative_mesh_motion=.02) for k in existing.CLIPS}
        a=dict(manifest=self.manifest,clips=clips)
        b=copy.deepcopy(a)
        b['clips']['idle']['peak_relative_mesh_motion']+=.000001
        existing.compare_results(a,b,self.manifest)
        b['clips']['idle']['peak_relative_mesh_motion']=0
        with self.assertRaisesRegex(ValueError,'motion measurement'):
            existing.compare_results(a,b,self.manifest)

    def test_diagnostic_preserves_create_reason(self):
        stamp,m=existing.prepare(self.exe,self.source,YES,AUTH,self.runner)
        def rejected(exe,source,script,mode,req,out,report,active):
            Path(report).write_text(json.dumps({'error':'Verify idle clip: No verified mesh movement'}))
        with self.assertRaisesRegex(existing.ExistingRigError,'Create animation in Blender: Verify idle clip: No verified mesh movement'):
            existing.continue_copy(self.exe,self.source,stamp,m,self.root,YES,AUTH,rejected)
        self.assertEqual(self.source.read_bytes(),b'original')
        self.assertFalse(list(self.root.glob('Athena-existing-*')))

    def test_output_folder_diagnostic(self):
        stamp,m=existing.prepare(self.exe,self.source,YES,AUTH,self.runner)
        with self.assertRaisesRegex(existing.ExistingRigError,'Output folder selection: Wrong selection type'):
            existing.continue_copy(self.exe,self.source,stamp,m,self.source,YES,AUTH,self.runner)

if __name__=='__main__':unittest.main()
