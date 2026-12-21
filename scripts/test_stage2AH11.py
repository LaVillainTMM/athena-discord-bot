import tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from desktopCharacter import draft,inspect_references
from desktopMesh import suggested_plan
from desktopIntent import production_request
import desktopProduction as p

class ProductionTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.ref=self.root/'front.png'
        Image.new('RGB',(24,48),'red').save(self.ref)
        self.active=lambda:True
        self.spec=draft(inspect_references([(self.ref,'front')],self.active)[0])
        self.scope='a'*64
        self.plan=p.plan_for(self.spec,'new',suggested_plan(self.spec),None,{},False)
        self.exe=self.root/('blender.exe' if __import__('os').name=='nt' else 'blender')
        self.exe.write_bytes(b'fake')
        self.folder=p.create(self.root,self.exe,self.spec,self.scope,self.plan,None,self.active)

    def write(self,name):
        path=self.folder/name
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(name.encode())
        return str(path)

    def load(self):
        return p.load(self.folder,self.spec,self.scope,self.active)

    def run_pipeline(self,finish=False,expected=None):
        return p.run(self.folder,self.exe,self.spec,self.scope,[self.ref],self.active,
            lambda:None,finish=finish,expected=expected)

    def test_direct_route(self):
        self.assertTrue(production_request('Athena finish creating her character and animation rig in Blender'))
        self.assertTrue(production_request('Athena complete your desktop animation in Blender'))
        self.assertFalse(production_request('Athena open Blender'))
        self.assertFalse(production_request('Athena finish animation in Blender; delete files'))

    def test_production_checkpoint_and_two_phase_resume(self):
        calls=[]
        def build(*a):
            calls.append('mesh'); return {'path':self.write('mesh.blend')}
        def rig(*a):
            calls.append('rig'); return {'path':self.write('rig.blend')}
        def capture(*a):
            calls.append('review'); return {'rows':[{'review':{'sheet':self.write('review/Comparison.png')}}]}
        def clip(*a):
            calls.append(a[4]);return {'path':self.write(a[4]+'.blend')}
        def export(*a,**k):
            calls.append('avatar'); self.write('avatar/Avatar.json'); return {'folder':str(self.folder/'avatar')}
        with patch.multiple(p,build_character=build,prepare_rig=lambda *a:(1,2),rig_copy=rig,
                capture=capture,prepare_motion=lambda *a:(1,2),motion_copy=clip,
                prepare_avatar=lambda *a:1,export_avatar=export,
                package_info=lambda *a:{'spec_hash':p.spec_hash(self.spec),'version':2,
                    'sources':{n:p.digest_file(self.folder/(n+'.blend'),self.active) for n in p.CLIPS},
                    'revisions':{n:{} for n in p.CLIPS}},
                diagnostics=lambda r:{'duration_seconds':1,'max_euler_rate_deg_s':1}):
            first=self.run_pipeline()
            self.assertEqual(calls,['mesh','rig','review'])
            self.assertEqual(first['status'],'appearance_ready')
            self.assertEqual(first['next'],'clip_idle')
            self.assertEqual(self.run_pipeline()['status'],'appearance_ready')
            self.assertEqual(calls,['mesh','rig','review'])
            result=self.run_pipeline(True,self.load())
            self.assertEqual(result['status'],'complete')
            self.assertEqual(calls,['mesh','rig','review',*p.CLIPS,'avatar'])
            self.run_pipeline(True)
            self.assertEqual(calls.count('avatar'),1)

    def test_cancellation_checkpoint_resumes(self):
        count=[]
        def build(*args):
            count.append('build'); return {'path':self.write('mesh.blend')}
        with patch.multiple(p,build_character=build,prepare_rig=lambda *a:(_ for _ in ()).throw(PermissionError('Canceled'))):
            with self.assertRaises(PermissionError): self.run_pipeline()
        self.assertEqual(set(self.load()['done']),{'blockout'})
        with patch.multiple(p,build_character=lambda *a:self.fail('Repeated mesh'),
                prepare_rig=lambda *a:(1,2),rig_copy=lambda *a:{'path':self.write('rig.blend')},
                capture=lambda *a:{'rows':[{'review':{'sheet':self.write('review/Comparison.png')}}]}):
            self.assertEqual(self.run_pipeline()['status'],'appearance_ready')
        self.assertEqual(count,['build'])

    def test_no_motion_without_review(self):
        with patch.object(p,'motion_copy',side_effect=AssertionError('Unexpected animation')):
            with self.assertRaises(PermissionError): self.run_pipeline(True)

    def test_scope_and_reference_spec_change(self):
        with self.assertRaises(PermissionError): p.load(self.folder,self.spec,'b'*64,self.active)
        self.spec['fields']['face']='modified'
        with self.assertRaises(PermissionError): self.load()

    def test_tamper_and_escaped_artifacts(self):
        state=self.load()
        path=self.write('mesh.blend')
        state['done']['blockout']=p.artifact(self.folder,path,self.active)
        p.save(self.folder,state)
        Path(path).write_bytes(b'tampered')
        with self.assertRaises(ValueError): self.load()
        state['done']['blockout']['path']='../front.png'
        p.save(self.folder,state)
        with self.assertRaises(ValueError): self.load()

    def test_checkpoint_prefix_rejected(self):
        state=self.load()
        state['done']['neutral']=p.artifact(self.folder,self.write('rig.blend'),self.active)
        p.save(self.folder,state)
        with self.assertRaises(ValueError): self.load()

    def test_approval_bound_to_exact_checkpoint(self):
        old=self.load()
        new=self.load()
        new['plan']['advanced']=True
        p.save(self.folder,new)
        with self.assertRaises(ValueError): self.run_pipeline(expected=old)

    def test_frozen_existing_project(self):
        src=self.root/'original.blend';src.write_bytes(b'original')
        plan=p.plan_for(self.spec,'rig',None,None,{},False)
        folder=p.create(self.root,self.exe,self.spec,self.scope,plan,src,self.active)
        src.write_bytes(b'user continued editing')
        state=p.load(folder,self.spec,self.scope,self.active)
        self.assertEqual((folder/state['input']['path']).read_bytes(),b'original')
        self.assertEqual(src.read_bytes(),b'user continued editing')

    def test_avatar_source_mismatch_and_face_change(self):
        state=self.load()
        state['plan']['advanced']=True
        for name in p.CLIPS:
            state['done']['clip_'+name]=p.artifact(self.folder,self.write(name+'.blend'),self.active)
        row=p.artifact(self.folder,self.write('avatar/Avatar.json'),self.active)
        row['face']=p.artifact(self.folder,self.write('avatar/'+p.FACE_BLEND),self.active)
        good={'spec_hash':state['spec_hash'],'version':4,
              'sources':{n:state['done']['clip_'+n]['sha256'] for n in p.CLIPS}}
        with patch.object(p,'package_info',return_value=good):
            self.assertEqual(p.verify_package(self.folder,state,row,self.active),good)
            (self.folder/row['face']['path']).write_bytes(b'changed')
            with self.assertRaises(ValueError): p.verify_package(self.folder,state,row,self.active)
        wrong=dict(good,sources=dict(good['sources'],idle='b'*64))
        with patch.object(p,'package_info',return_value=wrong):
            with self.assertRaises(ValueError): p.verify_package(self.folder,state,row,self.active)
