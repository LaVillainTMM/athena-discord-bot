"""Owner-approved, state-verified local application view tasks.

No arbitrary Invoke, mouse coordinates, text entry, downloads or elevation.
The one private journal never retries an action whose outcome is uncertain.
"""
import base64,copy,json,os,re,tempfile
from pathlib import Path
from desktopWindowControl import bridge,exe_name,check,IDENTITY
from desktopWorkflows import selected
from desktopExperience import ExperienceStore,scope_key,protect,unprotect

COMMANDS={'inspect application workspace':'inspect','plan application task':'plan',
          'operate application workspace':'plan','resume application task':'resume',
          'application task status':'status','forget application task':'forget'}
BLOCKED={'explorer.exe','systemsettings.exe','control.exe','mmc.exe','regedit.exe','taskmgr.exe',
         'msiexec.exe','rundll32.exe','wscript.exe','cscript.exe','wt.exe','windowsterminal.exe',
         'chrome.exe','msedge.exe','firefox.exe','brave.exe','opera.exe','discord.exe','steam.exe',
         'keepass.exe','keepassxc.exe','1password.exe','bitwarden.exe','credentialuibroker.exe',
         'securityhealthhost.exe','securityhealthsystray.exe','mstsc.exe'}
ID=re.compile(r'[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,99}')
RID=re.compile(r'-?[0-9]{1,11}(?:,-?[0-9]{1,11}){0,15}')
SENSITIVE=re.compile(r'password|credential|token|secret|security|firewall|antivirus|admin|permission|'
                     r'account|login|sign[ -]?in|payment|purchase|billing|delete|remove|install|update|'
                     r'network|proxy|sync|upload|download|send|submit|share|publish|reset|encrypt|remote',re.I)
VIEW_CHECK=re.compile(r'(?:show (?:grid|guides|ruler|rulers|line numbers|toolbar|status bar|preview|sidebar|panel|axes|axis)|'
                      r'word wrap|line wrap|snap to grid|wrap text|show whitespace|show invisibles)',re.I)
VIEW_RADIO=re.compile(r'(?:list view|details view|grid view|icon view|small icons|large icons|'
                      r'compact view|thumbnail view|light theme|dark theme)',re.I)
SCROLL_TYPES={'ControlType.'+x for x in ('Pane','List','Tree','DataGrid','Table','Document','Group','Custom')}
STATES={'ControlType.TabItem':{'selected','unselected'},'ControlType.ComboBox':{'expanded','collapsed'},
        'ControlType.CheckBox':{'on','off'},'ControlType.RadioButton':{'selected','unselected'}}
MAX_STEPS=6
MAX_ROWS=48
LIMIT=131072
HEX=re.compile('[a-f0-9]{64}')

def command(key): return COMMANDS.get(key)

def checked_path(path,exists=False):
    if not isinstance(path,str) or not 1<=len(path)<=1024 or not path.isprintable():
        raise ValueError('Select a local executable')
    p=Path(path)
    if not p.is_absolute() or str(p).startswith(('\\\\','//')) or p.suffix.lower()!='.exe':
        raise ValueError('Select a local executable')
    exe_name(p.name)
    if p.name.lower() in BLOCKED: raise PermissionError('System, browser, account and launcher controls are excluded')
    if os.name=='nt':
        system=Path(os.environ.get('SystemRoot',r'C:\Windows'))
        if os.path.normcase(str(p)).startswith(os.path.normcase(str(system))+os.sep):
            raise PermissionError('Windows system applications excluded')
    return str(selected(p,False).resolve(strict=True)) if exists else str(p)

def b64(value): return base64.b64encode(value.encode('utf-8')).decode('ascii')

def checked_row(r):
    if (not isinstance(r,dict) or set(r)!={'id','name','type','rid','state','bounds'} or
        not isinstance(r['id'],str) or not ID.fullmatch(r['id']) or
        not isinstance(r['rid'],str) or not RID.fullmatch(r['rid']) or
        not isinstance(r['name'],str) or not 1<=len(r['name'])<=100 or not r['name'].isprintable() or SENSITIVE.search(r['name']) or
        not isinstance(r['bounds'],list) or len(r['bounds'])!=4 or
        any(type(v) is not int or not 0<=v<=32768 for v in r['bounds']) or min(r['bounds'][2:])<1):
        raise ValueError('Invalid or sensitive control')
    kind=r['type'];state=r['state']
    if kind in STATES:
        if state not in STATES[kind]: raise ValueError('Invalid control state')
        if kind=='ControlType.CheckBox' and not VIEW_CHECK.fullmatch(r['name']):
            raise ValueError('Checkbox is not a supported view preference')
        if kind=='ControlType.RadioButton' and not VIEW_RADIO.fullmatch(r['name']):
            raise ValueError('Radio button is not a supported view preference')
    elif kind in SCROLL_TYPES:
        if not isinstance(state,str) or not re.fullmatch(r'(?:[0-9]|[1-9][0-9]|100)\.[0-9]',state) or not 0<=float(state)<=100:
            raise ValueError('Invalid vertical scroll state')
    else: raise ValueError('Unsupported control type')
    return r

def snapshot(s):
    if (not isinstance(s,dict) or set(s)!={'status','path','window','process','start','limited','controls'} or
        s['status']!='inspected' or checked_path(s['path'])!=s['path'] or
        any(not isinstance(s[k],str) or not IDENTITY.fullmatch(s[k]) or int(s[k])<=0 for k in ('window','process','start')) or
        type(s['limited']) is not bool or not isinstance(s['controls'],list) or len(s['controls'])>MAX_ROWS):
        raise ValueError('Invalid application snapshot')
    for r in s['controls']: checked_row(r)
    if len({r['id'] for r in s['controls']})!=len(s['controls']) or len({r['rid'] for r in s['controls']})!=len(s['controls']):
        raise ValueError('Ambiguous control identity')
    return s

def call_bridge(args,active): return bridge(args,active,'appTaskBridge.ps1')

def inspect(path,active,call=call_bridge):
    path=checked_path(path,True);check(active)
    result=call(['-Action','inspect','-Path64',b64(path)],active);check(active)
    if result=={'status':'unavailable_or_target_changed'}: raise RuntimeError('Selected foreground application unavailable')
    snapshot(result)
    if os.path.normcase(result['path'])!=os.path.normcase(path): raise ValueError('Unexpected executable path')
    return result

def choices(r):
    checked_row(r);kind=r['type'];state=r['state']
    if kind in ('ControlType.TabItem','ControlType.RadioButton'): return ['selected'] if state=='unselected' else []
    if kind=='ControlType.ComboBox': return ['collapsed' if state=='expanded' else 'expanded']
    if kind=='ControlType.CheckBox': return ['off' if state=='on' else 'on']
    return [str(i) for i in (0,25,50,75,100) if abs(float(state)-i)>2]

def available(s):
    snapshot(s)
    return [] if s['limited'] else [r for r in s['controls'] if choices(r)]

def parse(text,s):
    if not isinstance(text,str) or not 1<=len(text)<=8000: raise ValueError('Invalid plan text')
    return plan(json.loads(text),s)

def plan(raw,s):
    lookup={r['id']:r for r in available(s)}
    if not isinstance(raw,list) or not 1<=len(raw)<=MAX_STEPS: raise ValueError('Use one to six operations')
    result=[];seen=set()
    for item in raw:
        if not isinstance(item,dict) or set(item)!={'id','desired'} or not isinstance(item['id'],str) or not isinstance(item['desired'],str):
            raise ValueError('Use exact id and desired state')
        id=item['id'];desired=item['desired']
        if id in seen or id not in lookup or desired not in choices(lookup[id]):
            raise ValueError('Unobserved, repeated or unsupported control action')
        result.append(dict(id=id,desired=desired));seen.add(id)
    return result

def local_view_plan(goal,s):
    """Deterministic exact-label resolution, no cloud model or arbitrary actions."""
    if not isinstance(goal,str) or len(goal)>300: return None
    rows=available(s)
    normalize=lambda value: ' '.join(value.casefold().split()).rstrip('.')
    goal=normalize(goal)
    result=[]
    for segment in re.split(r'\s+then\s+',goal):
        matches=[]
        for r in rows:
            name=normalize(r['name'])
            for desire in choices(r):
                phrases={name+' '+desire,'set '+name+' to '+desire}
                if desire=='on': phrases|={'enable '+name,'turn on '+name}
                if desire=='off': phrases|={'disable '+name,'turn off '+name}
                if desire=='selected': phrases|={'select '+name,'switch to '+name}
                if desire=='expanded': phrases|={'expand '+name}
                if desire=='collapsed': phrases|={'collapse '+name}
                if segment in phrases: matches.append(dict(id=r['id'],desired=desire))
        if len(matches)!=1:return None
        result.append(matches[0])
    try:return plan(result,s)
    except ValueError:return None

def describe(s,steps=None):
    rows=available(s)
    if steps is None:
        head='Visible eligible controls in '+s['path']+'\n'
        if s['limited']: return head+'Incomplete control tree. No action allowed.'
        return head+'\n'.join(r['id']+' | '+r['name']+' | '+r['type'].split('.')[-1]+
            ' | '+r['state']+' -> '+', '.join(choices(r)) for r in rows)
    index={r['id']:r for r in rows}
    return '\n'.join(str(i+1)+'. '+index[x['id']]['name']+' ('+x['id']+') | '+index[x['id']]['state']+' -> '+x['desired']
                     for i,x in enumerate(plan(steps,s)))

def apply(s,step,active,call=call_bridge):
    step=plan([step],s)[0];row=next(r for r in s['controls'] if r['id']==step['id'])
    path=checked_path(s['path'],True);check(active)
    request=dict(window=s['window'],process=s['process'],start=s['start'],control=row,desired=step['desired'])
    result=call(['-Action','apply','-Path64',b64(path),'-Request64',b64(json.dumps(request,separators=(',',':')))],active)
    check(active)
    if result=={'status':'unavailable_or_target_changed'}: return 'blocked',None
    if result=={'status':'uncertain'}: return 'uncertain',None
    if not isinstance(result,dict) or set(result)!={'status','control'} or result['status']!='verified':
        raise ValueError('Invalid application receipt')
    after=checked_row(result['control'])
    if any(after[k]!=row[k] for k in ('id','rid','name','type')): raise ValueError('Control identity changed')
    expected=step['desired']
    ok=abs(float(after['state'])-int(expected))<=2 if row['type'] in SCROLL_TYPES else after['state']==expected
    if not ok: raise ValueError('Requested state not observed')
    return 'verified',after['state']

def new_journal(s,steps):
    return validate_journal(dict(version=1,snapshot=s,plan=plan(steps,s),done=[],status='ready'))

def validate_journal(j):
    if (not isinstance(j,dict) or set(j)!={'version','snapshot','plan','done','status'} or
        type(j['version']) is not int or j['version']!=1 or plan(j['plan'],j['snapshot'])!=j['plan'] or
        not isinstance(j['done'],list) or len(j['done'])>len(j['plan']) or
        j['status'] not in ('ready','inflight','blocked','uncertain','complete') or
        (j['status']=='complete')!=(len(j['done'])==len(j['plan']))):
        raise ValueError('Invalid app task journal')
    byid={r['id']:r for r in j['snapshot']['controls']}
    for i,d in enumerate(j['done']):
        step=j['plan'][i];orig=byid[step['id']]
        if not isinstance(d,dict) or set(d)!={'id','state'} or d['id']!=step['id'] or not isinstance(d['state'],str):
            raise ValueError('Invalid task receipt')
        row=dict(orig,state=d['state']);checked_row(row)
        ok=abs(float(d['state'])-int(step['desired']))<=2 if orig['type'] in SCROLL_TYPES else d['state']==step['desired']
        if not ok: raise ValueError('Invalid verified state')
    return j

class TaskStore:
    safe_path=ExperienceStore.safe_path
    def __init__(self,folder,scope,seal=protect,unseal=unprotect):
        if not HEX.fullmatch(scope): raise ValueError('Invalid owner/device scope')
        self.path=Path(folder)/('app-task-'+scope+'.dpapi')
        self.scope=('app-task:'+scope).encode();self.seal=seal;self.unseal=unseal
    def load(self):
        self.safe_path()
        if not self.path.exists(): return None
        with self.path.open('rb') as f: raw=f.read(LIMIT+1)
        if len(raw)>LIMIT: raise ValueError('Task journal size limit')
        plain=self.unseal(raw,self.scope)
        if len(plain)>LIMIT: raise ValueError('Task journal size limit')
        return validate_journal(json.loads(plain))
    def save(self,j,expected,active):
        check(active)
        if self.load()!=expected: raise ValueError('Task journal changed')
        raw=self.seal(json.dumps(validate_journal(j),separators=(',',':')).encode(),self.scope)
        if len(raw)>LIMIT: raise ValueError('Task journal size limit')
        self.path.parent.mkdir(parents=True,exist_ok=True);self.safe_path()
        fd,n=tempfile.mkstemp(prefix='app-task-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f: f.write(raw);f.flush();os.fsync(f.fileno())
            check(active);self.safe_path();os.replace(n,self.path)
        finally: Path(n).unlink(missing_ok=True)
    def forget(self,expected,active):
        check(active)
        if self.load()!=expected: raise ValueError('Journal changed')
        self.safe_path();self.path.unlink(missing_ok=True)

def task_store(api,owner,device):
    return TaskStore(Path(os.environ['LOCALAPPDATA'])/'Athena',scope_key(api,owner,device))

def run(store,expected,active,authorize,notify=lambda _:None,act=apply):
    check(active);authorize();current=store.load()
    if current!=expected or current is None or current['status']!='ready':
        raise ValueError('Only a ready, unchanged journal may resume; inspect a blocked or uncertain action first')
    while len(current['done'])<len(current['plan']):
        check(active);authorize()
        s=current['snapshot'];step=current['plan'][len(current['done'])]
        notify('Checking and applying '+step['id']+' -> '+step['desired'])
        pending=dict(current,status='inflight')
        # An interruption after this write is never silently replayed.
        store.save(pending,current,active)
        outcome,state=act(s,step,active)
        check(active);authorize()
        if outcome=='verified':
            updated=dict(pending,done=pending['done']+[dict(id=step['id'],state=state)])
            updated['status']='complete' if len(updated['done'])==len(updated['plan']) else 'ready'
        elif outcome in ('blocked','uncertain') and state is None: updated=dict(pending,status=outcome)
        else: raise ValueError('Invalid operation outcome')
        store.save(updated,pending,active);current=updated
        notify('Operation '+outcome+' | '+str(len(current['done']))+'/'+str(len(current['plan']))+' controls verified')
        if outcome!='verified': break
    return current

def report(j):
    if j is None: return 'No saved application task.'
    validate_journal(j)
    msg='Task '+j['status']+' | '+str(len(j['done']))+'/'+str(len(j['plan']))+' verified control states.\n'+describe(j['snapshot'],j['plan'])
    if j['status'] in ('inflight','uncertain','blocked'):
        msg+='\nDo not retry automatically. Inspect the actual application state and prepare a new approved plan.'
    elif j['status']=='ready': msg+='\nResume only in the same exact foreground application/process.'
    else: msg+='\nControl states observed; broader application output not verified.'
    return msg
