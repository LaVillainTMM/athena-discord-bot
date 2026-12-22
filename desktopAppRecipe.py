"""Stage 2AH24: bounded, adaptive local application view recipes.

Fresh UI Automation inventory for every step. Only exact approved selectors and
Stage 2AH21's view-state operations are allowed. No generic button invocation,
text entry, app launch, file edits, installs or administrative operations.
"""
import copy
import json
import os
import re
import tempfile
from pathlib import Path

import desktopAppTask as app
from desktopExperience import ExperienceStore,scope_key,protect,unprotect
from desktopWindowControl import check

COMMANDS={
    'plan application project':'plan','run application recipe':'plan',
    'plan application recipe':'plan','complete application workflow':'plan',
    'application project status':'status','application recipe status':'status',
    'resume application project':'resume','resume application recipe':'resume',
    'reconcile application project':'reconcile','reconcile application recipe':'reconcile',
    'review application result':'preview','review application project':'preview',
    'forget application project':'forget','forget application recipe':'forget',
    'application project handoff':'handoff',
}
MAX_STEPS=8
MAX_CHECKS=4
LIMIT=131072
TARGET_KEYS=('path','window','process','start')
IDENTITY_KEYS=('id','name','type','rid')
REASONS={'','inventory_unavailable','target_changed','inventory_incomplete',
         'selector_missing','selector_ambiguous','adapter_blocked','adapter_uncertain',
         'final_state_mismatch','reconciliation_required'}


def command(key):
    return COMMANDS.get(key)


def target_fields(snapshot):
    app.snapshot(snapshot)
    return {k:snapshot[k] for k in TARGET_KEYS}


def checked_target(target):
    if not isinstance(target,dict) or set(target)!=set(TARGET_KEYS):
        raise ValueError('Invalid application identity')
    app.snapshot(dict(target,status='inspected',limited=False,controls=[]))
    return target


def selector(raw,verification=False):
    if not isinstance(raw,dict) or set(raw)!={'id','name','type','desired'}:
        raise ValueError('Use id (or null), exact name, type and desired state')
    i,name,kind,desired=(raw[k] for k in ('id','name','type','desired'))
    if i is not None and (not isinstance(i,str) or not app.ID.fullmatch(i)):
        raise ValueError('Invalid exact control ID')
    if not isinstance(kind,str) or not isinstance(desired,str):
        raise ValueError('Invalid control type or desired state')
    if kind in ('ControlType.TabItem','ControlType.RadioButton'):
        allowed={'selected','unselected'} if verification else {'selected'}
    elif kind=='ControlType.ComboBox':
        allowed={'expanded','collapsed'}
    elif kind=='ControlType.CheckBox':
        allowed={'on','off'}
    elif kind in app.SCROLL_TYPES:
        allowed={'0','25','50','75','100'}
    else:
        raise ValueError('Only supported view control types are allowed')
    if desired not in allowed:
        raise ValueError('Unsupported desired state for '+kind)
    state=desired+'.0' if kind in app.SCROLL_TYPES else desired
    # The Stage 21 label and view-preference allowlists remain authoritative.
    app.checked_row(dict(id=i or 'futureControl',name=name,type=kind,rid='1',
                         state=state,bounds=[0,0,1,1]))
    return raw


def recipe(raw):
    if (not isinstance(raw,dict) or set(raw)!={'goal','steps','verify'} or
        not isinstance(raw['goal'],str) or not 1<=len(raw['goal'])<=200 or
        not raw['goal'].strip() or not raw['goal'].isprintable() or
        not isinstance(raw['steps'],list) or not 1<=len(raw['steps'])<=MAX_STEPS or
        not isinstance(raw['verify'],list) or not 1<=len(raw['verify'])<=MAX_CHECKS):
        raise ValueError('Use a goal, 1–8 ordered steps and 1–4 final checks')
    for item in raw['steps']: selector(item)
    for item in raw['verify']: selector(item,True)
    return copy.deepcopy(raw)


def parse(text):
    if not isinstance(text,str) or not 1<=len(text)<=10000:
        raise ValueError('Application recipe size limit')
    return recipe(json.loads(text))


def item_for(row,desired):
    return dict(id=row['id'],name=row['name'],type=row['type'],desired=desired)


def matches(row,item):
    return ((item['id'] is None or row['id']==item['id']) and
            row['name']==item['name'] and row['type']==item['type'])


def satisfied(row,item):
    return (abs(float(row['state'])-int(item['desired']))<=2
            if row['type'] in app.SCROLL_TYPES else row['state']==item['desired'])


class Blocked(RuntimeError):
    pass


def resolve(snapshot,target,item):
    if target_fields(snapshot)!=target:
        raise Blocked('target_changed')
    if snapshot['limited']:
        raise Blocked('inventory_incomplete')
    found=[r for r in snapshot['controls'] if matches(r,item)]
    if not found: raise Blocked('selector_missing')
    if len(found)!=1: raise Blocked('selector_ambiguous')
    return found[0]


def describe(program):
    p=recipe(program)
    def line(x):
        return x['name']+' | '+x['type'].split('.')[-1]+' | '+(x['id'] or 'unique exact name/type at runtime')+' -> '+x['desired']
    return (p['goal']+'\n\nOrdered actions:\n'+'\n'.join(f'{i+1}. {line(x)}' for i,x in enumerate(p['steps']))+
            '\n\nFinal read-only checks:\n'+'\n'.join(f'{i+1}. {line(x)}' for i,x in enumerate(p['verify'])))


def suggest_initial(snapshot,goal='Arrange application workspace'):
    rows=app.available(snapshot)
    if not rows: raise ValueError('No eligible initial view action')
    item=item_for(rows[0],app.choices(rows[0])[0])
    return dict(goal=goal,steps=[item],verify=[dict(item)])


def new_journal(snapshot,program):
    if snapshot['limited']:
        raise ValueError('Initial control inventory incomplete')
    p=recipe(program)
    # First operation must be observed at admission; later exact selectors can
    # refer to controls the owner knows will be revealed by previous operations.
    try: resolve(snapshot,target_fields(snapshot),p['steps'][0])
    except Blocked as e: raise ValueError('First step must identify one initially visible control: '+str(e))
    return validate_journal(dict(version=1,target=target_fields(snapshot),recipe=p,
                                 done=[],pending=None,status='ready',reason='',checks=[]))


def checked_receipt(row,item):
    app.checked_row(row)
    if not matches(row,item):
        raise ValueError('Receipt does not match approved selector')
    return row


def validate_journal(j):
    if (not isinstance(j,dict) or set(j)!={'version','target','recipe','done','pending','status','reason','checks'} or
        type(j['version']) is not int or j['version']!=1 or
        j['status'] not in ('ready','inflight','blocked','uncertain','final_blocked','complete') or
        j['reason'] not in REASONS or not isinstance(j['done'],list) or not isinstance(j['checks'],list)):
        raise ValueError('Invalid recipe checkpoint')
    checked_target(j['target']);p=recipe(j['recipe']);n=len(j['done'])
    if n>len(p['steps']): raise ValueError('Invalid verified prefix')
    for i,r in enumerate(j['done']):
        if (not isinstance(r,dict) or set(r)!={'index','control','outcome','state'} or
            type(r['index']) is not int or r['index']!=i or
            r['outcome'] not in ('applied','already_observed','reconciled')):
            raise ValueError('Invalid action receipt')
        item=p['steps'][i];row=checked_receipt(r['control'],item)
        observed=checked_receipt(dict(row,state=r['state']),item)
        if not satisfied(observed,item) or ((r['outcome']=='already_observed')!=satisfied(row,item)):
            raise ValueError('Receipt does not establish requested state')
        if r['outcome']=='already_observed' and r['state']!=row['state']:
            raise ValueError('Already-observed receipt cannot change state')
    pending=j['pending'];status=j['status']
    if status in ('inflight','uncertain'):
        if (n>=len(p['steps']) or not isinstance(pending,dict) or
            set(pending)!={'index','control'} or type(pending['index']) is not int or pending['index']!=n):
            raise ValueError('Missing in-flight identity')
        row=checked_receipt(pending['control'],p['steps'][n])
        if satisfied(row,p['steps'][n]): raise ValueError('In-flight operation already satisfied')
    elif pending is not None:
        raise ValueError('Unexpected pending action')
    if status in ('final_blocked','complete') and n!=len(p['steps']):
        raise ValueError('Final verification requires all actions accounted for')
    if status=='blocked' and n==len(p['steps']):
        raise ValueError('Use final verification status')
    if status=='complete':
        if len(j['checks'])!=len(p['verify']): raise ValueError('Missing final verification')
        for row,item in zip(j['checks'],p['verify']):
            checked_receipt(row,item)
            if not satisfied(row,item): raise ValueError('Final state mismatch')
    elif j['checks']:
        raise ValueError('No final checks certified yet')
    reason=j['reason']
    if (status in ('ready','complete') and reason or
        status=='inflight' and reason!='reconciliation_required' or
        status=='uncertain' and reason!='adapter_uncertain' or
        status in ('blocked','final_blocked') and reason not in
        {'inventory_unavailable','target_changed','inventory_incomplete','selector_missing',
         'selector_ambiguous','adapter_blocked','final_state_mismatch'}):
        raise ValueError('Invalid checkpoint reason')
    return j


class RecipeStore:
    safe_path=ExperienceStore.safe_path
    def __init__(self,folder,scope,seal=protect,unseal=unprotect):
        if not re.fullmatch('[a-f0-9]{64}',scope): raise ValueError('Invalid owner/device scope')
        self.path=Path(folder)/('app-recipe-'+scope+'.dpapi')
        self.scope=('app-recipe:'+scope).encode();self.seal=seal;self.unseal=unseal

    def load(self):
        self.safe_path()
        if not self.path.exists(): return None
        with self.path.open('rb') as f: raw=f.read(LIMIT+1)
        if len(raw)>LIMIT: raise ValueError('Recipe checkpoint size limit')
        plain=self.unseal(raw,self.scope)
        if len(plain)>LIMIT: raise ValueError('Recipe checkpoint size limit')
        return validate_journal(json.loads(plain))

    def save(self,j,expected,active):
        check(active)
        if self.load()!=expected: raise ValueError('Recipe checkpoint changed')
        raw=self.seal(json.dumps(validate_journal(j),separators=(',',':')).encode(),self.scope)
        if len(raw)>LIMIT: raise ValueError('Recipe checkpoint size limit')
        self.path.parent.mkdir(parents=True,exist_ok=True);self.safe_path()
        fd,n=tempfile.mkstemp(prefix='app-recipe-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f: f.write(raw);f.flush();os.fsync(f.fileno())
            check(active);self.safe_path()
            if self.load()!=expected: raise ValueError('Recipe checkpoint changed')
            os.replace(n,self.path)
        finally: Path(n).unlink(missing_ok=True)

    def forget(self,expected,active):
        check(active)
        if self.load()!=expected: raise ValueError('Recipe checkpoint changed')
        self.safe_path();self.path.unlink(missing_ok=True)


def store_for(api,owner,device):
    return RecipeStore(Path(os.environ['LOCALAPPDATA'])/'Athena',scope_key(api,owner,device))


def require(store,expected,active,authorize,statuses):
    check(active);authorize();current=store.load()
    if current is None or current!=expected or current['status'] not in statuses:
        raise ValueError('Recipe checkpoint is not in the approved state')
    return current


def scan(current,active,authorize,inspect):
    check(active);authorize()
    try: s=inspect(current['target']['path'],active)
    except Exception as e:
        check(active);authorize()
        raise Blocked('inventory_unavailable') from e
    check(active);authorize()
    if target_fields(s)!=current['target']: raise Blocked('target_changed')
    if s['limited']: raise Blocked('inventory_incomplete')
    return s


def stop(store,current,reason,active,final=False):
    j=dict(current,status='final_blocked' if final else 'blocked',reason=reason,pending=None)
    store.save(j,current,active)
    return j


def advance(store,current,row,state,outcome,active):
    receipt=dict(index=len(current['done']),control=row,state=state,outcome=outcome)
    j=dict(current,done=current['done']+[receipt],status='ready',reason='',pending=None)
    store.save(j,current,active)
    return j


def run(store,expected,active,authorize,notify=lambda _:None,inspect=app.inspect,act=app.apply):
    current=require(store,expected,active,authorize,('ready',))
    program=current['recipe']
    while len(current['done'])<len(program['steps']):
        index=len(current['done']);item=program['steps'][index]
        notify(f'Inspecting fresh workspace for step {index+1}: {item["name"]}')
        try:
            s=scan(current,active,authorize,inspect)
            row=resolve(s,current['target'],item)
        except Blocked as e:
            return stop(store,current,str(e),active)
        if satisfied(row,item):
            current=advance(store,current,row,row['state'],'already_observed',active)
            continue
        action=dict(id=row['id'],desired=item['desired'])
        # Re-use the strict Stage 21 validator even for a newly revealed control.
        app.plan([action],s)
        check(active);authorize()
        pending=dict(current,status='inflight',reason='reconciliation_required',
                     pending=dict(index=index,control=row))
        store.save(pending,current,active)
        # If interrupted after persisting pending, never retry the action blindly.
        result,state=act(s,action,active)
        check(active);authorize()
        if result=='verified':
            current=advance(store,pending,row,state,'applied',active)
        elif result=='blocked' and state is None:
            return stop(store,pending,'adapter_blocked',active)
        elif result=='uncertain' and state is None:
            j=dict(pending,status='uncertain',reason='adapter_uncertain')
            store.save(j,pending,active);return j
        else: raise ValueError('Unexpected operation receipt; reconciliation required')
    notify('Re-inspecting final workspace state')
    try:
        s=scan(current,active,authorize,inspect);checks=[]
        for item in program['verify']:
            row=resolve(s,current['target'],item)
            if not satisfied(row,item): raise Blocked('final_state_mismatch')
            checks.append(row)
    except Blocked as e:
        return stop(store,current,str(e),active,final=True)
    j=dict(current,status='complete',reason='',checks=checks)
    store.save(j,current,active)
    return j


def reopen(store,expected,active,authorize):
    current=require(store,expected,active,authorize,('blocked','final_blocked'))
    j=dict(current,status='ready',reason='')
    store.save(j,current,active)
    return j


def reconcile(store,expected,active,authorize,inspect=app.inspect):
    """Read-only observation of the exact in-flight control; no input or replay."""
    current=require(store,expected,active,authorize,('inflight','uncertain'))
    pending=current['pending'];item=current['recipe']['steps'][pending['index']]
    try:
        s=scan(current,active,authorize,inspect)
        row=resolve(s,current['target'],item)
    except Blocked as e:
        return current,'Read-only reconciliation blocked: '+str(e)+'. No action repeated.'
    old=pending['control']
    if any(old[k]!=row[k] for k in IDENTITY_KEYS):
        return current,'Original runtime control identity changed. No action repeated.'
    if not satisfied(row,item):
        return current,'Requested state not observed. Inspect and approve a new recipe; no action repeated.'
    j=advance(store,current,old,row['state'],'reconciled',active)
    return j,'Requested state observed on the original control; cause not established. Approve resume separately.'


def report(j):
    if j is None: return 'No saved application project recipe.'
    validate_journal(j);p=j['recipe']
    lines=[j['target']['path'],'Project: '+p['goal'],
           'Status: '+j['status']+(' | '+j['reason'] if j['reason'] else ''),
           f"Accounted for {len(j['done'])}/{len(p['steps'])} steps."]
    for r in j['done']:
        lines.append(f"{r['index']+1}. {r['control']['name']}: {r['outcome']} -> {r['state']}")
    if j['pending']:
        lines.append('Pending: '+j['pending']['control']['name']+'; use reconcile application project. Never replay blindly.')
    elif j['status'] in ('blocked','final_blocked'):
        lines.append('Correct the visible workspace if appropriate, then explicitly approve resume. No automatic retry.')
    elif j['status']=='complete':
        lines.append('All separately specified final checks observed in a fresh inventory:')
        lines.extend(r['name']+' = '+r['state'] for r in j['checks'])
        lines.append('View-state evidence only; file output or broader project success not established.')
    else:
        lines.append('Resume requires separate owner approval and the same exact window/process.')
    return '\n'.join(lines)
