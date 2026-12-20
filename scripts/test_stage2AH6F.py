import json,os,tempfile,unittest
from pathlib import Path
from desktopCharacter import draft
from desktopMesh import part_roles
from desktopCharacterRig import PARENTS,PROBES,targets,spec_hash
from desktopCharacterMotion import (CLIPS,clip_plan,sample_frames,expected_sample,
    verify_clip,prepare_motion,motion_copy,FPS)

class MotionTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.source=self.root/'Athena_Rigged.blend'; self.source.write_bytes(b'neutral')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender')
        self.exe.write_bytes(b'test')
        self.spec=draft([dict(id='R1',view='front',sha256='a'*64,width=64,height=128,palette=['#ffffff'])])
        parts={n:dict(vertices=100,faces=100,digest='b'*64,material='Athena_'+role)
               for n,role in part_roles({'hair_style':'short'}).items()}
        m=dict(spec_hash=spec_hash(self.spec),height=1.7,parts=parts,references={'R1':'c'*64},
               bones={n:dict(parent=p,head=[0,0,0],tail=[0,0,1]) for n,p in PARENTS.items()})
        self.baseline=dict(manifest=m,
            weights={n:dict(vertices=100,mixed=10 if n=='Torso' else 0,
                            groups=list(targets(n)),digest='d'*64) for n in parts},
            rest_error=0,motion={n:dict(moving=[.02]*len(v[0]),stationary=0) for n,v in PROBES.items()})

    def clip(self,name):
        p=clip_plan(name)
        return dict(rig=self.baseline,action=p['action'],fps=FPS,frames=p['frames'],
            samples={n:[expected_sample(p,n,f) for f in sample_frames(p)] for n in p['tracks']},
            mesh_motion={n:.02 for n in self.baseline['manifest']['parts']},curves=3*len(p['tracks']))

    def runner(self,exe,source,script,mode,req,output,report,active):
        data=self.baseline if mode=='inspect' else self.clip(mode.partition('_')[2])
        if mode.startswith('create_'): output.write_bytes(b'animated')
        report.write_text(json.dumps(data))

    def prepared(self):
        return prepare_motion(self.exe,self.source,self.spec,lambda:True,self.runner)

    def test_all_templates(self):
        self.assertEqual(len(CLIPS),6)
        for name in CLIPS:
            p=clip_plan(name)
            self.assertTrue(set(p['tracks'])<=set(PARENTS))
            self.assertGreaterEqual(len(p['tracks']),3)
            self.assertEqual(len(sample_frames(p)),9)
            for track in p['tracks'].values():
                self.assertEqual(track[0],[0,0,0])
                self.assertEqual(track[-1],[0,0,0])
            self.assertEqual(verify_clip(self.clip(name),self.baseline,name)['fps'],24)

    def test_invalid_clip(self):
        for name in ('unknown','../custom',None):
            with self.assertRaises(ValueError): clip_plan(name)

    def test_wrong_intermediate_sample(self):
        r=self.clip('idle')
        r['samples']['head'][1][0]=4
        with self.assertRaises(ValueError): verify_clip(r,self.baseline,'idle')

    def test_missing_curves(self):
        r=self.clip('greeting'); r['curves']-=1
        with self.assertRaises(ValueError): verify_clip(r,self.baseline,'greeting')

    def test_no_mesh_motion(self):
        r=self.clip('attentive')
        r['mesh_motion']={n:0 for n in r['mesh_motion']}
        with self.assertRaises(ValueError): verify_clip(r,self.baseline,'attentive')

    def test_copy_and_reopen(self):
        approved,b=self.prepared()
        for name in CLIPS:
            r=motion_copy(self.exe,self.source,approved,b,name,lambda:True,self.runner)
            path=Path(r['path'])
            self.assertEqual(path.read_bytes(),b'animated')
            self.assertEqual(list(path.parent.iterdir()),[path])
            self.assertEqual(r['samples'],9)
        self.assertEqual(self.source.read_bytes(),b'neutral')

    def test_changed_source(self):
        approved,b=self.prepared()
        self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            motion_copy(self.exe,self.source,approved,b,'idle',lambda:True,lambda *a:self.fail('Blender invoked'))

    def test_reopen_rollback(self):
        approved,b=self.prepared()
        def runner(exe,source,script,mode,req,output,report,active):
            self.runner(exe,source,script,mode,req,output,report,active)
            if mode.startswith('verify_'):
                r=json.loads(report.read_text())
                r['rig']['weights']['Head']['digest']='f'*64
                report.write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            motion_copy(self.exe,self.source,approved,b,'idle',lambda:True,runner)
        self.assertFalse(list(self.root.glob('Athena-motion-*')))
        self.assertEqual(self.source.read_bytes(),b'neutral')

    def test_cancel(self):
        with self.assertRaises(PermissionError):
            prepare_motion(self.exe,self.source,self.spec,lambda:False,lambda *a:self.fail('Blender invoked'))

if __name__=='__main__': unittest.main()
