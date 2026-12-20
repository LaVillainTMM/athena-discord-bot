import json,copy,unittest,os,tempfile
from pathlib import Path
from unittest.mock import patch
from PIL import Image
import desktopAppearance as a
from desktopCharacter import draft,inspect_references
from desktopCharacterRefine import checked_plan,affected
from desktopCharacterReview import render_review,checked_camera
import test_stage2AH6G1 as prior
from desktopEditing import fingerprint

class AppearanceTests(unittest.TestCase):
    def plan(self,**values):
        return dict(dict.fromkeys(a.ALL_FIELDS,1.0),**values)

    def test_detail_geometry(self):
        p=self.plan(eye_height=1.05,jaw_width=.95,mouth_height=1.04)
        self.assertEqual(checked_plan(p,[]),p)
        names=['Eye.L','Iris.R','Mouth','Head','Nose']
        self.assertEqual(affected(p,names),{'Eye.L','Iris.R','Mouth','Head'})

    def test_bounds_and_budget(self):
        for p in (self.plan(eye_width=1.11),self.plan(eye_width=True),
                  self.plan(),self.plan(eye_width=1.05,nose_width=1.05,
                  nose_depth=1.05,mouth_height=1.05,jaw_width=1.05,cheek_width=1.05)):
            with self.assertRaises(ValueError):
                a.exact_plan(p,[])
        self.assertEqual(a.exact_plan(self.plan(eye_width=1.05),[])['eye_width'],1.05)

    def test_legacy_plan(self):
        p=dict.fromkeys(a.FIELDS,1.0);p['eye_size']=.9
        self.assertEqual(checked_plan(p,[]),p)

    def test_merge_conflict(self):
        x=a.merge({'R1':{'eye_width':1.06,'mouth_height':.96},
                   'R2':{'eye_width':.95,'mouth_height':.94}})
        self.assertEqual(x['plan']['eye_width'],1)
        self.assertEqual(x['plan']['mouth_height'],.95)
        self.assertIn('eye_width',x['held'])

    def test_merge_large_disagreement(self):
        x=a.merge({'R1':{'jaw_width':1.01},'R2':{'jaw_width':1.10}})
        self.assertIn('jaw_width',x['held'])
        self.assertEqual(x['plan']['jaw_width'],1)

    def test_merge_cap(self):
        x=a.merge({'R1':{k:1.05 for k in a.DETAIL_FIELDS}})
        self.assertEqual(sum(v!=1 for v in x['plan'].values()),5)
        self.assertEqual(len(x['deferred']),4)

    def test_camera(self):
        b={'Head':[[-.1,-.1,1.4],[.1,.1,1.7]],
           'Torso':[[-.2,-.1,.3],[.2,.1,1.3]]}
        full=a.camera_for(b,'front'); face=a.camera_for(b,'face')
        self.assertGreater(full['scale'],face['scale'])
        self.assertEqual(face['center'][:2],[0,0])
        for cam in ({'center':[0,0,float('nan')],'scale':1},
                    {'center':[0,0,0],'scale':0}):
            with self.assertRaises(ValueError): checked_camera(cam)

    def test_visibility(self):
        self.assertIn('eye_height',a.allowed('face',[]))
        self.assertNotIn('eye_height',a.allowed('back',[]))
        self.assertIn('nose_depth',a.allowed('left',[]))
        self.assertNotIn('hair_length',a.allowed('front',['HairCap']))

    def test_evidence_binding(self):
        row=dict(view='face',review=dict(reference_preview_sha256='a'*64,review_preview_sha256='b'*64))
        plan=dict(status='proposed_only',source_hashes=['a'*64,'b'*64],
            observations={1:dict(source='E1',kind='observed'),2:dict(source='E2',kind='observed')},
            steps=[dict(proposal='FACTOR eye_height=1.05; visible difference',refs=[1,2])])
        self.assertEqual(a.factors(plan,row,[]),{'eye_height':1.05})
        plan['observations'][2]['kind']='reported'
        self.assertEqual(a.factors(plan,row,[]),{})
        plan['source_hashes'].reverse()
        with self.assertRaises(ValueError): a.factors(plan,row,[])

    def test_failed_view_suppresses_plan(self):
        rows=[dict(id='R1'),dict(id='R2')]
        b=dict(rows=rows,old={'rig':{'manifest':{'parts':[]}}})
        with patch.object(a,'check_batch'),patch.object(a,'payload',side_effect=[{},ValueError()]),patch.object(a,'factors',return_value={'jaw_width':1.05}):
            r=a.analyse(b,lambda p:{},lambda:True)
        self.assertEqual(r['plan']['jaw_width'],1)
        self.assertEqual(r['errors'],{'R2':'ValueError'})

    def test_view_mapping(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t); paths=[p/'front.png',p/'side.png']
            for i,x in enumerate(paths): Image.new('RGB',(32,32),(i*80,30,40)).save(x)
            rows,_=inspect_references(list(zip(paths,['front','side'])),lambda:True)
            spec=draft(rows)
            v=a.view_map(spec,list(reversed(paths)),{'R2':'right'},lambda:True)
            self.assertEqual([r['view'] for r in v],['front','right'])
            self.assertEqual(Path(v[0]['path']),paths[0])
            with self.assertRaises(ValueError): a.view_map(spec,paths,{},lambda:True)

    def test_matched_render_metadata(self):
        b=prior.ReviewTests(); b.setUp(); self.addCleanup(b.doCleanups)
        approved,m,ref,raw=b.prepared()
        cam={'center':[0.,0.,.9],'scale':2.}
        def runner(exe,source,script,mode,req,output,report,active):
            self.assertEqual(mode,'matched')
            data=json.loads(req.read_text())
            self.assertEqual(data['camera'],cam)
            b.png(output,'front')
            report.write_text(json.dumps(dict(scene=m,view='front',frame=1,dimensions=[384,512],camera=cam)))
        out=render_review(b.exe,b.source,approved,m,ref,raw,'front',1,lambda:True,runner,camera=cam)
        self.assertEqual(out['camera'],cam)

    def test_candidate_retained_if_render_fails(self):
        b={'stamp':('old',),'old':{'rig':{'manifest':{'parts':[]}}}}
        with patch.object(a,'check_batch'),patch.object(a,'check_originals'),patch.object(a,'refine_copy',return_value={'path':'candidate'}),patch.object(a,'capture',side_effect=ValueError()):
            r=a.apply(None,'old',None,[],[],b,self.plan(jaw_width=1.05),lambda:True)
        self.assertEqual(r['status'],'candidate_only')

    def test_owner_cancel(self):
        with self.assertRaises(PermissionError):
            a.capture(None,None,None,[],[],lambda:False)

    def test_reference_recheck_before_modify(self):
        batch={'old':{'rig':{'manifest':{'references':{'R1':'old'}}}}}
        with patch.object(a,'check_batch'),patch.object(a,'bind_references',return_value=([{'id':'R1','preview_hash':'new'}],{})),patch.object(a,'refine_copy') as refine:
            with self.assertRaises(ValueError):
                a.apply(None,None,{},[],[],batch,self.plan(jaw_width=1.05),lambda:True)
            refine.assert_not_called()

    def test_animation_revision_rebuild(self):
        original={'rig':{'manifest':{'parts':{}},'weights':{}}}
        start={'old':original,'stamp':('old',)}
        end={'old':original,'stamp':('new',)}
        from desktopCharacterAnimationEdit import original_revision
        names=tuple(a.CLIPS)
        revisions={n:original_revision(n) for n in names}
        revisions['idle']['frames']=[1,20,49,73,97]
        def prepare(exe,path,spec,paths,active):
            n=Path(path).stem
            if n.startswith('generated-'): n=n.removeprefix('generated-')
            return ((path,),{'revision':revisions[n],'clip':{'rig':original['rig']}})
        def motion(exe,source,stamp,baseline,name,active):
            return {'path':'generated-'+name+'.blend'}
        with patch.object(a,'check_batch'),patch.object(a,'check_originals'),patch.object(a,'prepare_revision',side_effect=prepare),patch.object(a,'motion_copy',side_effect=motion) as create,patch.object(a,'revise_copy',return_value={'path':'preserved-idle.blend'}) as revise,patch.object(a,'fingerprint',side_effect=lambda path,active:(path,)):
            r=a.rebuild_clips(None,None,[],start,end,{n:n+'.blend' for n in names},lambda:True)
        self.assertEqual(set(r),set(names))
        self.assertEqual(r['idle'],'preserved-idle.blend')
        self.assertEqual(create.call_count,6)
        self.assertEqual(revise.call_count,1)
        self.assertEqual(revise.call_args.args[4],revisions['idle'])

if __name__=='__main__': unittest.main()
