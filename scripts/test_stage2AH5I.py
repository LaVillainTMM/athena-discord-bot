import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopHandoff import (call,execute_claim,readiness,task_row,new_request,
    handoff_command,current_device,summary)

TOKEN='athena_registered_'+'a'*24+'.'+'b'*64
TARGET='a'*24
TASK='1'*24
CLAIM='c'*64


def row(kind='application_readiness',status='queued'):
    return {'id':TASK,'target':TARGET,'kind':kind,
            'app':'Blender' if kind=='application_readiness' else None,
            'status':status}


class HandoffTests(unittest.TestCase):
    def test_commands_and_request(self):
        self.assertEqual(handoff_command('receive device task'),'receive')
        self.assertIsNone(handoff_command('open blender'))
        body=new_request(TARGET,'application_readiness','Blender')
        self.assertEqual(body['app'],'Blender')
        self.assertTrue(body['consent'])
        self.assertEqual(len(body['requestId']),24)
        self.assertEqual(current_device(TOKEN),TARGET)

    def test_unsupported_task(self):
        with self.assertRaises(ValueError):
            new_request(TARGET,'shell','cmd.exe')
        with self.assertRaises(ValueError):
            task_row({**row(),'app':'bad\nname'})

    def test_no_device_token_as_source_auth(self):
        with self.assertRaises(PermissionError):
            call('https://api',lambda *a:None,TOKEN,{'action':'list'})

    def test_read_only_receipts(self):
        self.assertEqual(readiness(row(),lambda _:('exe','private-path','Blender'),lambda:True),
                         {'status':'found'})
        self.assertEqual(readiness(row('controller_readiness'),None,lambda:True,lambda:[1,2]),
                         {'status':'observed','count':2})
        self.assertEqual(readiness(row('controller_readiness'),None,lambda:True,lambda:None),
                         {'status':'observed','count':None})
        self.assertEqual(readiness(row('blender_plan'),None,lambda:True),
                         {'status':'handoff_ready'})

    def test_verified_claim_and_finish(self):
        calls=[]
        def request(url,body,oauth):
            calls.append(body)
            if body['action']=='claim':
                return {'task':row(status='claimed'),'claim':CLAIM}
            return {'task':dict(row(status='completed'),outcome=body['outcome'])}
        result=execute_claim('https://api',request,'oauth',TOKEN,row(),
                             lambda _:('steam','private','Blender'),lambda:True)
        self.assertEqual(result['status'],'completed')
        self.assertEqual([x['action'] for x in calls],['claim','finish'])
        self.assertEqual(calls[1]['outcome'],{'status':'found'})
        self.assertNotIn('private',str(calls))

    def test_wrong_target_never_calls_server(self):
        def request(*args):
            self.fail('Wrong target contacted server')
        with self.assertRaises(PermissionError):
            execute_claim('https://api',request,'oauth',TOKEN,
                          {**row(),'target':'c'*24},None,lambda:True)

    def test_cancel_after_claim(self):
        active=[True]
        calls=[]
        def request(url,body,oauth):
            calls.append(body['action'])
            active[0]=False
            return {'task':row(status='claimed'),'claim':CLAIM}
        with self.assertRaises(PermissionError):
            execute_claim('https://api',request,'oauth',TOKEN,row(),
                          lambda _:self.fail('Executed after cancellation'),lambda:active[0])
        self.assertEqual(calls,['claim'])

    def test_changed_intent_rejected(self):
        def request(*args):
            return {'task':{**row(status='claimed'),'app':'Other'},'claim':CLAIM}
        with self.assertRaises(ValueError):
            execute_claim('https://api',request,'oauth',TOKEN,row(),
                          lambda _:self.fail('Executed changed task'),lambda:True)

    def test_handoff_not_completion(self):
        def request(url,body,oauth):
            if body['action']=='claim':
                return {'task':row('blender_plan','claimed'),'claim':CLAIM}
            return {'task':dict(row('blender_plan','handed_off'),outcome=body['outcome'])}
        result=execute_claim('https://api',request,'oauth',TOKEN,row('blender_plan'),
                             None,lambda:True)
        self.assertIn('handed_off',summary(result))


if __name__=='__main__':
    unittest.main()