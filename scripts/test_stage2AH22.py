"""Stage 2AH22 plan, geometry and integration contracts (fast tests)."""
import math,tempfile,unittest
from pathlib import Path
from PIL import Image
import desktopStudioFields as studio
import desktopMesh as mesh
import desktopReferenceBuild as reference
import desktopFidelityBuild as fidelity
from desktopCharacter import draft,inspect_references
from desktopIntent import Intent,select
from desktopProduction import plan_for
YES=lambda:True

def evidence(*items):
    return dict(status='proposed_only',source_hashes=['a'*64,'b'*64],
        observations={1:dict(source='E1',kind='observed'),2:dict(source='E2',kind='observed')},
        steps=[dict(kind='interpretations',proposal=item+'; matched visible evidence',refs=[1,2]) for item in items])

class StudioTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup)
        self.root=Path(t.name);self.ref=self.root/'1.png'
        Image.new('RGB',(24,48),'#334455').save(self.ref)
        self.spec=draft(inspect_references([(self.ref,'front')],YES)[0])
        self.p=fidelity.initial(self.spec,studio=True)
        self.row=dict(id='R1',view='front',review=dict(reference_preview_sha256='a'*64,review_preview_sha256='b'*64))

    def test_legacy_plan_unchanged_and_studio_round_trip(self):
        old=fidelity.initial(self.spec)
        self.assertFalse(set(studio.FIELDS)&set(old))
        self.assertEqual(mesh.checked_plan(old),old)
        self.assertEqual(mesh.parse_plan(mesh.plan_text(self.p)),self.p)
        self.assertEqual(plan_for(self.spec,'new',self.p,None,{},True)['shape'],self.p)

    def test_incomplete_and_invalid_studio_controls_rejected(self):
        partial=dict(self.p);del partial['hair_flow']
        for p in (partial,dict(self.p,hair_flow=1),dict(self.p,limb_taper=True),
                  dict(self.p,lip_cupid=float('nan')),dict(self.p,cheek_relief=-1),
                  dict(self.p,heads=4.5,legs=.55)):
            with self.assertRaises(ValueError):mesh.checked_plan(p)

    def test_profile_anchor_identity_and_bounded_interpolation(self):
        r=[(0.,.1,.2,-.02),(.3,.5,.1,0.),(.65,.2,.3,.03),(1.,.1,.1,0.)]
        out=studio.profile(r,5)
        self.assertEqual(len(out),16)
        self.assertEqual(out[::5],r)
        for i in range(3):
            for q in out[i*5:(i+1)*5+1]:
                for k in range(4):
                    self.assertLessEqual(min(r[i][k],r[i+1][k]),q[k])
                    self.assertLessEqual(q[k],max(r[i][k],r[i+1][k]))
        self.assertTrue(all(a[0]<b[0] for a,b in zip(out,out[1:])))

    def test_profile_rejects_nonascending_and_invalid_radius(self):
        for r in ([(.2,.1,.1,0),(.1,.1,.1,0)],[(0,-1,.1,0),(1,.1,.1,0)],[(0,.1,.1,0),(math.nan,.1,.1,0)]):
            with self.assertRaises(ValueError): studio.profile(r)

    def test_head_relief_symmetry_and_back_protection(self):
        f=studio.defaults()
        a=studio.head_relief(.02,-.04,.91,.9,.14,f)
        self.assertEqual(a,studio.head_relief(-.02,-.04,.91,.9,.14,f))
        self.assertEqual(studio.head_relief(.02,.04,.91,.9,.14,f),0)
        self.assertTrue(math.isfinite(a))
        self.assertNotEqual(studio.head_relief(0,-.04,.85,.9,.14,dict(f,chin_projection=-.025)),
                            studio.head_relief(0,-.04,.85,.9,.14,dict(f,chin_projection=.035)))

    def test_limb_contours_preserve_rig_axis(self):
        f=studio.defaults()
        a=studio.limb_surface('Forearm.L',.03,.02,-.1,.2,f)
        b=studio.limb_surface('Forearm.L',.03,.02,.1,.2,f)
        self.assertGreater(a[0],b[0])
        self.assertEqual((a[2],b[2]),(-.1,.1))
        self.assertEqual(studio.limb_surface('Eye.L',1,2,3,.2,f),(1,2,3))

    def test_hair_direction_influences_bounded_displacement(self):
        a=studio.hair_displacement(.03,.02,.08,1.7,.1,dict(studio.defaults(),hair_flow=-.12))
        b=studio.hair_displacement(.03,.02,.08,1.7,.1,dict(studio.defaults(),hair_flow=.12))
        self.assertLess(a[0],b[0]);self.assertEqual(a[2],b[2])
        self.assertLess(abs(a[0]-b[0]),.025)

    def test_studio_view_filters_and_signed_values(self):
        data=evidence('BUILD hair_flow=-0.11','BUILD cheek_relief=0.03','BUILD limb_taper=1.10','BUILD chin_projection=-0.02')
        names=mesh.part_roles(self.p)
        self.assertEqual(reference.proposals(data,self.row,names,fidelity=True)['values'],{})
        got=reference.proposals(data,self.row,names,fidelity=True,studio=True)['values']
        self.assertEqual(got,dict(hair_flow=-.11,cheek_relief=.03,limb_taper=1.1,chin_projection=-.02))
        self.assertNotIn('cheek_relief',reference.proposals(data,dict(self.row,view='back'),names,fidelity=True,studio=True)['values'])

    def test_studio_prompt_bounded_and_complete(self):
        for view in reference.VISIBLE:
            goal=reference.fidelity_goal(view,{},studio=True)
            self.assertLessEqual(len(goal),1000)
            for field in studio.VISIBLE[view]: self.assertIn(field,goal)
        self.assertNotIn('limb_taper',reference.fidelity_goal('front',{}))

    def test_conflicting_and_missing_fields_held(self):
        def row(v):return dict(values={'chin_projection':v},groups=[],held=[])
        d=reference.merge(dict(R1=row(-.025),R2=row(.035)),self.p,self.spec)
        self.assertIn('chin_projection',d['held'])
        self.assertEqual(d['shape']['chin_projection'],self.p['chin_projection'])
        d['errors']={};shape,details=fidelity.next_plan(d,self.p,None,self.spec)
        self.assertEqual(shape,self.p);self.assertIsNone(details)
        d['shape']=fidelity.initial(self.spec)
        with self.assertRaises(ValueError):fidelity.next_plan(d,self.p,None,self.spec)

    def test_hair_controls_held_on_bald_candidate(self):
        d=reference.merge({'R1':dict(values={'hair_style':'none','hair_flow':-.11,'hair_ridge':.01},
                                            groups=[],held=[])},self.p,self.spec)
        self.assertEqual(d['shape']['hair_style'],'none')
        self.assertEqual(d['shape']['hair_flow'],self.p['hair_flow'])
        self.assertIn('hair_ridge',d['held'])

    def test_invalid_scope_and_plan_stop_before_output(self):
        with self.assertRaises(PermissionError):
            fidelity.run(self.root,None,self.spec,'bad',[self.ref],{},True,None,YES,lambda:None,studio=True)
        with self.assertRaises(ValueError):
            fidelity.run(self.root,None,self.spec,'a'*64,[self.ref],{},True,None,YES,lambda:None,studio=True,
                         initial_shape=fidelity.initial(self.spec))
        self.assertEqual(list(self.root.iterdir()),[self.ref])

    def test_owner_routing_and_previous_menu(self):
        self.assertEqual(select(Intent('blender','Blender'),21)[0],'blender_fidelity')
        self.assertEqual(select(Intent('blender','Blender'),22)[0],'blender_scene_task')
        self.assertEqual(select(Intent('blender','Blender'),23)[0],'blender_studio')
        src=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
        self.assertIn('character_production_task(studio=True)',src)
        self.assertIn('fetch if cloud else None',src)
        self.assertIn('mesh_plan_text(fidelity_build.initial(spec,studio=True,atelier=atelier)),True,mesh_parse',src)
        self.assertIn('review_or_run(folder,state)',src)

if __name__=='__main__': unittest.main()
