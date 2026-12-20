import copy,json,os,tempfile,unittest
from pathlib import Path
from PIL import Image
from desktopCharacter import draft,inspect_references
from desktopMesh import part_roles,bind_references
from desktopCharacterRig import PARENTS,PROBES,targets,spec_hash
from desktopCharacterRefine import (FIELDS,checked_plan,parse_plan,affected,expected_bones,
    checked_record,verify_change,prepare_refinement,refine_copy)

class RefineTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.source=self.root/'Athena_Rigged.blend'; self.source.write_bytes(b'neutral')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender'); self.exe.write_bytes(b'test')
        self.ref=self.root/'reference.png'; Image.new('RGB',(32,64),(110,120,130)).save(self.ref)
        rows,_=inspect_references([(self.ref,'front')],lambda:True)
        self.spec=draft(rows); refs,_=bind_references(self.spec,[self.ref],lambda:True)
        parts={n:dict(vertices=100,faces=100,material='Athena_'+role,digest='a'*64)
               for n,role in part_roles({'hair_style':'long'}).items()}
        bones={n:dict(parent=p,head=[.1,0,.5],tail=[.1,0,.6]) for n,p in PARENTS.items()}
        m=dict(spec_hash=spec_hash(self.spec),height=1.7,parts=parts,bones=bones,
               references={r['id']:r['preview_hash'] for r in refs})
        self.old=dict(rig=dict(manifest=m,
            weights={n:dict(vertices=100,mixed=10 if n=='Torso' else 0,
                            groups=list(targets(n)),digest='b'*64) for n in parts},
            rest_error=0,motion={n:dict(moving=[.02]*len(q[0]),stationary=0) for n,q in PROBES.items()}),
            protected={n:'c'*64 for n in parts},
            bounds={n:[[0,0,.2],[.2,.2,.5]] for n in parts})

    def plan(self,**fields):
        return dict({k:1.0 for k in FIELDS},**fields)

    def result(self,p):
        r=copy.deepcopy(self.old)
        m=r['rig']['manifest']
        m['bones']=expected_bones(self.old['rig']['manifest'],p)
        for n in affected(p,m['parts']): m['parts'][n]['digest']='d'*64
        return r

    def runner(self,exe,source,script,mode,request,output,report,active):
        if mode=='inspect': r=self.old
        elif mode.startswith('apply:'):
            self.new=self.result(json.loads(mode[6:]))
            r=self.new; output.write_bytes(b'refined')
        else: r=self.new
        report.write_text(json.dumps(r))

    def prepared(self):
        return prepare_refinement(self.exe,self.source,self.spec,[self.ref],lambda:True,self.runner)

    def test_plan_limits_and_noop(self):
        for p in (self.plan(),self.plan(nose_size=1.2),self.plan(eye_size=float('nan')),
                  self.plan(mouth_width=True),{'face_width':1.05}):
            with self.assertRaises(ValueError): checked_plan(p,self.old['bounds'])
        p=self.plan(eye_size=1.1)
        self.assertEqual(parse_plan('\n'.join(k+'='+str(v) for k,v in p.items()),self.old['bounds']),p)

    def test_hair_requires_geometry(self):
        with self.assertRaises(ValueError):
            checked_plan(self.plan(hair_length=1.1),{'HairCap','Head'})

    def test_affected_eyes_and_joints(self):
        p=self.plan(eye_size=.9)
        self.assertEqual(affected(p,self.old['bounds']),
            {k+'.'+s for k in ('Eye','Iris','Pupil') for s in ('L','R')})
        p=self.plan(shoulder_width=1.1,hip_width=.9)
        b=expected_bones(self.old['rig']['manifest'],p)
        self.assertAlmostEqual(b['upper_arm.L']['head'][0],.11)
        self.assertAlmostEqual(b['thigh.L']['head'][0],.09)
        self.assertEqual(b['head'],self.old['rig']['manifest']['bones']['head'])

    def test_protected_data_and_unexpected_change(self):
        p=self.plan(nose_size=1.1)
        r=self.result(p)
        self.assertEqual(verify_change(self.old,r,p),['Nose'])
        r['protected']['Head']='e'*64
        with self.assertRaises(ValueError): verify_change(self.old,r,p)
        r=self.result(p); r['rig']['manifest']['parts']['Head']['digest']='e'*64
        with self.assertRaises(ValueError): verify_change(self.old,r,p)
        r=self.result(p); r['rig']['weights']['Head']['digest']='e'*64
        with self.assertRaises(ValueError): verify_change(self.old,r,p)

    def test_wrong_rest_joint_and_excessive_bounds(self):
        p=self.plan(shoulder_width=1.1)
        r=self.result(p); r['rig']['manifest']['bones']['upper_arm.L']['head'][0]=.1
        with self.assertRaises(ValueError): verify_change(self.old,r,p)
        r=self.result(p); r['bounds']['Head'][1][0]=10
        with self.assertRaises(ValueError): checked_record(r,spec_hash(self.spec))

    def test_reference_mismatch(self):
        self.old['rig']['manifest']['references']['R1']='e'*64
        with self.assertRaises(ValueError): self.prepared()

    def test_copy_and_reopen(self):
        approved,old=self.prepared()
        r=refine_copy(self.exe,self.source,approved,old,self.plan(nose_size=.9),lambda:True,self.runner)
        self.assertEqual(Path(r['path']).read_bytes(),b'refined')
        self.assertEqual(self.source.read_bytes(),b'neutral')
        self.assertEqual(r['changed'],['Nose'])
        self.assertEqual(r['bones'],22)
        self.assertEqual(set(x.name for x in Path(r['path']).parent.iterdir()),
                         {'Athena_Refined.blend','Refinement.json'})

    def test_changed_source(self):
        approved,old=self.prepared(); self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            refine_copy(self.exe,self.source,approved,old,self.plan(nose_size=.9),lambda:True,
                        lambda *a:self.fail('Blender invoked'))

    def test_failed_reopen_rolls_back(self):
        approved,old=self.prepared()
        def runner(exe,source,script,mode,request,output,report,active):
            self.runner(exe,source,script,mode,request,output,report,active)
            if mode=='verify':
                r=json.loads(report.read_text()); r['protected']['Head']='e'*64
                report.write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            refine_copy(self.exe,self.source,approved,old,self.plan(nose_size=.9),lambda:True,runner)
        self.assertFalse(list(self.root.glob('Athena-refined-*')))
        self.assertEqual(self.source.read_bytes(),b'neutral')

    def test_cancel(self):
        with self.assertRaises(PermissionError):
            prepare_refinement(self.exe,self.source,self.spec,[self.ref],lambda:False,
                               lambda *a:self.fail('Blender invoked'))

if __name__=='__main__': unittest.main()
