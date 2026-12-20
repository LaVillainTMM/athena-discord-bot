import copy,json,unittest
from pathlib import Path
from unittest.mock import patch
import desktopDetail as d
from desktopCharacterRig import expected_parts,targets
from desktopCharacterRefine import checked_plan as refine_plan,FIELDS
from desktopEditing import fingerprint,linear_color
import test_stage2AH6G2 as prior

YES=lambda:True

class DetailTests(unittest.TestCase):
    def setUp(self):
        f=prior.RefineTests()
        f.setUp(); self.addCleanup(f.doCleanups)
        self.f=f; self.old=f.old
        self.names=self.old['rig']['manifest']['parts']
        self.p=dict(groups=list(d.GROUPS),trim='#31495D',metal='#D5AE61',thickness=1)
        self.new=copy.deepcopy(self.old)
        self.details={}
        for n,(role,bone) in d.chosen(self.p).items():
            self.new['rig']['manifest']['parts'][n]=dict(vertices=100,faces=100,material='Athena_'+role,digest='d'*64)
            self.new['rig']['weights'][n]=dict(vertices=100,mixed=10 if n=='DetailJacket' else 0,
                                            groups=list(targets(n)),digest='e'*64)
            self.new['protected'][n]='f'*64
            self.new['bounds'][n]=[[0,0,.2],[.2,.2,.5]]
            color=self.p['trim' if role=='detail_trim' else 'metal']
            self.details[n]=dict(rgba=linear_color(color),closed=True,motion=.03)
        self.report=dict(record=self.new,details=self.details)

    def test_all_groups(self):
        self.assertEqual(len(d.chosen(self.p)),15)
        self.assertEqual(d.verify_added(self.old,self.new,self.p),sorted(d.PARTS))

    def test_plan_constraints(self):
        for change in (dict(groups=[]),dict(groups=['alien']),dict(groups=['belt','belt']),
                       dict(thickness=True),dict(thickness=1.21),dict(trim='red')):
            with self.assertRaises(ValueError): d.checked_plan(dict(self.p,**change),self.names)

    def test_no_duplicate_layer(self):
        with self.assertRaises(ValueError):
            d.checked_plan(self.p,self.new['rig']['manifest']['parts'])

    def test_fringe_needs_hair(self):
        with self.assertRaises(ValueError):
            d.checked_plan(dict(self.p,groups=['fringe']),['Head'])

    def test_complete_groups(self):
        names=set(self.names)|{'DetailEarring.L'}
        with self.assertRaises(ValueError): expected_parts(names)
        names.add('DetailEarring.R')
        self.assertEqual(expected_parts(names)['DetailEarring.R'],'detail_metal')

    def test_correct_targets(self):
        self.assertEqual(targets('DetailJacket'),('spine','chest'))
        self.assertEqual(targets('DetailCuff.L'),('forearm.L',))
        self.assertEqual(targets('DetailEarring.R'),('head',))
        self.assertEqual(targets('DetailBoot.R'),('shin.R',))

    def test_preserved_geometry(self):
        for field in ('protected','bounds'):
            new=copy.deepcopy(self.new); new[field]['Head']=new[field]['Torso']
            if field=='protected': new[field]['Head']='0'*64
            else: new[field]['Head'][0][0]=-.01
            with self.assertRaises(ValueError): d.verify_added(self.old,new,self.p)
        new=copy.deepcopy(self.new)
        new['rig']['weights']['Head']['digest']='0'*64
        with self.assertRaises(ValueError): d.verify_added(self.old,new,self.p)

    def test_invalid_report(self):
        self.assertEqual(d.checked_report(self.report,self.old,self.p),self.report)
        for key,val in [('closed',False),('motion',0),('rgba',[0,0,0,1])]:
            r=copy.deepcopy(self.report); r['details']['DetailBelt'][key]=val
            with self.assertRaises(ValueError): d.checked_report(r,self.old,self.p)

    def test_refinement_uses_original(self):
        with self.assertRaises(ValueError):
            refine_plan(dict(dict.fromkeys(FIELDS,1.0),eye_size=1.05),
                        self.new['rig']['manifest']['parts'])

    def runner(self,exe,source,script,mode,req,out,report,active):
        if mode.startswith('detail:'): out.write_bytes(b'detailed')
        report.write_text(json.dumps(self.report),encoding='utf-8')

    def test_copy_and_reopen(self):
        a=fingerprint(self.f.source,YES)
        result=d.detail_copy(self.f.exe,self.f.source,a,self.old,self.p,YES,self.runner)
        self.assertEqual(Path(result['path']).read_bytes(),b'detailed')
        self.assertEqual(fingerprint(self.f.source,YES),a)
        self.assertEqual(len(result['added']),15)

    def test_failed_reopen(self):
        a=fingerprint(self.f.source,YES)
        def broken(*args):
            self.runner(*args)
            if args[3].startswith('verify-detail'):
                r=copy.deepcopy(self.report); r['details']['DetailBoot.L']['motion']=0
                args[6].write_text(json.dumps(r),encoding='utf-8')
        with self.assertRaises(ValueError):
            d.detail_copy(self.f.exe,self.f.source,a,self.old,self.p,YES,broken)
        self.assertFalse(list(self.f.root.glob('Athena-detailed-*')))
        self.assertEqual(fingerprint(self.f.source,YES),a)

    def test_ai_evidence_and_visibility(self):
        row=dict(view='face',review=dict(reference_preview_sha256='a'*64,review_preview_sha256='b'*64))
        plan=dict(status='proposed_only',source_hashes=['a'*64,'b'*64],
            observations={1:dict(source='E1',kind='observed'),2:dict(source='E2',kind='observed')},
            steps=[dict(proposal='DETAIL earrings; visible loops',refs=[1,2]),
                   dict(proposal='DETAIL belt; hidden',refs=[1,2])])
        self.assertEqual(d.suggestions(plan,row,self.names),{'earrings':'visible loops'})
        plan['observations'][2]['kind']='reported'
        self.assertEqual(d.suggestions(plan,row,self.names),{})
        plan['source_hashes'].reverse()
        with self.assertRaises(ValueError): d.suggestions(plan,row,self.names)

    def test_optional_ai_failure_holds(self):
        rows=[dict(id='R1',view='front',review=dict(reference='ref',preview='render',
            reference_preview_sha256='a',review_preview_sha256='b'),scene={}),
              dict(id='R2',view='face',review={},scene={})]
        b=dict(rows=rows,old=self.old)
        with patch('desktopAppearance.check_batch'),patch('desktopPlanning.prepare_plan',return_value={'files':['a','b']}), \
             patch('desktopPlanning.digest',side_effect=lambda x:x),patch.object(d,'suggestions',return_value={'belt':'visible'}):
            r=d.analyse(b,lambda x:{},YES)
        self.assertIn('belt',r['support'])
        self.assertEqual(r['groups'],[])
        self.assertIn('R2',r['errors'])

if __name__=='__main__': unittest.main()
