import base64,copy,json,shutil,tempfile,unittest
from pathlib import Path
from desktopIntent import Intent,select
import desktopAppTask as a
import desktopSourceTask as s

YES=lambda:True
AUTH=lambda:None

def row(id='Grid',name='Show grid',kind='ControlType.CheckBox',state='off',rid='42,7'):
    return dict(id=id,name=name,type=kind,state=state,rid=rid,bounds=[0,5,50,20])
def steps(): return [dict(id='Grid',desired='on'),dict(id='Scroll',desired='75')]
def seal(raw,scope): return scope+b'|'+raw
def unseal(raw,scope):
    if not raw.startswith(scope+b'|'): raise ValueError('Wrong scope')
    return raw[len(scope)+1:]

class AppTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.folder=Path(self.tmp.name);self.exe=self.folder/'LocalEditor.exe';self.exe.write_bytes(b'fixture')
        self.s=dict(status='inspected',path=str(self.exe.resolve()),window='100',process='101',start='102',
            limited=False,controls=[row(),row('Scroll','Document viewport','ControlType.Pane','0.0','42,8'),
            row('Tab','View','ControlType.TabItem','unselected','42,9')])
    def store(self,scope='a'*64):
        return a.TaskStore(self.folder,scope,seal,unseal)
    def test_menu_compatibility_and_routes(self):
        self.assertEqual(select(Intent('window',None),2)[0],'window_navigate')
        self.assertEqual(select(Intent('window',None),3)[0],'window_app_task')
        self.assertEqual(select(Intent('repair','Frosty Mod Manager'),3)[0],'repair_candidate')
        self.assertEqual(a.command('resume application task'),'resume')
        self.assertEqual(s.command('repair application source'),'repair')
    def test_plan_state_choices(self):
        self.assertEqual(a.plan(steps(),self.s),steps())
        self.assertEqual(a.choices(self.s['controls'][1]),['25','50','75','100'])
        self.assertEqual(a.choices(row('Radio','Grid view','ControlType.RadioButton','unselected')),['selected'])
        self.assertIn('off -> on',a.describe(self.s,steps()))
    def test_reject_unobserved_repeated_and_incomplete(self):
        for plan in ([dict(id='Unknown',desired='on')],steps()+[steps()[0]],[dict(id='Grid',desired='off')],
                     [dict(id='Grid',desired='on',code='bad')],[dict(id='Scroll',desired='23')]):
            with self.assertRaises(ValueError): a.plan(plan,self.s)
        with self.assertRaises(ValueError): a.plan(steps(),dict(self.s,limited=True))
    def test_sensitive_and_unsupported_controls(self):
        for r in (row(name='Remove security'),row(name='Enable protection'),row(kind='ControlType.Button'),
                  row(name='Show grid',state='indeterminate'),row(kind='ControlType.Edit'),row(name='Password')):
            with self.assertRaises(ValueError): a.checked_row(r)
        for name in ('powershell.exe','chrome.exe','SystemSettings.exe','explorer.exe'):
            with self.assertRaises((ValueError,PermissionError)): a.checked_path(str(self.folder/name))
        with self.assertRaises(ValueError): a.snapshot(dict(self.s,controls=self.s['controls']+[self.s['controls'][0]]))
    def test_inspection_and_exact_receipt(self):
        def inspect(args,active):
            self.assertEqual(args[:2],['-Action','inspect'])
            self.assertEqual(base64.b64decode(args[3]).decode(),str(self.exe.resolve()))
            return self.s
        self.assertEqual(a.inspect(str(self.exe),YES,inspect),self.s)
        def act(args,active):
            req=json.loads(base64.b64decode(args[-1]))
            self.assertEqual(req['control'],self.s['controls'][0]);self.assertEqual(req['window'],'100')
            self.assertEqual(req['desired'],'on')
            return dict(status='verified',control=dict(self.s['controls'][0],state='on'))
        self.assertEqual(a.apply(self.s,steps()[0],YES,act),('verified','on'))
        r=dict(self.s['controls'][0],state='on',rid='42,99')
        with self.assertRaises(ValueError): a.apply(self.s,steps()[0],YES,lambda *_:dict(status='verified',control=r))
        self.assertEqual(a.apply(self.s,steps()[0],YES,lambda *_:{'status':'uncertain'}),('uncertain',None))
        self.assertEqual(a.apply(self.s,steps()[0],YES,lambda *_:{'status':'unavailable_or_target_changed'}),('blocked',None))
    def test_scroll_tolerance(self):
        r=dict(self.s['controls'][1],state='74.0')
        self.assertEqual(a.apply(self.s,steps()[1],YES,lambda *_:dict(status='verified',control=r)),('verified','74.0'))
        with self.assertRaises(ValueError): a.apply(self.s,steps()[1],YES,lambda *_:dict(status='verified',control=dict(r,state='60.0')))
    def test_journal_complete_and_owner_scope(self):
        store=self.store();j=a.new_journal(self.s,steps());store.save(j,None,YES)
        result=a.run(store,j,YES,AUTH,act=lambda _,step,active:('verified','on' if step['id']=='Grid' else '75.0'))
        self.assertEqual(result['status'],'complete');self.assertEqual(len(result['done']),2)
        self.assertIsNone(self.store('b'*64).load())
        self.assertIn('broader application output not verified',a.report(result))
        with self.assertRaises(ValueError): a.run(store,result,YES,AUTH)
        store.forget(result,YES);self.assertIsNone(store.load())
    def test_stale_and_uncertain_fail_closed(self):
        for outcome in ('blocked','uncertain'):
            store=self.store();j=a.new_journal(self.s,steps());store.save(j,store.load(),YES);seen=[]
            def act(_,step,active): seen.append(step['id']);return outcome,None
            r=a.run(store,j,YES,AUTH,act=act)
            self.assertEqual(r['status'],outcome);self.assertEqual(seen,['Grid']);self.assertEqual(r['done'],[])
            with self.assertRaises(ValueError): a.run(store,r,YES,AUTH,act=act)
    def test_interrupted_inflight_never_replayed(self):
        store=self.store();j=a.new_journal(self.s,steps());store.save(j,None,YES)
        with self.assertRaises(RuntimeError):
            def failed(*_): raise RuntimeError('worker died')
            a.run(store,j,YES,AUTH,act=failed)
        saved=store.load();self.assertEqual(saved['status'],'inflight')
        with self.assertRaises(ValueError): a.run(store,saved,YES,AUTH,act=lambda *_:self.fail('replay'))
    def test_resume_only_verified_prefix(self):
        store=self.store();j=a.new_journal(self.s,steps());store.save(j,None,YES);calls=[0]
        def auth():
            calls[0]+=1
            if calls[0]==4: raise PermissionError('revoked before second step')
        with self.assertRaises(PermissionError): a.run(store,j,YES,auth,act=lambda *_:('verified','on'))
        saved=store.load();self.assertEqual(saved['status'],'ready');self.assertEqual(saved['done'],[dict(id='Grid',state='on')])
        def act(_,step,active):
            self.assertEqual(step['id'],'Scroll');return 'verified','75.0'
        self.assertEqual(a.run(store,saved,YES,AUTH,act=act)['status'],'complete')
    def test_checkpoint_conflict_and_invalid_receipts(self):
        store=self.store();j=a.new_journal(self.s,steps());store.save(j,None,YES)
        with self.assertRaises(ValueError): store.save(j,None,YES)
        bad=dict(j,status='complete',done=[dict(id='Grid',state='off'),dict(id='Scroll',state='75.0')])
        with self.assertRaises(ValueError): a.validate_journal(bad)

class SourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)/'project';self.root.mkdir()
        self.out=Path(self.tmp.name)/'out';self.out.mkdir()
        self.py=self.root/'main.py';self.py.write_bytes(b'\xef\xbb\xbfdef run():\r\n    return 1 +\r\n')
        self.js=self.root/'util.js';self.js.write_text('export const x = ;\n',encoding='utf-8')
        self.config=self.root/'config.json';self.config.write_text('{"a":1,}\n',encoding='utf-8')
    def inv(self,*paths): return s.inventory(self.root,list(paths or (self.py,self.config)),YES)
    def edit(self):
        return [dict(file='main.py',old='return 1 +',new='return 1 + 2'),dict(file='config.json',old='1,}',new='1}')]
    def test_static_diagnostics_and_exact_plan(self):
        inventory=self.inv()
        self.assertIn('error',inventory['files']['main.py']['diagnostic'])
        p=s.prepare(inventory,self.edit(),YES)
        self.assertTrue(p['valid']);self.assertIn('+    return 1 + 2',p['diff'])
        self.assertTrue(all('syntax passed' in r['diagnostic'] for r in p['rows'].values()))
    def test_publish_preserves_original_and_line_endings(self):
        inv=self.inv();p=s.prepare(inv,self.edit(),YES);before=self.py.read_bytes();config=self.config.read_bytes()
        result=s.publish(inv,p,self.out,YES,AUTH);folder=Path(result['workspace'])
        self.assertEqual(self.py.read_bytes(),before);self.assertEqual(self.config.read_bytes(),config)
        self.assertEqual((folder/'candidate'/'main.py').read_bytes(),b'\xef\xbb\xbfdef run():\r\n    return 1 + 2\r\n')
        self.assertEqual((folder/'candidate'/'config.json').read_text(),'{"a":1}\n')
        self.assertEqual(json.loads((folder/'RepairReceipt.json').read_text())['status'],'syntax_verified')
        self.assertEqual(s.digest((folder/'candidate'/'main.py').read_bytes()),p['rows']['main.py']['after'])
    def test_changed_source_rejected(self):
        inv=self.inv();p=s.prepare(inv,self.edit(),YES);self.py.write_text('changed')
        with self.assertRaises(ValueError): s.publish(inv,p,self.out,YES,AUTH)
        self.assertEqual(list(self.out.iterdir()),[])
    def test_invalid_candidate_no_publication(self):
        inv=self.inv(self.py);p=s.prepare(inv,[dict(file='main.py',old='return 1 +',new='return +')],YES)
        self.assertFalse(p['valid'])
        with self.assertRaises(ValueError): s.publish(inv,p,self.out,YES,AUTH)
        self.assertEqual(list(self.out.iterdir()),[])
    def test_reject_paths_and_ambiguous_edits(self):
        inv=self.inv()
        for bad in ('../x.py','secrets.json','.env.json','dir/CON.py','a:b.py','node_modules/a.js','dir/private_key.json'):
            with self.assertRaises(ValueError): s.relname(bad)
        with self.assertRaises(ValueError): s.parse('[{"file":"other.py","old":"a","new":"b"}]',inv)
        self.py.write_text('aaa\n')
        with self.assertRaises(ValueError): s.prepare(self.inv(self.py),[dict(file='main.py',old='aa',new='b')],YES)
    def test_output_inside_project_rejected(self):
        inv=self.inv();p=s.prepare(inv,self.edit(),YES)
        with self.assertRaises(ValueError): s.publish(inv,p,self.root,YES,AUTH)
    def test_unexecuted_python_and_json(self):
        self.assertIn('passed',s.syntax('example.py','raise RuntimeError("must not run")',YES))
        self.assertIn('rejected',s.syntax('example.json','{"a":1,"a":2}',YES))
        self.assertIn('rejected',s.syntax('example.py','# coding: latin-1\nprint("hello")',YES))
    @unittest.skipUnless(shutil.which('node'),'Existing Node.js unavailable')
    def test_real_node_parse_only_and_repair(self):
        inv=self.inv(self.js);self.assertIn('error',inv['files']['util.js']['diagnostic'])
        p=s.prepare(inv,[dict(file='util.js',old='= ;',new='= 2;')],YES)
        self.assertTrue(p['valid'])
        self.assertIn('passed',s.syntax('test.cjs','process.exit(77);',YES))
        result=s.publish(inv,p,self.out,YES,AUTH)
        self.assertEqual((Path(result['workspace'])/'candidate'/'util.js').read_text(),'export const x = 2;\n')
    def test_diff_without_final_newline(self):
        self.config.write_text('{"a":1,}')
        p=s.prepare(self.inv(self.config),[dict(file='config.json',old='1,}',new='1}')],YES)
        self.assertIn('No newline at end of file',p['diff'])

if __name__=='__main__': unittest.main()
