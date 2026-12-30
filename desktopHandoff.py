"""Owner-authenticated task handoff client; no remote arbitrary execution."""
import re
import secrets
from desktopAccount import PATTERN
from desktopWorkflows import controller_slots

KINDS={
    'application_readiness':'Check installed application',
    'application_launch':'Launch exact installed application',
    'controller_readiness':'Inspect connected controllers',
    'blender_plan':'Prepare Blender workflow',
    'repair_plan':'Prepare application repair',
    'mods_plan':'Prepare mod installation',
    'player2_plan':'Prepare Player 2 workflow',
    'adaptive_gameplay':'Open adaptive Player 2 workflow'
}
VIEW_KINDS={**KINDS,'mobile_game_tracking':'Mobile game session','offline_tournament_plan':'Offline Steam tournament preparation'}
PLANS={'blender_plan':'blender','repair_plan':'repair',
       'mods_plan':'mods','player2_plan':'player2'}
STATES={'queued','claimed','completed','handed_off','failed','declined','canceled','expired'}


def handoff_command(key):
    return {'task devices':'devices','send device task':'create',
            'device task status':'list','receive device task':'receive',
            'cancel device task':'cancel'}.get(key)


def ident(v):
    return isinstance(v,str) and re.fullmatch(r'[a-f0-9]{24}',v) is not None


def current_device(token):
    if not isinstance(token,str) or not re.fullmatch(PATTERN,token):
        raise PermissionError('Registered desktop required')
    return token.split('_',2)[2].split('.')[0]


def check(active):
    if not active():
        raise PermissionError('Canceled')


def task_row(row):
    if (not isinstance(row,dict) or not ident(row.get('id')) or
        not ident(row.get('target')) or row.get('kind') not in VIEW_KINDS or
        row.get('status') not in STATES):
        raise ValueError('Invalid task row')
    name=row.get('app')
    if row['kind'] in ('application_readiness','application_launch','mobile_game_tracking','offline_tournament_plan'):
        if not isinstance(name,str) or not name.isprintable() or not 1<=len(name)<=100:
            raise ValueError('Invalid application label')
    elif name is not None:
        raise ValueError('Unexpected application label')
    if row['kind']=='offline_tournament_plan':
        plan=row.get('tournament')
        if not isinstance(plan,dict) or type(plan.get('player')) is not int or plan!={'platform':'steam','mode':'offline_local_tournament','player':1,'settings':'max_participants_very_hard'}:
            raise ValueError('Invalid tournament plan')
    if row['kind']=='mobile_game_tracking':
        plan,progress=row.get('game'),row.get('progress')
        if not isinstance(plan,dict) or set(plan) not in ({'matches','mode'},{'matches','mode','engine'}) or type(plan.get('matches')) is not int or not 1<=plan['matches']<=20 or plan.get('mode') not in ('ranked','pride_ranked','practice','local','casual'):
            raise ValueError('Invalid game plan')
        builtin='engine' in plan
        if builtin and (plan['engine']!='builtin_practice' or plan['mode']!='practice' or name!='Athena Practice'):
            raise ValueError('Invalid practice engine')
        counters=('requested','reported','wins','losses','draws')
        if not isinstance(progress,dict) or set(progress)!=set(counters)|{'evidence'} or any(type(progress[k]) is not int or progress[k]<0 for k in counters) or progress['requested']!=plan['matches'] or progress['reported']>plan['matches'] or sum(progress[k] for k in ('wins','losses','draws'))!=progress['reported'] or progress['evidence']!=('deterministic_practice_receipt' if builtin else 'owner_reported'):
            raise ValueError('Invalid game progress')
    return row


def call(api,request,oauth,body):
    if not oauth or oauth.startswith('athena_'):
        raise PermissionError('Discord login required')
    value=request(api+'/api/client/tasks',body,oauth)
    if not isinstance(value,dict):
        raise ValueError('Invalid task response')
    if body['action']=='devices':
        rows=value.get('devices')
        if not isinstance(rows,list) or len(rows)>50 or any(
            not isinstance(r,dict) or not ident(r.get('id')) or
            not isinstance(r.get('label'),str) or not r['label'].isprintable() or
            len(r['label'])>48 for r in rows):
            raise ValueError('Invalid device list')
    elif body['action']=='list':
        rows=value.get('tasks')
        if not isinstance(rows,list) or len(rows)>32:
            raise ValueError('Invalid task list')
        for row in rows: task_row(row)
    else:
        row=task_row(value.get('task'))
        if row['id']!=body.get('id',body.get('requestId')):
            raise ValueError('Task ID mismatch')
        if body['action']=='claim':
            if row['status']!='claimed' or not isinstance(value.get('claim'),str) or not re.fullmatch(r'[a-f0-9]{64}',value['claim']):
                raise ValueError('Invalid claim receipt')
    return value


def new_request(target,kind,app):
    if not ident(target) or kind not in KINDS:
        raise ValueError('Invalid task target or kind')
    if kind in ('application_readiness','application_launch'):
        if not isinstance(app,str) or not app.strip() or len(app)>100 or not app.isprintable():
            raise ValueError('Invalid application label')
        app=app.strip()
    elif app is not None:
        raise ValueError('Unexpected application label')
    return {'action':'create','requestId':secrets.token_hex(12),'target':target,
            'kind':kind,'app':app,'consent':True}


def label(row):
    task_row(row)
    return VIEW_KINDS[row['kind']]+(' - '+row['app'] if row.get('app') else '')


def summary(row):
    text=label(row)+' | '+row['status']+' | '+row['id'][:8]
    if row['kind']=='mobile_game_tracking':
        p=row['progress']
        text+=' | '+str(p['reported'])+'/'+str(p['requested'])+' | W '+str(p['wins'])+' L '+str(p['losses'])+' D '+str(p['draws'])+' | '+p['evidence']
    if row['kind']=='offline_tournament_plan':
        text+=' | Player 1, offline tournament, maximum participants, Very Hard | preparation only'
    outcome=row.get('outcome')
    if isinstance(outcome,dict):
        status=outcome.get('status')
        if status in ('found','not_verified','handoff_ready','failed','launch_requested'):
            text+=' | '+status
        elif status=='observed':
            count=outcome.get('count')
            text+=' | controllers: '+(str(count) if type(count) is int and 0<=count<=4 else 'unavailable')
    return text


def readiness(row,discovery,active,slots=controller_slots):
    check(active)
    task_row(row)
    if row['kind']=='mobile_game_tracking':
        raise PermissionError('Game session requires authenticated Android approval')
    if row['kind']=='application_readiness':
        kind,_,_=discovery(row['app'])
        outcome={'status':'found' if kind in ('exe','steam','app') else 'not_verified'}
    elif row['kind']=='controller_readiness':
        found=slots()
        outcome={'status':'observed','count':None if found is None else len(found)}
    else:
        outcome={'status':'handoff_ready'}
    check(active)
    return outcome


def execute_claim(api,request,oauth,device,row,discovery,active,slots=controller_slots,launch=None):
    check(active)
    task_row(row)
    if row['kind']=='mobile_game_tracking':
        raise PermissionError('Game session requires authenticated Android approval')
    if current_device(device)!=row['target'] or row['status']!='queued':
        raise PermissionError('Task not addressed to this device')
    value=call(api,request,oauth,{'action':'claim','id':row['id'],
        'deviceToken':device,'consent':True})
    claimed=value['task']
    if any(claimed[k]!=row[k] for k in ('id','target','kind','app')):
        raise ValueError('Claimed task changed')
    if row['kind']=='offline_tournament_plan' and claimed.get('tournament')!=row.get('tournament'):
        raise ValueError('Claimed tournament plan changed')
    try:
        if claimed['kind'] in ('application_launch','offline_tournament_plan'):
            if launch is None:
                raise PermissionError('Launch not authorized')
            result=discovery(claimed['app'])
            check(active)
            if result[0] in (('steam',) if claimed['kind']=='offline_tournament_plan' else ('exe','steam','app')):
                launch(result)
                outcome={'status':'launch_requested'}
            else:
                outcome={'status':'not_verified'}
        else:
            outcome=readiness(claimed,discovery,active,slots)
    except PermissionError:
        raise
    except Exception:
        check(active)
        outcome={'status':'failed'}
    check(active)
    receipt=call(api,request,oauth,{'action':'finish','id':row['id'],
        'deviceToken':device,'claim':value['claim'],'outcome':outcome})['task']
    expected={'failed':'failed','handoff_ready':'handed_off'}.get(outcome['status'],'completed')
    if receipt['status']!=expected or receipt.get('outcome')!=outcome or any(
        receipt[k]!=row[k] for k in ('id','target','kind','app')):
        raise ValueError('Unexpected task receipt')
    check(active)
    return receipt
def mobile_launch_intent(text):
    m=re.fullmatch(r"(?:hey +)?(?:athena[, ]+)?(?:open|start|launch) (.{1,100}?) on (?:my )?(phone|mobile|android|tablet)[.!]?",text.strip(),re.I)
    if not m:
        return None
    app=m.group(1).strip()
    if not re.fullmatch(r"[\w][\w ._:+()!&'-]{0,99}",app):
        return ''
    return app

def mobile_target(rows):
    found=[r for r in rows if r.get('platform')=='android' and r.get('profile')=='mobile']
    if len(found)!=1:
        raise ValueError('No unique Android phone. Use Send device task to select a device.')
    return found[0]

def mobile_game_intent(text):
    # Route only the bounded backend command grammar; not a general ability to play games.
    return bool(re.fullmatch(r'(?:athena[, ]+)?(?:(?:(?:open|start|launch) and )?(?:play|track|prepare) (?:\d{1,3}|[a-z]+) (?:(?:pride ranked|ranked|practice|local|casual) )?match(?:es)? (?:of|in) .{1,100}? on .{1,48}|game status|cancel device task [a-f0-9]{24})[.!]?',text.strip(),re.I))


def tournament_intent(text):
    return bool(re.fullmatch(r'(?:athena[, ]+)?(?:start|open|launch) .{1,100}? (?:on|from) steam(?:,? on (?:my |the )?(?:desktop|pc|computer|laptop))?(?:\s+and\s+|[.,;]\s*)(?:a )?play (?:a )?local tournament,? offline(?: by yourself)? as player (?:one|1)[.!]?\s*max(?:imum)? participants and very hard (?:cpu )?difficulty[.!]?',text.strip(),re.I))

def manuscript_intent(text):
    return bool(re.fullmatch(r'(?:athena[, ]+)?(?:open|start|launch) (?:the )?Yazar(?: app)? on (?:my |the )?(?:phone|mobile phone|android phone|tablet)\s*[,.;]\s*(?:and )?(?:read|review|analyze)\b.{1,550}',text.strip(),re.I))
