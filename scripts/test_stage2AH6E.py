import json,tempfile,unittest,os
from pathlib import Path
from desktopCharacter import draft
from desktopMesh import part_roles
from desktopCharacterRig import (PARENTS,PROBES,targets,spec_hash,checked_manifest,
    checked_result,prepare_rig,rig_copy)

class CharacterRigTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.source=self.root/'Athena_Blockout.blend'; self.source.write_bytes(b'original')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender')
        self.exe.write_bytes(b'test')
        self.spec=draft([dict(id='R1',view='front',sha256='a'*64,width=64,height=128,palette=['#ff0000'])])
        self.m=dict(spec_hash=spec_hash(self.spec),height=1.7,
            parts={name:dict(vertices=100,faces=100,digest='b'*64,material='Athena_'+role)
                   for name,role in part_roles({'hair_style':'short'}).items()},
            references={'R1':'c'*64},
            bones={n:dict(parent=p,head=[0,0,0],tail=[0,0,1]) for n,p in PARENTS.items()})

    def result(self):
        return dict(manifest=self.m,
            weights={n:dict(vertices=100,mixed=10 if n=='Torso' else 0,
                            groups=list(targets(n)),digest='d'*64) for n in self.m['parts']},
            rest_error=0,
            motion={n:dict(moving=[.02]*len(p[0]),stationary=0) for n,p in PROBES.items()})

    def runner(self,exe,source,script,mode,request,output,report,active):
        if mode=='inspect': data=self.m
        else:
            data=self.result()
            if mode=='rig': output.write_bytes(b'rigged')
        report.write_text(json.dumps(data))

    def prepared(self):
        return prepare_rig(self.exe,self.source,self.spec,lambda:True,self.runner)

    def test_bone_hierarchy_and_targets(self):
        self.assertEqual(len(PARENTS),22)
        self.assertEqual(PARENTS['forearm.L'],'upper_arm.L')
        self.assertEqual(targets('Iris.R'),('eye.R',))
        self.assertEqual(targets('Torso'),('spine','chest'))
        self.assertIn('root',PARENTS)

    def test_manifest_rejects_wrong_bones(self):
        self.assertEqual(checked_manifest(self.m,spec_hash(self.spec)),self.m)
        self.m['bones']['hand.L']['parent']='root'
        with self.assertRaises(ValueError): checked_manifest(self.m,spec_hash(self.spec))

    def test_manifest_rejects_wrong_spec(self):
        with self.assertRaises(ValueError): checked_manifest(self.m,'f'*64)

    def test_result_requires_valid_weights_and_motion(self):
        r=self.result(); self.assertEqual(checked_result(r,self.m),r)
        r['weights']['Torso']['mixed']=0
        with self.assertRaises(ValueError): checked_result(r,self.m)
        r=self.result(); r['motion']['eye.L']['moving'][0]=0
        with self.assertRaises(ValueError): checked_result(r,self.m)
        r=self.result(); r['motion']['shin.R']['stationary']=.2
        with self.assertRaises(ValueError): checked_result(r,self.m)

    def test_copy_and_original_preserved(self):
        approved,m=self.prepared()
        r=rig_copy(self.exe,self.source,approved,m,lambda:True,self.runner)
        path=Path(r['path'])
        self.assertEqual(path.read_bytes(),b'rigged')
        self.assertEqual(self.source.read_bytes(),b'original')
        self.assertEqual(list(path.parent.iterdir()),[path])
        self.assertEqual(r['probes'],7)

    def test_tampered_source_rejected(self):
        approved,m=self.prepared()
        self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            rig_copy(self.exe,self.source,approved,m,lambda:True,lambda *a:self.fail('Runner invoked'))

    def test_reopened_weight_mismatch_rolls_back(self):
        approved,m=self.prepared()
        def runner(exe,source,script,mode,request,output,report,active):
            self.runner(exe,source,script,mode,request,output,report,active)
            if mode=='verify':
                r=self.result(); r['weights']['Head']['digest']='e'*64
                report.write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            rig_copy(self.exe,self.source,approved,m,lambda:True,runner)
        self.assertFalse(list(self.root.glob('Athena-rigged-*')))
        self.assertEqual(self.source.read_bytes(),b'original')

    def test_cancel_stops_before_blender(self):
        with self.assertRaises(PermissionError):
            prepare_rig(self.exe,self.source,self.spec,lambda:False,lambda *a:self.fail('Runner invoked'))

if __name__=='__main__': unittest.main()
