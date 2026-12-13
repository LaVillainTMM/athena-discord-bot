import sys,tempfile,unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from desktopSchedule import (ScheduleStore,task_fields,new_task,due_time,
    due_reminders,ordered,reminder_key,instant,schedule_command,LIMIT)

from desktopExperience import scope_key


class Tests(unittest.TestCase):

    def setUp(self):
        tmp=tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)
        self.s=ScheduleStore(self.folder,'a'*64,lambda b,k:k+b,lambda b,k:b[len(k):])
        self.active=lambda:True
        self.fields=task_fields('Assignment','2026-12-15 18:00 -05:00',30)

    def add(self): return self.s.change('add',self.active,fields=self.fields)[-1]

    def test_timezones(self):
        a=new_task('A','2026-12-15 18:00 -05:00',0)
        b=new_task('B','2026-12-15 23:00 +00:00',0)

        self.assertEqual(instant(a),instant(b))

        for bad in ('2026-12-15 18:00','2026-02-30 18:00 -05:00','2026-12-15 18:00 +15:00','2026-12-15 18:00 +04:60'):
            with self.assertRaises(ValueError): due_time(bad)

    def test_fields(self):

        for title,lead in [(' ',0),('a\nb',0),('x'*161,0),('ok',True),('ok',10081)]:
            with self.assertRaises(ValueError): task_fields(title,self.fields['due'],lead)

        self.assertEqual(schedule_command('Hey Athena, add task!'),'add task')
        self.assertIsNone(schedule_command('explain add task'))

    def test_persistence_and_scope(self):
        task=self.add()

        other=ScheduleStore(self.folder,'a'*64,self.s.seal,self.s.unseal)
        self.assertEqual(other.load(),[task])

        other=ScheduleStore(self.folder,'b'*64,self.s.seal,self.s.unseal)
        self.assertEqual(other.load(),[])
        self.assertNotIn('lessons-',self.s.path.name)

        token='athena_registered_'+'a'*24+'.'+'b'*64
        self.assertNotEqual(scope_key('api','a',token),scope_key('api','b',token))

    def test_reschedule_stale_complete_delete(self):
        task=self.add()

        updated=self.s.change('reschedule',self.active,task,dict(due='2026-12-16 18:00 -05:00',lead=5))[0]

        self.assertEqual(updated['revision'],2)

        with self.assertRaises(ValueError): self.s.change('complete',self.active,task)

        completed=self.s.change('complete',self.active,updated)[0]

        self.assertEqual(completed['status'],'completed')

        self.assertEqual(due_reminders([completed],instant(completed)+1,set()),[])

        self.assertEqual(self.s.change('delete',self.active,completed),[])

    def test_reminders(self):
        task=self.add(); now=instant(task)

        self.assertEqual(due_reminders([task],now-1801,set()),[])
        self.assertEqual(due_reminders([task],now-1800,set()),[task])
        self.assertEqual(due_reminders([task],now,{reminder_key(task)}),[])

        changed=dict(task,revision=2)

        self.assertEqual(due_reminders([changed],now,{reminder_key(task)}),[changed])

    def test_order(self):
        a=self.add(); b=dict(a,id='b'*24,due='2026-12-14T18:00-05:00')

        self.assertEqual(ordered([a,b]),[b,a])
        self.assertEqual(ordered([a,dict(b,status='completed')])[0],a)

    def test_cancel_atomic(self):
        task=self.add(); before=self.s.path.read_bytes()

        state=iter([True,True,False])

        with self.assertRaises(PermissionError): self.s.change('delete',lambda:next(state),task)

        self.assertEqual(self.s.path.read_bytes(),before)
        self.assertEqual(list(self.folder.iterdir()),[self.s.path])

    def test_capacity_and_corruption(self):
        data=[dict(new_task(**self.fields),id=f'{i:024x}') for i in range(LIMIT)]

        self.s.write(data,self.active)

        with self.assertRaises(ValueError): self.add()

        self.assertEqual(self.s.load(),data)

        self.s.path.write_bytes(b'corrupt')

        with self.assertRaises(ValueError): self.add()

        self.assertEqual(self.s.path.read_bytes(),b'corrupt')


if __name__=='__main__': unittest.main()
