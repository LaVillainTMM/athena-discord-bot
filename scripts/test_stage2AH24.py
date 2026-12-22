import copy
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import desktopAppTask as app
import desktopAppRecipe as r
import desktopAppPreview as preview
from desktopIntent import Intent,select
from scripts.test_stage2AH21 import row,seal,unseal

YES=lambda:True
AUTH=lambda:None


class RecipeTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        self.folder=Path(temp.name);self.exe=self.folder/'LocalEditor.exe';self.exe.write_bytes(b'fixture')
        self.tab=row('ViewTab','View','ControlType.TabItem','unselected','1,2')
        self.grid=row('Grid','Show grid','ControlType.CheckBox','off','1,3')
        self.initial=self.snap([self.tab])
        self.program=dict(goal='Arrange editor workspace',
            steps=[r.item_for(self.tab,'selected'),
                   dict(id=None,name='Show grid',type='ControlType.CheckBox',desired='on')],
            verify=[dict(id='Grid',name='Show grid',type='ControlType.CheckBox',desired='on')])
        self.store=r.RecipeStore(self.folder,'a'*64,seal,unseal)
        self.j=r.new_journal(self.initial,self.program);self.store.save(self.j,None,YES)

    def snap(self,rows,**kwargs):
        return dict(dict(status='inspected',path=str(self.exe.resolve()),window='100',
                         process='101',start='102',limited=False,controls=rows),**kwargs)

    def sequential(self,snapshots):
        frames=iter(snapshots)
        return lambda path,active:next(frames)

    def test_dynamic_newly_revealed_control_and_final_check(self):
        scanned=[];actions=[]
        states=[self.initial,self.snap([dict(self.tab,state='selected'),self.grid]),
                self.snap([dict(self.grid,state='on')])]
        def inspect(path,active):
            self.assertEqual(path,str(self.exe.resolve()))
            self.assertTrue(active());scanned.append(path)
            return states.pop(0)
        def act(s,step,active):
            actions.append(step)
            app.plan([step],s)
            return 'verified',step['desired']
        result=r.run(self.store,self.j,YES,AUTH,inspect=inspect,act=act)
        self.assertEqual([x['id'] for x in actions],['ViewTab','Grid'])
        self.assertEqual(len(scanned),3);self.assertEqual(result['status'],'complete')
        self.assertEqual(result['checks'][0]['state'],'on')
        self.assertEqual(self.store.load(),result)
        self.assertIn('broader project success not established',r.report(result))
        self.assertIsNone(r.RecipeStore(self.folder,'b'*64,seal,unseal).load())

    def test_already_satisfied_is_not_reapplied(self):
        frames=[self.snap([dict(self.tab,state='selected')]),self.snap([dict(self.grid,state='on')]),
                self.snap([dict(self.grid,state='on')])]
        result=r.run(self.store,self.j,YES,AUTH,inspect=self.sequential(frames),
                     act=lambda *_:self.fail('No action needed'))
        self.assertEqual(result['status'],'complete')
        self.assertEqual([x['outcome'] for x in result['done']],['already_observed']*2)

    def test_missing_later_control_blocks_then_resume_verified_prefix(self):
        seen=[]
        def act(s,step,active): seen.append(step['id']);return 'verified',step['desired']
        result=r.run(self.store,self.j,YES,AUTH,inspect=self.sequential([self.initial,self.snap([])]),act=act)
        self.assertEqual((result['status'],result['reason']),('blocked','selector_missing'))
        self.assertEqual(seen,['ViewTab'])
        with self.assertRaises(ValueError): r.run(self.store,result,YES,AUTH,inspect=lambda *_:self.fail(),act=act)
        ready=r.reopen(self.store,result,YES,AUTH)
        finished=r.run(self.store,ready,YES,AUTH,inspect=self.sequential([self.snap([self.grid]),
                       self.snap([dict(self.grid,state='on')])]),act=act)
        self.assertEqual(finished['status'],'complete');self.assertEqual(seen,['ViewTab','Grid'])

    def test_ambiguous_future_selector_never_acts(self):
        other=dict(self.grid,id='Grid2',rid='1,4');seen=[]
        def act(s,step,active): seen.append(step['id']);return 'verified',step['desired']
        result=r.run(self.store,self.j,YES,AUTH,
            inspect=self.sequential([self.initial,self.snap([self.grid,other])]),act=act)
        self.assertEqual(result['reason'],'selector_ambiguous')
        self.assertEqual(seen,['ViewTab'])

    def test_target_identity_and_incomplete_inventory_stop(self):
        for changed,reason in [(dict(self.initial,process='201'),'target_changed'),
                               (dict(self.initial,limited=True),'inventory_incomplete')]:
            old=self.store.load()
            self.store.save(self.j,old,YES)
            result=r.run(self.store,self.j,YES,AUTH,inspect=lambda *_:changed,act=lambda *_:self.fail('No input'))
            self.assertEqual(result['reason'],reason)

    def test_final_mismatch_retries_only_final_readback(self):
        seen=[]
        def act(s,step,active): seen.append(step['id']);return 'verified',step['desired']
        frames=[self.initial,self.snap([self.grid]),self.snap([self.grid])]
        result=r.run(self.store,self.j,YES,AUTH,inspect=self.sequential(frames),act=act)
        self.assertEqual((result['status'],result['reason']),('final_blocked','final_state_mismatch'))
        self.assertEqual(len(result['done']),2)
        ready=r.reopen(self.store,result,YES,AUTH)
        done=r.run(self.store,ready,YES,AUTH,inspect=lambda *_:self.snap([dict(self.grid,state='on')]),
                   act=lambda *_:self.fail('Final check is read-only'))
        self.assertEqual(done['status'],'complete')
        self.assertEqual(seen,['ViewTab','Grid'])

    def test_bridge_blocked_allows_explicit_resume_but_not_uncertain(self):
        result=r.run(self.store,self.j,YES,AUTH,inspect=lambda *_:self.initial,
                     act=lambda *_:('blocked',None))
        self.assertEqual(result['reason'],'adapter_blocked');self.assertIsNone(result['pending'])
        ready=r.reopen(self.store,result,YES,AUTH)
        result=r.run(self.store,ready,YES,AUTH,inspect=lambda *_:self.initial,act=lambda *_:('uncertain',None))
        self.assertEqual(result['status'],'uncertain');self.assertEqual(result['pending']['control'],self.tab)
        with self.assertRaises(ValueError): r.reopen(self.store,result,YES,AUTH)

    def test_interruption_and_read_only_reconciliation(self):
        def interrupted(*_): raise RuntimeError('worker lost')
        with self.assertRaises(RuntimeError):
            r.run(self.store,self.j,YES,AUTH,inspect=lambda *_:self.initial,act=interrupted)
        journal=self.store.load();self.assertEqual(journal['status'],'inflight')
        with self.assertRaises(ValueError):
            r.run(self.store,journal,YES,AUTH,inspect=lambda *_:self.fail(),act=lambda *_:self.fail())
        result,msg=r.reconcile(self.store,journal,YES,AUTH,inspect=lambda *_:self.initial)
        self.assertEqual(result,journal);self.assertIn('not observed',msg)
        changed=self.snap([dict(self.tab,state='selected',rid='9,8')])
        result,msg=r.reconcile(self.store,journal,YES,AUTH,inspect=lambda *_:changed)
        self.assertEqual(result,journal);self.assertIn('identity changed',msg)
        result,msg=r.reconcile(self.store,journal,YES,AUTH,
                              inspect=lambda *_:self.snap([dict(self.tab,state='selected')]))
        self.assertEqual(result['status'],'ready');self.assertEqual(result['done'][0]['outcome'],'reconciled')
        self.assertIn('cause not established',msg)

    def test_invalid_action_receipt_keeps_pending(self):
        with self.assertRaises(ValueError):
            r.run(self.store,self.j,YES,AUTH,inspect=lambda *_:self.initial,act=lambda *_:('verified','unselected'))
        self.assertEqual(self.store.load()['status'],'inflight')

    def test_revocation_stops_before_action(self):
        active=[True]
        def inspect(*_):
            active[0]=False
            return self.initial
        with self.assertRaises(PermissionError):
            r.run(self.store,self.j,lambda:active[0],AUTH,inspect=inspect,act=lambda *_:self.fail())
        self.assertEqual(self.store.load(),self.j)

    def test_selectors_and_recipe_limits(self):
        invalid=[dict(id=None,name='Reset account',type='ControlType.TabItem',desired='selected'),
                 dict(id=None,name='Show grid',type='ControlType.Button',desired='selected'),
                 dict(id='bad?ID',name='Show grid',type='ControlType.CheckBox',desired='on'),
                 dict(id=None,name='Show grid',type='ControlType.CheckBox',desired='toggle'),
                 dict(id=None,name='Enable protection',type='ControlType.CheckBox',desired='on')]
        for item in invalid:
            p=dict(self.program,steps=[item])
            with self.assertRaises(ValueError): r.recipe(p)
        with self.assertRaises(ValueError): r.recipe(dict(self.program,steps=self.program['steps']*5))
        with self.assertRaises(ValueError): r.recipe(dict(self.program,verify=[]))
        with self.assertRaises(ValueError): r.new_journal(self.initial,dict(self.program,steps=[self.program['steps'][1]]))
        self.assertIn('unique exact name/type',r.describe(self.program))

    def test_invalid_checkpoint_and_scope_conflict(self):
        with self.assertRaises(ValueError): self.store.save(self.j,None,YES)
        with self.assertRaises(ValueError): r.validate_journal(dict(self.j,status='complete'))
        with self.assertRaises(ValueError): r.validate_journal(dict(self.j,status='inflight'))
        with self.assertRaises(PermissionError): self.store.forget(self.j,lambda:False)
        self.assertEqual(self.store.load(),self.j)
        self.store.forget(self.j,YES);self.assertIsNone(self.store.load())

    def test_routes_and_preservation(self):
        self.assertEqual(r.command('plan application project'),'plan')
        self.assertEqual(r.command('reconcile application project'),'reconcile')
        self.assertEqual(r.command('review application result'),'preview')
        self.assertEqual(r.command('application project handoff'),'handoff')
        self.assertEqual(select(Intent('window',None),5)[0],'window_app_recipe')
        self.assertEqual(select(Intent('window',None),3)[0],'window_app_task')
        self.assertEqual(app.command('plan application task'),'plan')


class PreviewTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup)
        path=Path(temp.name)/'Editor.exe';path.write_bytes(b'fixture')
        self.actual=(str(path.resolve()),123,456,789)
        self.target=dict(path=self.actual[0],window='123',process='456',start=str(789+preview.TICK_OFFSET))

    def test_exact_process_identity(self):
        self.assertTrue(preview.matches_target(self.actual,self.target))
        for i in (1,2,3):
            row=list(self.actual);row[i]+=1
            self.assertFalse(preview.matches_target(row,self.target))

    def grab(self,target,extract):
        from PIL import Image
        with Image.new('RGB',(1400,800),'blue') as im: return extract(im)

    def test_preview_validates_png_and_size(self):
        from PIL import Image
        raw=preview.capture(self.target,YES,foreground=lambda:self.actual,grab=self.grab)
        with Image.open(io.BytesIO(raw)) as im:
            self.assertLessEqual(im.width,960);self.assertLessEqual(im.height,540)
            self.assertEqual(im.mode,'RGB')
        with self.assertRaises(ValueError): preview.checked_png(b'')
        stream=io.BytesIO()
        with Image.new('RGB',(961,5)) as im: im.save(stream,format='PNG')
        with self.assertRaises(ValueError): preview.checked_png(stream.getvalue())

    def test_wrong_window_or_change_no_preview(self):
        wrong=(*self.actual[:3],790)
        with self.assertRaisesRegex(ValueError,'identity changed'):
            preview.capture(self.target,YES,foreground=lambda:wrong,grab=lambda *_:self.fail())
        frames=iter([self.actual,self.actual,wrong])
        with self.assertRaisesRegex(ValueError,'changed during'):
            preview.capture(self.target,YES,foreground=lambda:next(frames),grab=self.grab)

    def test_cancel_no_preview(self):
        with self.assertRaises(PermissionError):
            preview.capture(self.target,lambda:False,foreground=lambda:self.fail(),grab=lambda *_:self.fail())


if __name__=='__main__': unittest.main()
