import copy,json,unittest,tempfile
from pathlib import Path
from unittest.mock import patch
import desktopSceneTask as scene
import desktopNavigation as nav
from desktopIntent import Intent,select

D='a'*64
def mesh():
    return dict(type='MESH',geometry=D,location=[0,0,0],rotation=[0,0,0],scale=[1,1,1],material=None,vertices=8,faces=6)
def inv(**objects): return dict(scene=D,objects=objects)
def row(): return dict(name='General',id='GeneralTab',type='ControlType.TabItem',state='unselected',bounds=[10,25,50,20])
def snap(): return dict(status='inspected',exe='test.exe',window='2',process='3',start='4',limited=False,controls=[row()])
class SceneTests(unittest.TestCase):
    def test_plan_order(self):
        p=scene.parse('ADD "My Cube" CUBE\nCOLOR "My Cube" #ffcc00 .5\nDUPLICATE Other "My Cube"\nMOVE Other 2 0 0')
        self.assertEqual(scene.validate_targets(p,inv()),p)
        self.assertEqual(p[1]['color'],'#FFCC00')
    def test_plan_rejects_unsupported(self):
        for txt in ('DELETE Cube','RUN python','ADD Cube TEXT','MOVE Cube 100 0 0','MOVE Cube nan 0 0','COLOR Cube #xx0000 .5','ADD "../Cube" CUBE','[{"op":"ADD","name":"Cube","primitive":"CUBE","code":"bad"}]'):
            with self.subTest(txt=txt),self.assertRaises(ValueError): scene.parse(txt)
    def test_name_collision_and_target(self):
        for txt in ('ADD cube CUBE','MOVE Missing 1 1 1','DUPLICATE Cube2 Missing'):
            with self.assertRaises(ValueError): scene.validate_targets(scene.parse(txt),inv(Cube=mesh()))
    def test_change_verified_and_non_target_rejected(self):
        before=inv(Cube=mesh(),Other=mesh());after=copy.deepcopy(before)
        after['objects']['Cube']['location']=[1,2,3];step=scene.parse('MOVE Cube 1 2 3')[0]
        self.assertEqual(scene.verify_delta(before,after,step),after)
        after['objects']['Other']['scale']=[2,2,2]
        with self.assertRaises(ValueError): scene.verify_delta(before,after,step)
    def test_primitive_counts(self):
        after=inv(Cube=mesh());step=scene.parse('ADD Cube CUBE')[0]
        self.assertEqual(scene.verify_delta(inv(),after,step),after)
        after['objects']['Cube']['vertices']=10
        with self.assertRaises(ValueError): scene.verify_delta(inv(),after,step)
    def test_wrong_color(self):
        before=inv(Cube=mesh());after=copy.deepcopy(before)
        step=scene.parse('COLOR Cube #FFFFFF .5')[0]
        with self.assertRaises(ValueError): scene.verify_delta(before,after,step)
        after['objects']['Cube']['material']=[1,1,1,1,.5]
        self.assertEqual(scene.verify_delta(before,after,step),after)
    def test_checkpoint_resume_and_owner_binding(self):
        active=lambda:True
        def auth(): pass
        def build(exe,adapter,req,out,report,active):
            result=inv()
            out.write_text(json.dumps(result));report.write_text(json.dumps(result))
        def runner(exe,source,adapter,mode,req,out,report,active):
            result=json.loads(source.read_text())
            if mode=='edit':
                s=json.loads(req.read_text())
                if s['op']=='ADD': result['objects'][s['name']]=mesh()
                else: result['objects'][s['name']]['location']=s['value']
                out.write_text(json.dumps(result))
            report.write_text(json.dumps(result))
        def interrupt(exe,source,adapter,mode,req,out,report,active):
            if mode=='edit' and out.name=='Step-02.blend': raise RuntimeError('interrupted')
            return runner(exe,source,adapter,mode,req,out,report,active)
        with tempfile.TemporaryDirectory() as t,patch.object(scene,'blender_path',lambda e:Path(e)):
            root=scene.create(t,'blender',None,None,scene.parse('ADD Cube CUBE\nMOVE Cube 1 2 3'),
                D,False,active,auth,runner,builder=build)
            initial=scene.load(root,D,active)
            with self.assertRaises(PermissionError): scene.load(root,'b'*64,active)
            with self.assertRaisesRegex(RuntimeError,'interrupted'):
                scene.run(root,'blender',D,initial,active,auth,runner=interrupt)
            saved=scene.load(root,D,active)
            self.assertEqual(len(saved['done']),1)
            self.assertFalse((root/'Step-02.blend').exists())
            with self.assertRaises(ValueError):
                scene.run(root,'blender',D,initial,active,auth,runner=runner)
            self.assertEqual(scene.run(root,'blender',D,saved,active,auth,runner=runner)['completed'],2)
            (root/'Step-01.blend').write_text('changed')
            with self.assertRaises(ValueError): scene.load(root,D,active)
    def test_existing_menu_indexes(self):
        self.assertEqual(select(Intent('blender','Blender'),22)[0],'blender_scene_task')
        self.assertEqual(select(Intent('window',None),2)[0],'window_navigate')
class NavigationTests(unittest.TestCase):
    def test_inspect_and_navigate(self):
        s=nav.inspect('test.exe',lambda:True,lambda a,c:snap())
        def bridge(args,active):
            self.assertIn('GeneralTab',args);self.assertIn('unselected',args);self.assertIn('-ExpectedStart',args)
            return dict(status='verified',id='GeneralTab',state='selected')
        self.assertEqual(nav.navigate(s,nav.options(s)[0],lambda:True,bridge),'Verified General | selected')
    def test_ambiguous_truncated_or_already_selected(self):
        for s in (dict(snap(),limited=True),dict(snap(),controls=[row(),row()]),dict(snap(),controls=[dict(row(),state='selected')])):
            self.assertEqual(nav.options(s),[])
            with self.assertRaises(PermissionError): nav.navigate(s,s['controls'][0],lambda:True,lambda *a:self.fail('must not call'))
    def test_stale_or_uncertain(self):
        s=snap()
        self.assertIn('no navigation confirmed',nav.navigate(s,row(),lambda:True,lambda *a:dict(status='unavailable_or_target_changed')))
        self.assertIn('not verified',nav.navigate(s,row(),lambda:True,lambda *a:dict(status='uncertain',id='GeneralTab')))
        with self.assertRaises(ValueError): nav.navigate(s,row(),lambda:True,lambda *a:dict(status='verified',id='wrong',state='selected'))
    def test_block_and_cancel(self):
        with self.assertRaises(ValueError): nav.inspect('powershell.exe',lambda:True,lambda *a:self.fail('must not call'))
        with self.assertRaises(PermissionError): nav.inspect('test.exe',lambda:False,lambda *a:self.fail('must not call'))
    def test_bad_snapshot(self):
        with self.assertRaises(ValueError): nav.snapshot(dict(snap(),controls=[dict(row(),bounds=[-1,0,1,1])]),'test.exe')
if __name__=='__main__': unittest.main()
