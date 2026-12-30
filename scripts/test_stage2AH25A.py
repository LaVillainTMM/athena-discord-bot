import ast
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from desktopIntent import Intent,interpret,production_request,production_options
import desktopProduction as production

REQUEST=('Create your character animation using blender, All 5 reference pictures on on the desktop, '
         'i have a paritally finsihed Design for your character animation in the recent projects folder')
SOURCE=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
FUNCS={n.name:n for n in ast.parse(SOURCE).body if isinstance(n,ast.FunctionDef)}

def load(name,ns):
    exec(compile(ast.Module(body=[FUNCS[name]],type_ignores=[]),'test','exec'),ns)
    return ns[name]

class LocalCharacterTests(unittest.TestCase):
    def test_exact_request(self):
        for text in (REQUEST,'Athena, '+REQUEST):
            self.assertEqual(interpret(text),Intent('blender','Blender'))
            self.assertTrue(production_request(text))
            self.assertEqual(production_options(text),dict(prefer_existing=True,numbered=True))

    def test_chat_and_blocked_requests(self):
        for text in ('open Blender','How do I create a character animation in Blender?',
                     'Tell me about character animation in Blender','Create a poem'):
            self.assertIsNone(interpret(text))
        self.assertEqual(interpret(REQUEST+'; powershell').kind,'unsupported')
        self.assertEqual(interpret(REQUEST+' then play me as player 2').kind,'ambiguous')
        self.assertFalse(production_request(REQUEST+'; delete files'))

    def test_route_invokes_guided_workflow(self):
        for permitted in (True,False):
            calls=[]
            ns=dict(interpret_intent=interpret, production_request=production_request,
                 device_ready=lambda:permitted,oauth_token='owner',
                 show=lambda msg:None,owner_action=lambda label,fn:fn(),
                 character_production_task=lambda **kw:calls.append(kw))
            self.assertTrue(load('route_desktop_intent',ns)(REQUEST))
            if permitted:
                self.assertEqual(calls,[dict(guided=True,prefer_existing=True,
                    numbered=True,studio=False,atelier=False)])
            else:
                self.assertEqual(calls,[])
        self.assertLess(SOURCE.index('if not image and not mobile_match_request and route_desktop_intent(text):'),
                        SOURCE.index('API + ("/api/client/evidence" if evidence_request else "/api/client/chat")'))

    def test_missing_spec_starts_reference_setup(self):
        calls=[]; feedback=[]
        class Store:
            def load(self): return None
        ns=dict(busy=False,approving=False,device_ready=lambda:True,oauth_token='owner',
                device_token='device',process=None,epoch=1,verify_owner=lambda *a:'owner',
                speech_enabled=lambda:False,voice_output_prompted=False,enable_spoken_feedback=lambda:feedback.append(True),
                API='api',request=None,character_store=lambda *a:Store(),show=lambda s:None,
                resource_dialog=lambda *args,**kw:True,
                messagebox=type('M',(),{'askyesno':None})(),
                work=lambda fn,done,*a,**kw:done(fn()),
                character_task=lambda action,**kw:calls.append((action,kw)))
        load('character_production_task',ns)(guided=True,prefer_existing=True,numbered=True)
        self.assertEqual(feedback,[True])
        self.assertEqual(calls[0][0],'numbered')
        self.assertTrue(calls[0][1]['local_only'])
        self.assertTrue(callable(calls[0][1]['on_saved']))

    def test_inspect_existing_verified_formats(self):
        stamp=('file',1,2,'hash')
        manifest={'references':{'R1':'preview'}}
        with patch.object(production,'fingerprint',return_value=stamp),patch.object(
            production,'bind_references',return_value=([dict(id='R1',preview_hash='preview')],{})):
            def refuse(*a): raise ValueError('not supported')
            result=production.inspect_existing('blender','source',{},[],lambda:True,lambda:None,
                rig_check=lambda *a:(stamp,{'rig':{'manifest':manifest}}),
                blockout_check=refuse,inventory=refuse)
            self.assertEqual(result,('rig',stamp,manifest,None))
            result=production.inspect_existing('blender','source',{},[],lambda:True,lambda:None,
                rig_check=refuse,blockout_check=lambda *a:(stamp,manifest),inventory=refuse)
            self.assertEqual(result,('blockout',stamp,manifest,None))

    def test_unmatched_reference_preserved(self):
        stamp=('file',1,2,'hash')
        with patch.object(production,'fingerprint',return_value=stamp),patch.object(
            production,'bind_references',return_value=([dict(id='R1',preview_hash='preview')],{})):
            def refuse(*a): raise ValueError('unsupported')
            result=production.inspect_existing('blender','source',{},[],lambda:True,lambda:None,
                rig_check=refuse,blockout_check=lambda *a:(stamp,{'references':{'R1':'different'}}),
                inventory=lambda *a:(stamp,{'rigCount':1}))
            self.assertEqual(result[:3],(None,None,None))
            self.assertEqual(result[3]['inventory']['rigCount'],1)

    def test_changed_source_and_revocation(self):
        stamp=('file',1,2,'hash')
        with patch.object(production,'fingerprint',side_effect=[stamp,('changed',)]),patch.object(
            production,'bind_references',return_value=([dict(id='R1',preview_hash='preview')],{})):
            with self.assertRaises(PermissionError):
                production.inspect_existing('blender','source',{},[],lambda:True,lambda:None)
        with self.assertRaises(PermissionError):
            production.inspect_existing('blender','source',{},[],lambda:False,lambda:None)

if __name__=='__main__':unittest.main()
