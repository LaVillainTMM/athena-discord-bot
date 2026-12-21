"""Mode-independent desktop admission, visible feedback and cancellation."""
import ast
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch
from desktopSession import exit_requested
from desktopIntent import interpret,production_request

SOURCE=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
TREE=ast.parse(SOURCE)
FUNCS={n.name:n for n in TREE.body if isinstance(n,ast.FunctionDef)}

def load(name,ns):
    exec(compile(ast.Module(body=[FUNCS[name]],type_ignores=[]),'desktop','exec'),ns)
    return ns[name]

class Var:
    def __init__(self,value=False): self.value=value
    def get(self): return self.value
    def set(self,v): self.value=v

class IndependentDesktop(unittest.TestCase):
    def owner(self,allowed=True,verified=True):
        calls=[]
        ns=dict(device_ready=lambda:True,busy=False,approving=False,epoch=1,
                oauth_token='owner',device_token='registered',API='https://test',
                request=None,show=lambda text:calls.append(text),
                messagebox=types.SimpleNamespace(askyesno=None),
                voice_cancel=lambda:None,
                resource_dialog=lambda *a:allowed)
        def verify(*a):
            calls.append('verified')
            if not verified: raise PermissionError()
        def work(fn,done):
            try: result=fn()
            except PermissionError: return
            done(result)
        ns.update(verify_owner=verify,work=work)
        return ns,calls,load('owner_action',ns)

    def test_owner_action_without_mode(self):
        ns,calls,run=self.owner()
        run('open Blender',lambda:calls.append('launch'))
        self.assertEqual(calls,['verified','launch'])

    def test_owner_action_no_verification(self):
        ns,calls,run=self.owner(verified=False)
        run('open Blender',lambda:calls.append('launch'))
        self.assertEqual(calls,['verified'])

    def test_owner_action_declined(self):
        ns,calls,run=self.owner(allowed=False)
        run('open Blender',lambda:calls.append('launch'))
        self.assertNotIn('verified',calls)
        self.assertNotIn('launch',calls)

    def test_owner_action_emergency_during_dialog(self):
        ns,calls,run=self.owner()
        def cancel(*a):
            ns['epoch']+=1
            return True
        ns['resource_dialog']=cancel
        run('open Blender',lambda:calls.append('launch'))
        self.assertEqual(calls,[])

    def test_owner_action_account_change_during_verification(self):
        ns,calls,run=self.owner()
        ns['verify_owner']=lambda *a:ns.update(oauth_token='other')
        run('open Blender',lambda:calls.append('launch'))
        self.assertEqual(calls,[])

    def test_all_major_workflows_independent_of_mode(self):
        for name in ('owner_action','device_command','route_desktop_intent',
                     'character_production_task','character_mesh_task','character_rig_task',
                     'character_avatar_task','character_motion_task','start_application',
                     'repair_source_task','mod_management_task','frosty_task',
                     'combat_task','game_ai_task','player2_task','window_task',
                     'handoff_task','remote_launch_tick','research_resources','software_task',
                     'local_workflow','voice_tick'):
            src=ast.get_source_segment(SOURCE,FUNCS[name])
            self.assertNotIn('full.get()',src,name)

    def test_production_request_routes_without_full_system(self):
        calls=[]
        ns=dict(interpret_intent=interpret,production_request=production_request,
                device_ready=lambda:True,oauth_token='owner',
                show=calls.append,owner_action=lambda *a:calls.append('approval'),
                character_production_task=lambda:None)
        run=load('route_desktop_intent',ns)
        self.assertTrue(run('Athena, finish your desktop animation in Blender'))
        self.assertEqual(calls[-1],'approval')
        ns['device_ready']=lambda:False
        calls.clear()
        self.assertTrue(run('Athena, finish your desktop animation in Blender'))
        self.assertNotIn('approval',calls)

    def test_voice_wake_and_stop_without_mode(self):
        calls=[]
        entry=types.SimpleNamespace(get=lambda:'',insert=lambda i,t:calls.append(t),
                                    delete=lambda *a:None)
        ns=dict(command_key=lambda t:t.lower().strip(),exit_requested=exit_requested,
                voice_enabled=Var(True),voice_pending='old reply',voice_status=Var(),
                voice_dispatching=False,busy=False,image=None,entry=entry,
                show=calls.append,visual_state=lambda *a:None,
                send=lambda:calls.append('send'),stop_control=lambda:calls.append('stop'))
        run=load('voice_dispatch',ns)
        run('unrelated room speech')
        self.assertEqual(calls,[])
        run('Athena open Blender')
        self.assertEqual(calls[-1],'send')
        self.assertIsNone(ns['voice_pending'])
        ns['busy']=True
        run('Athena exit the system')
        self.assertEqual(calls[-1],'stop')

    def test_emergency_in_normal_mode(self):
        hits=[]; held={0x11,0x12,0x10,0x79}
        fake=types.SimpleNamespace(windll=types.SimpleNamespace(user32=types.SimpleNamespace(
            GetAsyncKeyState=lambda k:0x8000 if k in held else 0)))
        ns=dict(sys=types.SimpleNamespace(platform='win32'),emergency_pressed=False,
                approving=False,stop_control=lambda:hits.append('stop'),show=lambda _:None,
                root=types.SimpleNamespace(after=lambda *a:None))
        run=load('emergency_control_tick',ns)
        with patch.dict(sys.modules,{'ctypes':fake}):
            run(); run()
            held.clear(); run()
            held.update((0x11,0x12,0x10,0x79)); run()
        self.assertEqual(hits,['stop','stop'])

    def test_no_visualizer_prerequisite_for_tasks(self):
        self.assertIn('Visualizer stopped. Authorized device operations remain available.',SOURCE)
        self.assertIn("text='Send',command=send",SOURCE)
        self.assertIn("text='Stop Control',command=stop_control",SOURCE)
        self.assertIn('voice_button_text',SOURCE)

if __name__=='__main__':
    unittest.main()
