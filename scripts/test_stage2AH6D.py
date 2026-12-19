import hashlib,json,tempfile,unittest
from pathlib import Path
from desktopCharacter import draft,inspect_references
from desktopMesh import (suggested_plan,checked_plan,plan_text,parse_plan,bind_references,
    checked_request,part_roles,verify_report,build_character,COLORS,FIXED)
from desktopEditing import linear_color
try:
    from PIL import Image
except ImportError:
    Image=None

class MeshTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)

    def inputs(self):
        if Image is None: self.skipTest('Pillow unavailable')
        a=self.root/'front.png'; b=self.root/'side.png'
        Image.new('RGB',(64,128),'red').save(a)
        Image.new('RGB',(48,128),'blue').save(b)
        rows,_=inspect_references([(a,'front'),(b,'side')],lambda:True)
        return draft(rows),a,b

    def fixture(self):
        spec,a,b=self.inputs()
        refs,images=bind_references(spec,[b,a],lambda:True)
        return spec,suggested_plan(spec),refs,images

    def test_plan_typed_and_bounded(self):
        spec,_,_=self.inputs()
        spec['fields']={'proportions':'height=1.8;heads=6.5','skin':'#754930','hair':'long',
                        'outfit':'not a typed value'}
        p=suggested_plan(spec)
        self.assertEqual(p['height'],1.8)
        self.assertEqual(p['heads'],6.5)
        self.assertEqual(p['skin'],'#754930')
        self.assertEqual(p['hair_style'],'long')
        self.assertEqual(parse_plan(plan_text(p)),p)
        for bad in (float('nan'),0,True,10):
            with self.assertRaises(ValueError): checked_plan(dict(p,height=bad))
        with self.assertRaises(ValueError): parse_plan(plan_text(p)+'\nextra=execute')

    def test_reference_binding(self):
        spec,a,b=self.inputs()
        refs,images=bind_references(spec,[b,a],lambda:True)
        self.assertEqual([r['view'] for r in refs],['front','side'])
        self.assertEqual(hashlib.sha256(images['R1']).hexdigest(),refs[0]['preview_hash'])
        with self.assertRaises(ValueError): bind_references(spec,[a],lambda:True)
        Image.new('RGB',(64,128),'green').save(a)
        with self.assertRaises(ValueError): bind_references(spec,[a,b],lambda:True)

    def test_cancel_before_file_read(self):
        spec,a,b=self.inputs()
        with self.assertRaises(PermissionError):
            bind_references(spec,[a,b],lambda:False)

    def test_request_and_hairstyle(self):
        spec,p,refs,_=self.fixture()
        req=checked_request(dict(plan=p,references=refs,spec_hash='a'*64))
        self.assertIn('HairCap',part_roles(req['plan']))
        self.assertNotIn('HairCap',part_roles(dict(p,hair_style='none')))
        self.assertIn('HairBack',part_roles(dict(p,hair_style='long')))
        with self.assertRaises(ValueError):
            checked_request(dict(req,script='arbitrary'))

    def report(self,req):
        p=req['plan']
        return dict(spec_hash=req['spec_hash'],
            parts={k:dict(role=role,vertices=100,faces=100,digest='a'*64) for k,role in part_roles(p).items()},
            colors={k:linear_color(v) for k,v in (p|FIXED).items() if k in COLORS or k in FIXED},
            references={r['id']:r['preview_hash'] for r in req['references']},
            bounds=[[-.4,-.15,0],[.4,.15,p['height']]])

    def test_report_denies_wrong_refs_and_materials(self):
        spec,p,refs,_=self.fixture()
        req=checked_request(dict(plan=p,references=refs,spec_hash='a'*64))
        r=self.report(req); path=self.root/'r.json'
        path.write_text(json.dumps(r))
        self.assertEqual(verify_report(path,req),r)
        r['references']['R1']='0'*64; path.write_text(json.dumps(r))
        with self.assertRaises(ValueError): verify_report(path,req)
        r=self.report(req); r['colors']['skin']=[0,0,0,1]; path.write_text(json.dumps(r))
        with self.assertRaises(ValueError): verify_report(path,req)

    def fake_exe(self):
        import os
        exe=self.root/('blender.exe' if os.name=='nt' else 'blender')
        exe.write_bytes(b'test')
        return exe

    def test_build_and_cleanup(self):
        spec,p,refs,images=self.fixture()
        def builder(exe,script,request,output,report,active):
            req=json.loads(request.read_text())
            output.write_bytes(b'test blend')
            report.write_text(json.dumps(self.report(req)))
        def reopen(exe,source,script,mode,request,output,report,active):
            req=json.loads(request.read_text())
            report.write_text(json.dumps(self.report(req)))
        r=build_character(self.fake_exe(),self.root,spec,p,refs,images,lambda:True,builder,reopen)
        path=Path(r['path'])
        self.assertEqual(list(path.parent.iterdir()),[path])
        self.assertEqual(r['references'],2)

    def test_reopen_mismatch_rolls_back(self):
        spec,p,refs,images=self.fixture()
        def builder(exe,script,request,output,report,active):
            req=json.loads(request.read_text())
            output.write_bytes(b'test blend')
            report.write_text(json.dumps(self.report(req)))
        def reopen(exe,source,script,mode,request,output,report,active):
            req=json.loads(request.read_text())
            r=self.report(req); r['parts']['Head']['digest']='b'*64
            report.write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            build_character(self.fake_exe(),self.root,spec,p,refs,images,lambda:True,builder,reopen)
        self.assertEqual(list(self.root.glob('Athena-character-*')),[])

    def test_reject_tampered_previews(self):
        spec,p,refs,images=self.fixture()
        images['R1']+=b'wrong'
        with self.assertRaises(ValueError):
            build_character(self.fake_exe(),self.root,spec,p,refs,images,lambda:True,
                lambda *args:self.fail('Builder invoked'))

if __name__=='__main__': unittest.main()
