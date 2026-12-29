"""Stage 2AH20: local-only, owner-approved visual gaming sessions.

No game memory, network, hooks, online automation or driver installation.
XInput slot numbers are not verified in-game player identities.
"""
import copy,hashlib,importlib.util,json,os,re,subprocess,sys,tempfile,time
from pathlib import Path
import desktopCombat as combat
import desktopGameLive as live
from desktopExperience import ExperienceStore,scope_key,protect,unprotect
from desktopGameAI import capture_client
from desktopPlayer2 import Player2Error,check,target_path,foreground_target,xinput_reader,next_managed_slot

LIMIT=131072
MAX_COUNT=1000
BLOCKED={'python.exe','pythonw.exe','cmd.exe','powershell.exe','pwsh.exe','explorer.exe',
         'chrome.exe','msedge.exe','firefox.exe','discord.exe','steam.exe','taskmgr.exe',
         'consent.exe','credentialuibroker.exe','logonui.exe','winlogon.exe'}
ENDINGS=set(combat.ENDINGS)|{'transition_unknown'}
COMMANDS={
    'detect local game':'inspect','inspect game controllers':'inspect',
    'observe local game':'probe','test gameplay recognition':'probe',
    'calibrate live local game':'live_calibrate','capture gameplay calibration':'live_calibrate',
    'diagnose gameplay recognition':'audit','audit local game recognition':'audit',
    'play tactical local game':'play',
    'configure adaptive local game':'configure','calibrate adaptive local game':'calibrate',
    'recalibrate adaptive local game':'calibrate','configure gameplay goals':'configure',
    'join adaptive local game':'play','play adaptive local game':'play',
    'join me in the game':'play','join my local game':'play',
    'join the game':'play','join game':'play','join me':'play','join local game':'play',
    'play with me':'play','play as next available player':'play','join as next available player':'play',
    'join the game and play me as player 2':'play','join the game and play me as player two':'play',
    'play against me':'play','join me in a local match':'play',
    'play as player 2':'play','join as player 2':'play','join me as player 2':'play',
    'play as player two':'play','join as player two':'play','join me as player two':'play',
    'gameplay learning report':'report','forget gameplay learning':'forget',
}
def command(key): return COMMANDS.get(key)

def approved_target(t):
    if not isinstance(t,(tuple,list)) or len(t)!=4 or not isinstance(t[0],str) or any(type(v) is not int or v<=0 for v in t[1:]):
        raise Player2Error('No stable foreground game window')
    game=target_path(t[0])
    if Path(game).name.lower() in BLOCKED: raise Player2Error('Select a running local game, not a shell, browser or launcher')
    return (game,*t[1:])

def snapshot(t,slots,adapter):
    t=approved_target(t)
    if (not isinstance(slots,list) or slots!=sorted(set(slots)) or
        any(type(v) is not int or not 1<=v<=4 for v in slots) or type(adapter) is not bool):
        raise ValueError('Invalid controller inventory')
    try: available=next_managed_slot(slots)
    except Player2Error: available=None
    return dict(target=list(t),slots=slots,next=available,adapter=adapter)

def validate_snapshot(s):
    if not isinstance(s,dict) or set(s)!={'target','slots','next','adapter'} or snapshot(s['target'],s['slots'],s['adapter'])!=s:
        raise ValueError('Invalid game inspection')
    return s

def detect(active,foreground=foreground_target,reader=None,adapter=None,
           clock=time.monotonic,sleep=time.sleep):
    # Owner has five seconds to switch. Require a stable window AND slot set.
    until=clock()+5
    while clock()<until: check(active);sleep(.05)
    read=reader or xinput_reader(detailed=True)
    until=clock()+5; prior=None; stable=0
    while clock()<until:
        check(active)
        try:
            t=approved_target(foreground()); slots=sorted(read())
            if approved_target(foreground())!=t: raise Player2Error('Foreground changed')
            now=(t,slots)
        except (Player2Error,ValueError,OSError):
            now=None
        stable=stable+1 if now is not None and now==prior else 1
        prior=now
        if now is not None and stable>=4:
            present=bool(importlib.util.find_spec('vgamepad')) if adapter is None else bool(adapter())
            check(active)
            return snapshot(t,slots,present)
        sleep(.20)
    raise Player2Error('No stable game/controller inventory. Switch to the local game and retry.')

def profile_id(p):
    combat.validate(p)
    if p['version']!=3: raise ValueError('Configure a slot-specific versus or co-op profile first')
    data=copy.deepcopy(p)
    for r in data['states'].values(): del r['ratings']
    return hashlib.sha256(json.dumps(data,sort_keys=True,separators=(',',':')).encode()).hexdigest()

def new_learning(p,goals=None):
    labels=combat.profile_states(p)[:-1]
    goals=goals if goals is not None else {s:[] for s in labels}
    return validate_learning(dict(version=1,profile=profile_id(p),goals=goals,sessions=0,
        counts={s:[[0]*5 for _ in p['states'][s]['actions']] for s in labels}),p)

def validate_learning(data,p):
    labels=combat.profile_states(p)[:-1]
    if (not isinstance(data,dict) or set(data)!={'version','profile','goals','counts','sessions'} or
        type(data['version']) is not int or data['version']!=1 or data['profile']!=profile_id(p) or
        type(data['sessions']) is not int or not 0<=data['sessions']<=MAX_COUNT or
        not isinstance(data['goals'],dict) or set(data['goals'])!=set(labels) or
        not isinstance(data['counts'],dict) or set(data['counts'])!=set(labels)):
        raise ValueError('Learning does not match this calibration')
    for s in labels:
        goals=data['goals'][s]; counts=data['counts'][s]
        if (not isinstance(goals,list) or len(goals)>3 or any(g not in labels or g==s for g in goals)
            or len(goals)!=len(set(goals))): raise ValueError('Goal must be a different calibrated live state')
        if (not isinstance(counts,list) or len(counts)!=len(p['states'][s]['actions']) or
            any(not isinstance(r,list) or len(r)!=5 or any(type(v) is not int or not 0<=v<=MAX_COUNT for v in r) for r in counts)):
            raise ValueError('Invalid learning counts')
    return data

def with_goals(p,old,goals):
    fresh=new_learning(p,goals)
    if old is None: return fresh
    validate_learning(old,p)
    fresh['sessions']=old['sessions']
    for s in goals:
        # Goal changes invalidate only transition statistics, not owner ratings.
        for i,r in enumerate(old['counts'][s]):
            fresh['counts'][s][i]=list(r) if old['goals'][s]==goals[s] else [0,0,0,*r[3:]]
    return validate_learning(fresh,p)

class LearningStore:
    safe_path=ExperienceStore.safe_path
    def __init__(self,folder,scope,p,seal=protect,unseal=unprotect):
        if not re.fullmatch('[0-9a-f]{64}',scope): raise ValueError('Invalid learning scope')
        self.path=Path(folder)/('game-learning-'+scope+'.dpapi')
        self.scope=('game-learning:'+scope).encode()
        self.p=copy.deepcopy(p);profile_id(p)
        self.seal,self.unseal=seal,unseal
    def load(self):
        self.safe_path()
        if not self.path.exists(): return None
        with self.path.open('rb') as f: raw=f.read(LIMIT+1)
        if len(raw)>LIMIT: raise ValueError('Learning size limit')
        plain=self.unseal(raw,self.scope)
        if len(plain)>LIMIT: raise ValueError('Learning size limit')
        return validate_learning(json.loads(plain),self.p)
    def save(self,data,expected,active):
        check(active)
        if self.load()!=expected: raise ValueError('Learning changed; reload first')
        raw=self.seal(json.dumps(validate_learning(data,self.p),separators=(',',':')).encode(),self.scope)
        if len(raw)>LIMIT: raise ValueError('Learning size limit')
        self.path.parent.mkdir(parents=True,exist_ok=True);self.safe_path()
        fd,name=tempfile.mkstemp(prefix='gaming-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f: f.write(raw);f.flush();os.fsync(f.fileno())
            check(active);self.safe_path();os.replace(name,self.path)
        finally: Path(name).unlink(missing_ok=True)
    def forget(self,active):
        check(active);self.safe_path();self.path.unlink(missing_ok=True)

def learning_store(api,owner,device,game,p):
    key='|'.join((scope_key(api,owner,device),target_path(game),p['mode'],str(p['slot']),profile_id(p)))
    return LearningStore(Path(os.environ['LOCALAPPDATA'])/'Athena',hashlib.sha256(key.encode()).hexdigest(),p)

def choice(p,data,state,local,exclude=()):
    ratings=p['states'][state]['ratings'];rows=local[state]
    candidates=[]
    for i,(g,b) in enumerate(ratings):
        hit,other,unknown,good,bad=rows[i]
        if i in exclude or (g+good==0 and b+bad>=2): continue
        # Owner feedback outranks observed target-state transitions.
        human=(g+good+1)/(g+b+good+bad+2)
        transition=(hit+1)/(hit+other+2)
        evidence=min(hit+other,4)/4
        # Prefer exploring a previously unmeasured approved alternative once.
        unseen=not(g+b+hit+other+unknown+good+bad)
        candidates.append(((int(unseen),.75*human+.25*(evidence*transition+(1-evidence)*.5),-i),i))
    return max(candidates)[1] if candidates else None

def tactical_choice(p,data,state,local,history):
    """Escape repeated, measured stagnation without adding any controls.

    Only a configured transition goal makes an unchanged live label evidence
    of stagnation. Never override the existing owner-rating veto.
    """
    preferred=choice(p,data,state,local)
    if preferred is None or not data['goals'][state] or len(history)<2:
        return preferred
    recent=history[-2:]
    i=recent[0]['action']
    if all(r['state']==state and r['action']==i and r['after']==state
           and r['steps']==len(p['states'][state]['actions'][i]) for r in recent):
        alternative=choice(p,data,state,local,exclude=(i,))
        if alternative is not None:
            return alternative
    return preferred


def transition(data,state,after,steps,full):
    if not data['goals'][state] or after is None or after=='halt' or steps!=full:
        return 2 # unknown/not a measured completed transition
    return 0 if after in data['goals'][state] else 1

def verify_receipt(r,p):
    if (not isinstance(r,dict) or set(r)!={'status','slot','verified_pulses','reason','observations','decisions'} or
        r['status']!='completed' or type(r['slot']) is not int or r['slot']!=p['slot'] or r['reason'] not in ENDINGS or
        type(r['observations']) is not int or not 0<=r['observations']<=1000 or
        not isinstance(r['decisions'],list) or len(r['decisions'])>combat.MAX_ACTIONS):
        raise Player2Error('Invalid managed gameplay receipt')
    labels=combat.profile_states(p)
    pulses=1
    for index,row in enumerate(r['decisions']):
        if not isinstance(row,dict) or set(row)!={'state','action','steps','after'}: raise Player2Error('Invalid decision')
        s,i,n,after=(row[k] for k in ('state','action','steps','after'))
        if (s not in labels[:-1] or type(i) is not int or not 0<=i<len(p['states'][s]['actions']) or
            type(n) is not int or not 1<=n<=len(p['states'][s]['actions'][i]) or (after is not None and after not in labels)):
            raise Player2Error('Unapproved or invalid decision')
        if after in (None,'halt'):
            if index!=len(r['decisions'])-1 or r['reason']!=('halt' if after=='halt' else 'transition_unknown'):
                raise Player2Error('Decision after a terminal visual observation')
        pulses+=n
    if r['reason']=='transition_unknown' and (not r['decisions'] or r['decisions'][-1]['after'] is not None):
        raise Player2Error('Missing terminal unknown observation')
    if type(r['verified_pulses']) is not int or pulses!=r['verified_pulses'] or len(r['decisions'])*2>r['observations']:
        raise Player2Error('Controller receipt mismatch')
    return r

def learn(p,data,receipt,reviews=()):
    validate_learning(data,p);verify_receipt(receipt,p)
    updated=copy.deepcopy(data);counts=updated['counts'];used=set()
    for r in receipt['decisions']:
        s,i,n,after=(r[k] for k in ('state','action','steps','after'))
        used.add((s,i));j=transition(data,s,after,n,len(p['states'][s]['actions'][i]))
        counts[s][i][j]=min(MAX_COUNT,counts[s][i][j]+1)
    seen=set()
    for s,i,value in reviews:
        if type(i) is not int or (s,i) not in used or (s,i) in seen or value not in ('good','bad'): raise ValueError('Review must match one observed action')
        seen.add((s,i));j=3 if value=='good' else 4
        counts[s][i][j]=min(MAX_COUNT,counts[s][i][j]+1)
    updated['sessions']=min(MAX_COUNT,updated['sessions']+1)
    return validate_learning(updated,p)

def summarize(p,data,r=None):
    validate_learning(data,p)
    if r is None:
        lines=['Reviewed sessions: '+str(data['sessions'])]
        for s,rows in data['counts'].items():
            lines.append(s+' | desired transitions: '+(', '.join(data['goals'][s]) or 'not configured'))
            for i,(hit,other,unknown,good,bad) in enumerate(rows):
                lines.append('  '+combat.action_text(p['states'][s]['actions'][i])+': '+str(hit)+' matched / '+str(other)+' other / '+str(unknown)+' unmeasured; '+str(good)+' helpful / '+str(bad)+' unhelpful')
        return '\n'.join(lines)+'\nTransition evidence is not a win, damage or objective score.'
    verify_receipt(r,p);counts=[0,0,0];partial=0
    for row in r['decisions']:
        s,i,n,after=(row[k] for k in ('state','action','steps','after'))
        full=len(p['states'][s]['actions'][i]);partial+=int(n!=full)
        counts[transition(data,s,after,n,full)]+=1
    switches=sum(a['state']==b['state'] and a['action']!=b['action']
                 for a,b in zip(r['decisions'],r['decisions'][1:]))
    coverage=sorted({row['state'] for row in r['decisions']})
    return ('Local session ended: '+r['reason']+' | XInput slot '+str(r['slot'])+' release observed.\n'+
        str(r['observations'])+' observations; '+str(len(r['decisions']))+' decisions; '+str(r['verified_pulses'])+' verified pulses including join.\n'+
        str(counts[0])+' desired transitions, '+str(counts[1])+' other transitions, '+str(counts[2])+' unmeasured; '+str(partial)+' partial sequences.\n'+
        'Tactical states acted on: '+(', '.join(coverage) or 'none')+'; same-state action switches: '+str(switches)+'.\n'
        'No match winner or success claim inferred.')

def adaptive(p,data,target,guard,pulse,seconds,clock,sleep,capture=None):
    combat.validate(p);validate_learning(data,p)
    if type(seconds) is not int or not 15<=seconds<=combat.MAX_SECONDS: raise ValueError('15-90 seconds')
    cap=capture or (lambda t:capture_client(t,lambda im:combat.features(im,p['regions'])))
    end=clock()+seconds; rows=[]; observations=0; local=copy.deepcopy(data['counts'])
    def observe():
        nonlocal observations
        until=min(end-.35,clock()+1.65);previous=None;stable=0
        while clock()<until and observations<1000:
            if guard()!=combat.ZERO: raise Player2Error('Controller not neutral during observation')
            started=clock()
            try: frame=cap(target)
            except (ValueError,OSError): frame=None
            if guard()!=combat.ZERO: raise Player2Error('Controller not neutral after observation')
            observations+=1
            state=combat.classify(frame,p) if frame is not None and clock()-started<=.65 else None
            if state=='halt': return 'halt'
            if clock()>=until: break
            stable=stable+1 if state is not None and state==previous else 1
            previous=state
            if state is not None and stable>=2: return state
            sleep(.11)
        return None
    reason='time_limit'
    while clock()+1<end and len(rows)<combat.MAX_ACTIONS:
        s=observe()
        if s=='halt': reason='halt';break
        if s is None: reason='unknown';break
        i=tactical_choice(p,data,s,local,rows)
        if i is None: reason='policy_unavailable';break
        seq=p['states'][s]['actions'][i]
        n=0;after=s
        # Every additional pulse needs a new stable observation of the original
        # state. Never finish a stale combo after the scene has changed.
        for step in seq:
            if clock()+step['ms']/1000+.55>=end: break
            if guard()!=combat.ZERO: raise Player2Error('Controller not neutral before decision')
            pulse(combat.pad_state(step),step['ms']/1000);n+=1
            until=min(end-.35,clock()+.12)
            while clock()<until:
                if guard()!=combat.ZERO: raise Player2Error('Controller not neutral between decisions')
                sleep(.02)
            after=observe()
            if after!=s: break
        if not n: break
        rows.append(dict(state=s,action=i,steps=n,after=after))
        j=transition(data,s,after,n,len(seq));local[s][i][j]=min(MAX_COUNT,local[s][i][j]+1)
        if after=='halt': reason='halt';break
        if after is None: reason='transition_unknown';break
    if len(rows)>=combat.MAX_ACTIONS and reason=='time_limit': reason='action_limit'
    return dict(reason=reason,observations=observations,decisions=rows)

def session(s,p,data,seconds,active,foreground,read,make,confirm,emergency,clock=time.monotonic,sleep=time.sleep,capture=None):
    validate_snapshot(s);validate_learning(data,p)
    if s['next']!=p['slot'] or not s['adapter']: raise Player2Error('No matching available slot or existing adapter')
    return combat.match_session(s['target'][0],p,seconds,active,foreground,read,make,confirm,emergency,
        clock,sleep,capture,strict_snapshot=s,
        policy_runner=lambda p,t,g,pulse,sec,c,sl,cap:adaptive(p,data,t,g,pulse,sec,c,sl,cap),
        receipt_validator=verify_receipt)

def probe_session(s,p,active,foreground,read,clock=time.monotonic,sleep=time.sleep,capture=None):
    validate_snapshot(s);profile_id(p)
    target=tuple(s['target'])
    until=clock()+12
    while clock()<until:
        check(active)
        now=foreground()
        if now==target: break
        if now and now[0]==target[0]: raise Player2Error('Approved game identity changed')
        sleep(.05)
    else: raise Player2Error('Approved game did not become foreground')
    def guard():
        check(active)
        if foreground()!=target or set(read())!=set(s['slots']):
            raise Player2Error('Game window or controller inventory changed')
    cap=capture or (lambda t:capture_client(t,lambda im:combat.features(im,p['regions'])))
    labels=[];latencies=[]
    for _ in range(5):
        guard();started=clock();frame=cap(target);guard()
        elapsed=clock()-started
        state=combat.classify(frame,p) if frame is not None and elapsed<=.65 else None
        labels.append(state);latencies.append(min(120000,round(elapsed*1000)))
        sleep(.20)
    guard()
    return validate_probe(dict(status='observed',labels=labels,latency_ms=latencies),p)

def validate_probe(r,p):
    labels=combat.profile_states(p)
    if (not isinstance(r,dict) or set(r)!={'status','labels','latency_ms'} or r['status']!='observed' or
        not isinstance(r['labels'],list) or len(r['labels'])!=5 or any(x is not None and x not in labels for x in r['labels']) or
        not isinstance(r['latency_ms'],list) or len(r['latency_ms'])!=5 or
        any(type(x) is not int or not 0<=x<=120000 for x in r['latency_ms'])):
        raise Player2Error('Invalid recognition probe receipt')
    return r

def run_probe(s,p,active):
    validate_snapshot(s);profile_id(p)
    return call_worker(dict(snapshot=s,profile=p,operation='probe'),active,25,lambda r:validate_probe(r,p))

def run_samples(s,regions,count,active):
    validate_snapshot(s);live.checked_regions(regions)
    if type(count) is not int or count not in live.SAMPLE_COUNTS:
        raise ValueError('Choose two or three samples')
    return call_worker(dict(snapshot=s,regions=regions,count=count,operation='samples'),
                       active,12+count*25+8,lambda r:live.validate_samples(r,count))


def run_audit(s,p,active):
    validate_snapshot(s);profile_id(p)
    return call_worker(dict(snapshot=s,profile=p,operation='audit'),active,35,
                       lambda r:live.validate_audit(r,p))


def run(s,p,data,seconds,active):
    validate_snapshot(s);validate_learning(data,p);check(active)
    if s['next']!=p['slot'] or not s['adapter'] or type(seconds) is not int or not 15<=seconds<=90:
        raise Player2Error('Invalid approved session')
    return call_worker(dict(snapshot=s,profile=p,learning=data,seconds=seconds),active,seconds+80,lambda r:verify_receipt(r,p))

def call_worker(request,active,timeout,validate):
    check(active)
    payload=json.dumps(request,separators=(',',':')).encode()+b'\n'
    if len(payload)>LIMIT: raise Player2Error('Managed game request size limit')
    interpreter=Path(sys.executable)
    if interpreter.name.lower()=='pythonw.exe': interpreter=interpreter.with_name('python.exe')
    if not interpreter.is_file(): raise Player2Error('Console Python unavailable')
    script=Path(__file__).resolve().parent/'scripts'/'managedGameBridge.py'
    with tempfile.TemporaryFile() as output:
        child=subprocess.Popen([str(interpreter),str(script)],stdin=subprocess.PIPE,stdout=output,
            stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        try:
            check(active);child.stdin.write(payload);child.stdin.flush()
            until=time.monotonic()+timeout
            while child.poll() is None:
                check(active)
                if time.monotonic()>=until: raise Player2Error('Managed game session timed out')
                time.sleep(.05)
            check(active);output.seek(0);raw=output.read(32769)
            if child.returncode or len(raw)>32768: raise Player2Error('Managed game adapter failed')
            result=json.loads(raw)
            if isinstance(result,dict) and set(result)=={'status','reason'} and result['status']=='failed' and isinstance(result['reason'],str):
                return dict(status='failed',reason=result['reason'][:300])
            return validate(result)
        finally:
            child.stdin.close()
            if child.poll() is None:
                try: child.wait(timeout=3)
                except subprocess.TimeoutExpired: child.kill();child.wait(timeout=5)
