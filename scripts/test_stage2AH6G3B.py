import copy,json,os,tempfile,unittest
from pathlib import Path
from PIL import Image
from desktopCharacter import draft,inspect_references
from desktopMesh import bind_references,part_roles
from desktopCharacterRig import PARENTS,PROBES,targets,spec_hash
from desktopCharacterMotion import CLIPS,FPS,sample_frames,expected_sample
from desktopCharacterAnimationEdit import (original_revision,checked_revision,
    revision_text,parse_revision,revision_plan,check_record,prepare_revision,revise_copy)
from desktopIntent import Intent,select

class AnimationEditTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory(); self.addCleanup(t.cleanup)
        self.root=Path(t.name)
        self.source=self.root/'Athena_idle.blend'; self.source.write_bytes(b'original')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender')
        self.exe.write_bytes(b'test')
        self.ref=self.root/'reference.png'; Image.new('RGB',(32,64),'blue').save(self.ref)
        rows,_=inspect_references([(self.ref,'front')],lambda:True)
        self.spec=draft(rows); refs,_=bind_references(self.spec,[self.ref],lambda:True)
        parts={n:dict(vertices=100,faces=100,digest='a'*64,material='Athena_'+role)
               for n,role in part_roles({'hair_style':'short'}).items()}
        m=dict(spec_hash=spec_hash(self.spec),height=1.7,parts=parts,
            references={r['id']:r['preview_hash'] for r in refs},
            bones={n:dict(parent=p,head=[0,0,0],tail=[0,0,1]) for n,p in PARENTS.items()})
        self.rig=dict(manifest=m,weights={
            n:dict(vertices=100,mixed=10 if n=='Torso' else 0,
                   groups=list(targets(n)),digest='b'*64) for n in parts},
            rest_error=0,motion={n:dict(moving=[.02]*len(v[0]),stationary=0) for n,v in PROBES.items()})
        self.before=original_revision('idle')
        self.after=copy.deepcopy(self.before)
        self.after['frames']=[1,15,40,77,100]
        self.after['strengths']['head']=[1.15,1.0,.90]

    def record(self,r):
        p=revision_plan(r)
        return dict(revision=r,clip=dict(rig=copy.deepcopy(self.rig),action=p['action'],
            fps=FPS,frames=p['frames'],curves=3*len(p['tracks']),
            samples={n:[expected_sample(p,n,f) for f in sample_frames(p)] for n in p['tracks']},
            mesh_motion={n:.02 for n in self.rig['manifest']['parts']}))

    def runner(self,exe,source,script,mode,req,output,report,active):
        if mode=='inspect': r=self.before
        elif mode.startswith('edit:'):
            r=json.loads(mode[5:])['after']; self.saved=r
            output.write_bytes(b'revised')
        elif mode=='verify': r=self.saved
        else: raise ValueError('Unexpected stage')
        report.write_text(json.dumps(self.record(r)),encoding='utf-8')

    def prepared(self):
        return prepare_revision(self.exe,self.source,self.spec,[self.ref],lambda:True,self.runner)

    def test_route(self):
        self.assertEqual(select(Intent('blender','Blender'),12)[0],'blender_character_animation_edit')

    def test_roundtrip_all_templates(self):
        for name in CLIPS:
            r=original_revision(name)
            self.assertEqual(parse_revision(name,revision_text(r)),r)
            self.assertEqual(check_record(self.record(r),spec_hash(self.spec))['revision'],r)

    def test_timing_and_selective_strength(self):
        p=revision_plan(self.after)
        self.assertEqual(p['frames'],[1,15,40,77,100])
        self.assertAlmostEqual(p['tracks']['head'][1][1],
            revision_plan(self.before)['tracks']['head'][1][1]*1.15)
        self.assertEqual(p['tracks']['head'][0],[0,0,0])
        self.assertEqual(p['tracks']['head'][-1],[0,0,0])
        self.assertEqual(p['tracks']['spine'],revision_plan(self.before)['tracks']['spine'])

    def test_invalid_timing(self):
        for f in ([0,12,24,36,48],[1,2,40,77,100],[1,20,40,60,300],
                  [1,15,40,77,True],[1,15,40,77,77],[1,15,40,77]):
            r=copy.deepcopy(self.after); r['frames']=list(f)
            with self.assertRaises(ValueError): checked_revision(r)

    def test_invalid_strengths(self):
        for values in ([1.21,1,.9],[.9,1,.79],[.9,1.1,.9],[True,1,.9],
                       [float('nan'),1,1],[1.123,1,1],[1,1]):
            r=copy.deepcopy(self.after); r['strengths']['head']=list(values)
            with self.assertRaises(ValueError): checked_revision(r)
        r=copy.deepcopy(self.after); r['strengths']['root']=[1,1,1]
        with self.assertRaises(ValueError): checked_revision(r)
        with self.assertRaises(ValueError):
            parse_revision('idle',revision_text(self.after)+'\nhead=1,1,1')

    def test_invalid_sample_and_weights(self):
        r=self.record(self.after); r['clip']['samples']['head'][1][0]=4
        with self.assertRaises(ValueError): check_record(r,spec_hash(self.spec))
        r=self.record(self.after); r['clip']['rig']['weights']['Head']['digest']='c'*64
        with self.assertRaises(ValueError): check_record(r,spec_hash(self.spec),self.rig)

    def test_reference_binding(self):
        self.rig['manifest']['references']['R1']='f'*64
        with self.assertRaises(ValueError): self.prepared()

    def test_revise_and_reopen(self):
        stamp,old=self.prepared()
        r=revise_copy(self.exe,self.source,stamp,old,self.after,lambda:True,self.runner)
        self.assertEqual(r['after'],self.after)
        self.assertEqual(r['source_sha256'],stamp[-1])
        self.assertEqual(len(r['sample_frames']),9)
        self.assertEqual(r['probes'],7)
        self.assertEqual(self.source.read_bytes(),b'original')
        self.assertEqual(set(p.name for p in Path(r['path']).parent.iterdir()),
            {'Athena_idle_Revised.blend','AnimationRevision.json'})
        self.before=self.after; self.after=copy.deepcopy(self.before)
        self.after['frames']=[1,20,40,77,100]
        new=Path(r['path']); self.source=new
        stamp,old=self.prepared()
        r2=revise_copy(self.exe,new,stamp,old,self.after,lambda:True,self.runner)
        self.assertEqual(r2['before'],self.before)

    def test_same_revision_and_source_changed(self):
        stamp,old=self.prepared()
        def reject(*args): self.fail('Blender should not run')
        with self.assertRaises(ValueError):
            revise_copy(self.exe,self.source,stamp,old,self.before,lambda:True,reject)
        self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            revise_copy(self.exe,self.source,stamp,old,self.after,lambda:True,reject)

    def test_failed_reopen_rolls_back(self):
        stamp,old=self.prepared()
        def runner(exe,source,script,mode,req,output,report,active):
            self.runner(exe,source,script,mode,req,output,report,active)
            if mode=='verify':
                r=json.loads(report.read_text()); r['clip']['samples']['head'][0][0]=1
                report.write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            revise_copy(self.exe,self.source,stamp,old,self.after,lambda:True,runner)
        self.assertFalse(list(self.root.glob('Athena-animation-edit-*')))
        self.assertEqual(self.source.read_bytes(),b'original')

    def test_cancel(self):
        with self.assertRaises(PermissionError):
            prepare_revision(self.exe,self.source,self.spec,[self.ref],lambda:False,
                lambda *a:self.fail('Blender should not run'))

if __name__=='__main__': unittest.main()
