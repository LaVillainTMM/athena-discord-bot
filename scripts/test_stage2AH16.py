"""Reference construction is opt-in, bounded, and separate from avatar activation."""
import ast
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
import desktopReferenceBuild as d
import desktopMesh as mesh
import desktopProduction as production
from desktopCharacter import draft,inspect_references
from desktopIntent import Intent,select

YES=lambda:True

def idea(values=None,groups=(),held=()):
    return dict(values=values or {},groups=list(groups),held=list(held))

def evidence(*commands,kind='interpretations'):
    return dict(status='proposed_only',source_hashes=['a'*64,'b'*64],
        observations={1:dict(source='E1',kind='observed'),2:dict(source='E2',kind='observed')},
        steps=[dict(kind=kind,proposal=s+'; visual comparison',refs=[1,2]) for s in commands])

class Construction(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.ref=self.root/'ref.png'
        Image.new('RGB',(24,48),'#333333').save(self.ref)
        self.spec=draft(inspect_references([(self.ref,'front')],YES)[0])
        self.default=d.initial(self.spec)
        self.row=dict(id='R1',view='front',review=dict(reference_preview_sha256='a'*64,review_preview_sha256='b'*64))
        self.names=mesh.part_roles(self.default)
    def test_legacy_plan_and_extended_round_trip(self):
        old=mesh.suggested_plan(self.spec)
        self.assertNotIn('jaw_width',old)
        self.assertEqual(mesh.checked_plan(old),old)
        self.assertEqual(mesh.parse_plan(mesh.plan_text(self.default)),self.default)
        self.assertEqual(len(mesh.FEATURES),14)
        self.assertEqual(self.default['eye_width'],1)
    def test_reject_partial_and_invalid_fields(self):
        for bad in (dict(mesh.suggested_plan(self.spec),eye_width=1.1),
                    dict(self.default,eye_width=True),dict(self.default,eye_width=float('nan')),
                    dict(self.default,eye_width=2),dict(self.default,script='import os')):
            with self.assertRaises(ValueError): mesh.checked_plan(bad)
    def test_views_and_bounded_proposal(self):
        p=evidence('BUILD eye_width=1.10','BUILD hair=#aabbcc','BUILD height=1.8','BUILD arm_width=2',
                   'BUILD nose_depth=1.10','DETAIL fringe','DETAIL malware')
        r=d.proposals(p,self.row,self.names)
        self.assertEqual(r['values'],{'eye_width':1.1,'hair':'#AABBCC'})
        self.assertEqual(r['groups'],['fringe'])
    def test_wrong_hash_rejected(self):
        p=evidence('BUILD eye_width=1.10');p['source_hashes'].reverse()
        with self.assertRaises(ValueError): d.proposals(p,self.row,self.names)
    def test_unobserved_and_contradictory_fields(self):
        p=evidence('BUILD eye_width=1.10');p['observations'][2]['kind']='reported'
        self.assertEqual(d.proposals(p,self.row,self.names)['values'],{})
        p=evidence('BUILD eye_width=1.10',kind='contradictions')
        self.assertEqual(d.proposals(p,self.row,self.names)['values'],{})
        p=evidence('BUILD eye_width=1.10','BUILD eye_width=0.95')
        self.assertEqual(d.proposals(p,self.row,self.names)['held'],['eye_width'])
    def test_duplicate_resolution_and_view_conflicts(self):
        r=d.merge({'R1':idea({'eye_width':1.1,'hair':'#FFFFFF'}),
                   'R2':idea({'eye_width':.90,'hair':'#000000'})},self.default,self.spec)
        self.assertEqual(r['changes'],{})
        self.assertEqual(set(r['held']),{'eye_width','hair'})
    def test_concordant_proportions_and_detail(self):
        r=d.merge({'R1':idea({'eye_width':1.07,'hair_style':'long','trim':'#AABBCC'},['fringe','belt']),
                   'R2':idea({'eye_width':1.09,'hair_style':'long'},['belt'])},self.default,self.spec)
        self.assertEqual(r['shape']['eye_width'],1.08)
        self.assertEqual(r['shape']['hair_style'],'long')
        self.assertEqual(r['detail']['groups'],['belt','fringe'])
        self.assertEqual(r['detail']['trim'],'#AABBCC')
        self.assertEqual(production.plan_for(self.spec,'new',r['shape'],r['detail'],{},False)['shape'],r['shape'])
    def test_unavailable_hair_details_held(self):
        r=d.merge({'R1':idea({'hair_style':'none','hair_length':1.05},['fringe'])},self.default,self.spec)
        self.assertIsNone(r['detail'])
        self.assertIn('fringe',r['held'])
        self.assertEqual(r['shape']['hair_length'],1)
    def test_invalid_scope_or_cancellation_no_outputs(self):
        for scope,active in (('bad',YES),('a'*64,lambda:False)):
            with self.assertRaises(PermissionError):
                d.run(self.root,None,self.spec,scope,[self.ref],{},False,lambda _:None,active,lambda:None)
        self.assertEqual(list(self.root.iterdir()),[self.ref])
    def test_incomplete_scan_blocks_candidate(self):
        row=dict(self.row,scene={},review=dict(self.row['review'],reference='ref',preview='render'))
        batch=dict(rows=[row],old=dict(rig=dict(manifest=dict(parts=self.names))))
        with patch.object(d.appearance,'check_batch'),patch.object(d,'prepare_plan',side_effect=RuntimeError()):
            r=d.scan(batch,self.default,self.spec,lambda _:None,YES)
        self.assertIn('R1',r['errors'])
        self.assertEqual(r['changes'],{})
        self.assertIsNone(r['detail'])
    def test_incomplete_baseline_preserved_without_creation(self):
        rig=self.root/'rig.blend'
        rig.write_bytes(b'rig')
        before=dict(stamp=[str(rig),'a'*64],rows=[dict(review=dict(sheet='comparison.png'))])
        design=dict(errors={'R1':'TimeoutError'},changes={},detail=None)
        with patch.object(d.mesh,'bind_references',return_value=([],{})),patch.object(d.appearance,'view_map',return_value=[{'id':'R1'}]), \
             patch.object(d.mesh,'build_character',return_value={'path':'block.blend'}),patch.object(d,'prepare_rig',return_value=(None,None)), \
             patch.object(d,'rig_copy',return_value={'path':str(rig)}),patch.object(d.appearance,'capture',return_value=before), \
             patch.object(d,'scan',return_value=design),patch.object(d.appearance,'check_originals'), \
             patch.object(d.production,'create',side_effect=AssertionError('Must not construct a new candidate')):
            r=d.run(self.root,None,self.spec,'a'*64,[self.ref],{},False,lambda _:None,YES,lambda:None)
        self.assertEqual(r['status'],'baseline_only')
        self.assertTrue(Path(r['design_receipt']).is_file())
        self.assertEqual(rig.read_bytes(),b'rig')
    def test_menu_routes_with_no_mode_gate(self):
        self.assertEqual(select(Intent('blender','Blender'),19)[0],'blender_reference_build')
        src=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
        functions={n.name:n for n in ast.parse(src).body if isinstance(n,ast.FunctionDef)}
        task=ast.get_source_segment(src,functions['character_production_task'])
        send=ast.get_source_segment(src,functions['send'])
        self.assertIn('reference_build.run(',task)
        self.assertIn('character_production_task(reference_driven=True)',send)
        self.assertNotIn('full.get()',task)
        self.assertIn('review_or_run(folder,state)',task)
if __name__=='__main__':unittest.main()
