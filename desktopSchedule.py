import json, os, re, secrets, tempfile, time
from datetime import datetime, timezone
from pathlib import Path
from desktopExperience import scope_key, protect, unprotect, check_active

LIMIT=64
MAX_BYTES=131072
COMMANDS=('add task','task schedule','complete task','reschedule task',
          'delete task','task reminders','enable task reminders','disable task reminders')


def schedule_command(text):
    s=re.sub(r'^(?:hey +)?athena[ ,]+','',text.strip().lower())
    s=re.sub(r' +',' ',s).rstrip('.!?')
    return s if s in COMMANDS else None


def due_time(value):
    if not isinstance(value,str) or not re.fullmatch(
        r'20[0-9]{2}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2} ?[+-][0-9]{2}:[0-9]{2}',value):
        raise ValueError('Use YYYY-MM-DD HH:MM +/-HH:MM')
    if int(value[-2:])>=60 or value[-6:]=='-00:00':
        raise ValueError('Invalid UTC offset')
    d=datetime.fromisoformat(value[:16]+value[16:].strip())
    if abs(d.utcoffset().total_seconds())>14*3600:
        raise ValueError('Invalid UTC offset')
    return d.isoformat(timespec='minutes')


def task_fields(title,due,lead):
    if not isinstance(title,str) or not 1<=len(title.strip())<=160 or not title.isprintable():
        raise ValueError('Invalid title')
    if type(lead) is not int or not 0<=lead<=10080:
        raise ValueError('Reminder minutes must be 0 to 10080')
    return dict(title=title.strip(),due=due_time(due),lead=lead)


def new_task(title,due,lead):
    return dict(task_fields(title,due,lead),id=secrets.token_hex(12),
                revision=1,status='pending')


def validate(task):
    if not isinstance(task,dict) or set(task)!={'title','due','lead','id','revision','status'}:
        raise ValueError('Invalid task record')
    if not isinstance(task['id'],str) or not re.fullmatch(r'[a-f0-9]{24}',task['id']):
        raise ValueError('Invalid task ID')
    if type(task['revision']) is not int or not 1<=task['revision']<=1000000:
        raise ValueError('Invalid revision')
    if task['status'] not in ('pending','completed'):
        raise ValueError('Invalid task status')
    if any(task[k]!=v for k,v in task_fields(task['title'],task['due'],task['lead']).items()):
        raise ValueError('Noncanonical task')


def checked(data):
    if not isinstance(data,list) or len(data)>LIMIT:
        raise ValueError('Task capacity exceeded or invalid archive')
    for task in data: validate(task)
    if len({t['id'] for t in data})!=len(data): raise ValueError('Duplicate task ID')
    return data


def instant(task):
    return datetime.fromisoformat(task['due']).timestamp()


def ordered(data):
    return sorted(data,key=lambda t:(t['status']=='completed',instant(t),t['id']))


def reminder_key(task):
    return (task['id'],task['revision'])


def due_reminders(data,now,seen):
    return [t for t in ordered(data) if t['status']=='pending' and
            instant(t)-t['lead']*60<=now and reminder_key(t) not in seen]


def task_line(task,now=None):
    now=time.time() if now is None else now
    status='overdue' if task['status']=='pending' and instant(task)<now else task['status']
    return f"{task['title']} | {task['due']} | {status} | reminder {task['lead']} min before"


# =====================================================
# PRIVATE OWNER AND DEVICE-SCOPED TASK STORAGE
# =====================================================

class ScheduleStore:
    def __init__(self,folder,scope,seal=protect,unseal=unprotect):
        if not re.fullmatch(r'[a-f0-9]{64}',scope): raise ValueError('Invalid scope')
        self.path=Path(folder)/('schedule-'+scope+'.dpapi')
        self.scope=('schedule:'+scope).encode('ascii')
        self.seal,self.unseal=seal,unseal

    def safe(self):
        for p in (self.path,*self.path.parents):
            if p.is_symlink() or (p.exists() and getattr(p.lstat(),'st_file_attributes',0)&0x400):
                raise ValueError('Reparse storage path')

    def load(self):
        self.safe()
        if not self.path.exists(): return []
        with self.path.open('rb') as f: raw=f.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES: raise ValueError('Archive too large')
        return checked(json.loads(self.unseal(raw,self.scope)))

    def write(self,data,active):
        check_active(active)
        checked(data)
        self.safe()
        raw=self.seal(json.dumps(data,ensure_ascii=False).encode('utf-8'),self.scope)
        if len(raw)>MAX_BYTES: raise ValueError('Archive too large')
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.safe()
        fd,name=tempfile.mkstemp(prefix='schedule-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(raw); f.flush(); os.fsync(f.fileno())
            check_active(active)
            os.replace(name,self.path)
        finally:
            Path(name).unlink(missing_ok=True)

    def change(self,action,active,expected=None,fields=None):
        check_active(active)
        data=self.load()
        if action=='add':
            data.append(new_task(**fields))
        else:
            if not isinstance(expected,dict): raise ValueError('Select a task')
            old=next((t for t in data if t['id']==expected['id']),None)
            if old!=expected: raise ValueError('Task changed; select again')
            if action=='delete': data.remove(old)
            elif action in ('complete','reschedule') and old['status']=='pending':
                update=dict(old,revision=old['revision']+1)
                if action=='complete': update['status']='completed'
                else: update.update(task_fields(old['title'],fields['due'],fields['lead']))
                data[data.index(old)]=update
            else: raise ValueError('Unsupported task change')
        self.write(data,active)
        return data


def schedule_for(api,owner,device):
    return ScheduleStore(Path(os.environ['LOCALAPPDATA'])/'Athena',scope_key(api,owner,device))
