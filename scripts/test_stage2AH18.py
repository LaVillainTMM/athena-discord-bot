import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
import desktopFidelityBuild as d
import desktopReferenceBuild as r
import desktopMesh as mesh
import desktopProduction as production
from desktopCharacter import draft,inspect_references
from desktopFidelityFields import FIELDS,VISIBLE
from desktopIntent import Intent,select

YES=lambda:True
def evidence(*commands):
    return dict(status='proposed_only',source_hashes=['a'*64,'b'*64],
        observations={1:dict(source='E1',kind='observed'),2:dict(source='E2',kind='observed')},
        steps=[dict(kind='interpretations',proposal=s+'; matched visual evidence',refs=[1,2]) for s in commands])
class FidelityTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup)
        self.root=Path(t.name);self.ref=self.root/'1.png'
        Image.new('RGB',(24,48),'#443322').save(self.ref)
        self.spec=draft(inspect_references([(self.ref,'front')],YES)[0])
        self.shape=d.initial(self.spec)
        self.row=dict(id='R1',view='front',review=dict(reference_preview_sha256='a'*64,review_preview_sha256='b'*64))

    def test_new_and_old_plan_schemas(self):
        old=mesh.suggested_plan(self.spec); mid=r.initial(self.spec)
        self.assertFalse(set(FIELDS)&set(old));self.assertFalse(set(FIELDS)&set(mid))
        self.assertEqual(mesh.checked_plan(old),old);self.assertEqual(mesh.checked_plan(mid),mid)
        self.assertEqual(mesh.parse_plan(mesh.plan_text(self.shape)),self.shape)
        for plan in (dict(mid,skin_variation=.1),dict(self.shape,cloth_roughness=2),
                     dict(self.shape,hair_wave=True),dict(self.shape,iris_size=float('nan'))):
            with self.assertRaises(ValueError):mesh.checked_plan(plan)

    def test_view_and_proposal_limits(self):
        names=mesh.part_roles(self.shape)
        data=evidence('BUILD iris_size=1.08','BUILD skin_variation=0.12',
                      'BUILD chest_depth=1.05','BUILD height=1.8','BUILD hair_wave=0.5')
        self.assertEqual(r.proposals(data,self.row,names)['values'],{})
        self.assertEqual(r.proposals(data,self.row,names,fidelity=True)['values'],
                         {'iris_size':1.08,'skin_variation':.12,'chest_depth':1.05})
        back=dict(self.row,view='back')
        self.assertNotIn('iris_size',r.proposals(data,back,names,fidelity=True)['values'])
        data['source_hashes'].reverse()
        with self.assertRaises(ValueError):r.proposals(data,self.row,names,fidelity=True)

    def test_compact_prompt_fits_existing_endpoint_contract(self):
        for view in r.VISIBLE:
            text=r.fidelity_goal(view,{})
            self.assertLessEqual(len(text),1000)
            for field in VISIBLE[view]:self.assertIn(field,text)

    def test_disagreeing_artistic_estimates_held(self):
        plan=r.merge(dict(R1=dict(values={'iris_size':.85},groups=[],held=[]),
                          R2=dict(values={'iris_size':1.15},groups=[],held=[])),self.shape,self.spec)
        self.assertEqual(plan['shape']['iris_size'],self.shape['iris_size'])
        self.assertIn('iris_size',plan['held'])

    def test_old_detail_retained_and_colors_can_change(self):
        a=r.merge(dict(R1=dict(values={'skin_variation':.13,'trim':'#223344'},
                              groups=['fringe','jacket'],held=[])),self.shape,self.spec)
        a['errors']={}
        shape,details=d.next_plan(a,self.shape,None,self.spec)
        self.assertEqual(shape['skin_variation'],.13)
        self.assertEqual(set(details['groups']),{'fringe','jacket'})
        b=r.merge(dict(R1=dict(values={'iris_size':1.1,'trim':'#445566'},
                              groups=['belt'],held=[])),shape,self.spec)
        b['errors']={}
        new,final=d.next_plan(b,shape,details,self.spec)
        self.assertEqual(set(final['groups']),{'fringe','jacket','belt'})
        self.assertEqual(final['trim'],'#445566')
        self.assertEqual(new['skin_variation'],.13)
        self.assertEqual(new['iris_size'],1.1)
        b['errors']={'R1':'Timeout'}
        self.assertEqual(d.next_plan(b,shape,details,self.spec),(shape,details))

    def test_bald_conflict_holds_existing_fringe(self):
        a=r.merge(dict(R1=dict(values={},groups=['fringe'],held=[])),self.shape,self.spec)
        a['errors']={}
        shape,old=d.next_plan(a,self.shape,None,self.spec)
        b=r.merge(dict(R1=dict(values={'hair_style':'none'},groups=[],held=[])),shape,self.spec)
        b['errors']={}
        new,details=d.next_plan(b,shape,old,self.spec)
        self.assertEqual(new['hair_style'],'short');self.assertIn('fringe',details['groups'])

    def test_mismatched_batch_rejected(self):
        batch=dict(stamp=('x','hash'),old={},rows=[dict(id='R2')])
        with self.assertRaises(ValueError):d.combine([batch],self.spec,YES)
        with self.assertRaises(ValueError):d.combine([],self.spec,YES)

    def test_auth_and_cancel_precede_outputs(self):
        for scope,active in (('invalid',YES),('a'*64,lambda:False)):
            with self.assertRaises(PermissionError):
                d.run(self.root,None,self.spec,scope,[self.ref],{},True,lambda _:None,active,lambda:None)
        self.assertEqual(list(self.root.iterdir()),[self.ref])

    def test_desktop_dispatch_and_bounds(self):
        self.assertEqual(select(Intent('blender','Blender'),21)[0],'blender_fidelity')
        self.assertEqual(d.MAX_REBUILDS,2)
        src=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
        self.assertIn('refine character fidelity',src)
        self.assertIn('character_production_task(fidelity=True)',src)
        self.assertIn('fidelity_build.run(',src)
        self.assertIn('reference_build.run(',src)
        self.assertEqual(production.plan_for(self.spec,'new',self.shape,None,{},True)['shape'],self.shape)

if __name__=='__main__':unittest.main()
