import base64,json,os,tempfile,unittest
from pathlib import Path
from PIL import Image,ImageDraw
from desktopCharacter import draft,inspect_references
from desktopCharacterRig import spec_hash
from desktopMesh import part_roles
from desktopCharacterReview import (sha,reference,prepare_review,render_review,
    render_request,render_pixels,comparison_payload,DIMS)

class ReviewTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.source=self.root/'Athena_Rigged.blend'; self.source.write_bytes(b'project')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender'); self.exe.write_bytes(b'test')
        self.path=self.root/'ref.png'
        Image.new('RGB',(64,128),(110,120,130)).save(self.path)
        rows,previews=inspect_references([(self.path,'front')],lambda:True)
        self.spec=draft(rows); self.ref=rows[0]
        self.raw=base64.b64decode(previews[0]['data'])
        self.m=dict(spec_hash=spec_hash(self.spec),parts={n:100 for n in part_roles({'hair_style':'short'})},
            references={'R1_front':sha(self.raw)},range=[1,49],actions=1,armatures=1,materials=9)

    def runner(self,exe,source,script,mode,req,output,report,active):
        data=self.m
        if mode=='render':
            p=json.loads(req.read_text()); view=p['view']
            self.png(output,view)
            data=dict(scene=self.m,view=view,frame=p['frame'],dimensions=list(DIMS[view]))
        report.write_text(json.dumps(data))

    def png(self,path,view='front',clipped=False,blank=False):
        im=Image.new('RGBA',DIMS[view],(0,0,0,0))
        if not blank:
            ImageDraw.Draw(im).rectangle((0 if clipped else 60,40,300,350),fill=(210,160,90,255))
        im.save(path)

    def prepared(self):
        return prepare_review(self.exe,self.source,self.spec,self.path,'R1',lambda:True,self.runner)

    def test_exact_original_reference(self):
        saved,raw=reference(self.spec,self.path,'R1',lambda:True)
        self.assertEqual(raw,self.raw)
        self.assertEqual(saved,self.ref)
        Image.new('RGB',(64,128),(1,2,3)).save(self.path)
        with self.assertRaises(ValueError): self.prepared()

    def test_packed_reference_binding(self):
        self.m['references']['R1_front']='a'*64
        with self.assertRaises(ValueError): self.prepared()

    def test_view_and_frame_limits(self):
        for view,frame in [('left',1),('front',50),('front',True)]:
            with self.assertRaises(ValueError): render_request(self.m,self.ref,self.raw,view,frame)

    def test_blank_and_clipped_render(self):
        p=self.root/'output.png'
        self.png(p,blank=True)
        with self.assertRaises(ValueError): render_pixels(p,'front')
        self.png(p,clipped=True)
        with self.assertRaises(ValueError): render_pixels(p,'front')

    def test_review_and_payload(self):
        approved,m,ref,raw=self.prepared()
        r=render_review(self.exe,self.source,approved,m,ref,raw,'front',25,lambda:True,self.runner)
        self.assertEqual(self.source.read_bytes(),b'project')
        self.assertEqual(set(p.name for p in Path(r['sheet']).parent.iterdir()),
            {'Render.png','Reference.jpg','RenderReview.jpg','Comparison.png','Review.json'})
        self.assertEqual(r['frame'],25)
        self.assertEqual(len(comparison_payload(r,m)['files']),2)
        Path(r['preview']).write_bytes(raw)
        with self.assertRaises(ValueError): comparison_payload(r,m)

    def test_changed_project_blocks_render(self):
        approved,m,ref,raw=self.prepared()
        self.source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            render_review(self.exe,self.source,approved,m,ref,raw,'front',1,lambda:True,
                          lambda *a:self.fail('Blender invoked'))

    def test_failed_render_removes_outputs(self):
        approved,m,ref,raw=self.prepared()
        def runner(exe,source,script,mode,req,output,report,active):
            self.runner(exe,source,script,mode,req,output,report,active)
            self.png(output,blank=True)
        with self.assertRaises(ValueError):
            render_review(self.exe,self.source,approved,m,ref,raw,'front',1,lambda:True,runner)
        self.assertFalse(list(self.root.glob('Athena-visual-review-*')))

    def test_cancel(self):
        with self.assertRaises(PermissionError):
            prepare_review(self.exe,self.source,self.spec,self.path,'R1',lambda:False,
                           lambda *a:self.fail('Blender invoked'))

if __name__=='__main__': unittest.main()
