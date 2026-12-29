"""Private local game policies. No game hooks, network or driver installation."""
import copy,hashlib,json,os,re,subprocess,sys,tempfile,time
from pathlib import Path
from desktopExperience import scope_key,protect,unprotect,ExperienceStore
from desktopGameAI import capture_client,same_aspect
from desktopPlayer2 import Player2Error,check,target_path,next_slot,next_managed_slot
from desktopTaskPolicy import safe_file

STATES=('approach','attack','defend','halt')
MODES=('versus','coop')

def local_identity(mode,slot):
    if mode not in MODES or type(slot) is not int or slot not in (2,3,4):
        raise ValueError('Select versus or coop and XInput slot 2-4')
    return mode,slot

def local_states(names):
    if (not isinstance(names,(list,tuple)) or not 2<=len(names)<=6
        or any(not isinstance(s,str) or not re.fullmatch('[a-z][a-z0-9_]{0,23}',s)
               or s=='halt' for s in names) or len(set(names))!=len(names)):
        raise ValueError('Use 2-6 unique state names (letters/digits/underscore), excluding halt')
    return tuple(names)+('halt',)

def profile_states(p):
    return local_states([s for s in p['states'] if s!='halt']) if p['version']==3 else STATES

SIZE=(16,10); N=SIZE[0]*SIZE[1]*3
LIMIT=65536; MAX_SECONDS=90; MAX_ACTIONS=48
ZERO=(0,0,0,0,0,0,0)
BUTTONS={'UP':1,'DOWN':2,'LEFT':4,'RIGHT':8,'LB':256,'RB':512,
         'A':4096,'B':8192,'X':16384,'Y':32768}
STICKS={'LSLEFT':(-24000,0),'LSRIGHT':(24000,0),'LSUP':(0,24000),'LSDOWN':(0,-24000)}
RSTICKS={'RS'+k[2:]:v for k,v in STICKS.items()}
ALLOWED=set(BUTTONS)|set(STICKS)|set(RSTICKS)|{'LT','RT'}
ENDINGS=('time_limit','action_limit','halt','unknown','policy_unavailable')

def command(key):
    return {'configure local combat':'configure','configure player 2 combat':'configure',
            'play local match':'play','autonomous player 2':'play','join local match':'play',
            'join the game and play me as player 2':'play','join the game and play me as player two':'play',
            'forget combat profile':'forget',
            'configure local multiplayer':'configure_versus','configure local versus':'configure_versus',
            'configure local co op':'configure_coop','configure local coop':'configure_coop',
            'play local multiplayer':'play_versus','play local versus':'play_versus',
            'join local multiplayer':'play_versus','join local versus':'play_versus',
            'play against me':'play_versus','join me in a local match':'play_versus',
            'join local game':'play_choose','play as next available player':'play_choose',
            'join as next available player':'play_choose','play with me':'play_choose',
            'play local co op':'play_coop','play local coop':'play_coop',
            'join local co op':'play_coop','join local coop':'play_coop',
            'forget local versus profile':'forget_versus','forget local co op profile':'forget_coop',
            'forget local coop profile':'forget_coop'}.get(key)

def region(r):
    if (not isinstance(r,list) or len(r)!=4 or any(type(x) is not int for x in r)
        or not 0<=r[0]<r[2]<=100 or not 0<=r[1]<r[3]<=100
        or r[2]-r[0]<10 or r[3]-r[1]<10):
        raise ValueError('Region: left,top,right,bottom percentages, minimum width and height 10')
    return r

def parse_region(text):
    return region([int(v.strip()) for v in text.split(',')])

def checked_actions(actions):
    if not isinstance(actions,list) or not 1<=len(actions)<=2: raise ValueError('One or two alternatives')
    for seq in actions:
        if not isinstance(seq,list) or not 1<=len(seq)<=3: raise ValueError('One to three steps')
        for step in seq:
            if not isinstance(step,dict) or set(step)!={'keys','ms'}: raise ValueError('Wrong step')
            keys=step['keys']; ms=step['ms']
            if (not isinstance(keys,list) or not 1<=len(keys)<=3 or
                any(not isinstance(k,str) or k not in ALLOWED for k in keys) or len(set(keys))!=len(keys)
                or len(set(keys)&set(STICKS))>1 or len(set(keys)&set(RSTICKS))>1 or {'UP','DOWN'}<=set(keys) or {'LEFT','RIGHT'}<=set(keys)
                or type(ms) is not int or not 80<=ms<=300):
                raise ValueError('Invalid keys or duration (80-300 ms)')
    if len(actions)==2 and actions[0]==actions[1]: raise ValueError('Alternatives must differ')
    return actions

def parse_actions(text):
    if not isinstance(text,str) or len(text)>400: raise ValueError('Invalid action text')
    rows=[]
    for alt in text.upper().split(';'):
        seq=[]
        for pulse in alt.split(','):
            keys,sep,ms=pulse.partition('@')
            if not sep: raise ValueError('Use KEY+KEY@milliseconds')
            seq.append(dict(keys=[k.strip() for k in keys.split('+')],ms=int(ms)))
        rows.append(seq)
    return checked_actions(rows)

def action_text(seq):
    return ', '.join('+'.join(s['keys'])+'@'+str(s['ms']) for s in seq)

def pad_state(step):
    keys=step['keys']; mask=sum(BUTTONS[k] for k in keys if k in BUTTONS)
    lx,ly=next((STICKS[k] for k in keys if k in STICKS),(0,0))
    rx,ry=next((RSTICKS[k] for k in keys if k in RSTICKS),(0,0))
    return (mask,lx,ly,rx,ry,255 if 'LT' in keys else 0,255 if 'RT' in keys else 0)

def contrast(raw):
    return max(max(raw[i::3])-min(raw[i::3]) for i in range(3))

def features(image,regions):
    from PIL import Image
    w,h=image.size
    if not 160<=w<=4096 or not 90<=h<=4096: raise ValueError('Use a game-client screenshot')
    out={'size':[w,h]}
    for name in ('hud','cue'):
        box=tuple(v*d//100 for v,d in zip(regions[name],(w,h,w,h)))
        pixels=image.crop(box).convert('RGB').resize(SIZE,Image.Resampling.BILINEAR).tobytes()
        if contrast(pixels)<24: raise ValueError('Blank or low-contrast region')
        out[name]=pixels.hex()
    return out

def score(a,b):
    return sum(abs(x-y) for x,y in zip(bytes.fromhex(a),bytes.fromhex(b)))/(255*N)

def checked_feature(f):
    if (not isinstance(f,dict) or set(f)!={'size','hud','cue'} or not isinstance(f['size'],list)
        or len(f['size'])!=2 or any(type(x) is not int for x in f['size'])
        or not 160<=f['size'][0]<=4096 or not 90<=f['size'][1]<=4096):
        raise ValueError('Invalid feature dimensions')
    for k in ('hud','cue'):
        if not isinstance(f[k],str) or not re.fullmatch(r'[0-9a-f]{'+str(N*2)+'}',f[k]):
            raise ValueError('Invalid feature')
        if contrast(bytes.fromhex(f[k]))<24: raise ValueError('Low contrast')
    return f

def classify(frame,p,exclude=None):
    if frame is None: return None
    checked_feature(frame)
    states=profile_states(p); groups=p['states']; ref=groups[states[0]]['examples'][0]
    if not same_aspect(frame['size'],ref['size']): return None
    def best(field,labels):
        return min(score(frame[field],f[field])
                   for s in labels for i,f in enumerate(groups[s]['examples']) if exclude!=(s,i))
    live=best('hud',states[:-1]); halt=best('hud',('halt',))
    if halt<=.10 and live-halt>=.025: return 'halt'
    if live>.10 or halt-live<.025: return None
    ranked=sorted((best('cue',(s,)),s) for s in states)
    d,s=ranked[0]
    if d>.10 or ranked[1][0]-d<.025: return None
    return s

def validate(p):
    if not isinstance(p,dict) or type(p.get('version')) is not int or p['version'] not in (2,3):
        raise ValueError('Invalid combat profile')
    fields={'version','regions','states'}
    if p['version']==3: fields|={'mode','slot'}
    if set(p)!=fields: raise ValueError('Invalid combat profile fields')
    if p['version']==3: local_identity(p['mode'],p['slot'])
    if not isinstance(p['regions'],dict) or set(p['regions'])!={'hud','cue'}: raise ValueError('Two regions required')
    for r in p['regions'].values(): region(r)
    if not isinstance(p['states'],dict): raise ValueError('State map required')
    states=profile_states(p)
    if set(p['states'])!=set(states): raise ValueError('Missing or unexpected state')
    allrows=[]
    for s in states:
        row=p['states'][s]
        if not isinstance(row,dict) or set(row)!={'examples','actions','ratings'}: raise ValueError('Invalid state')
        examples=row['examples']
        if not isinstance(examples,list) or not 2<=len(examples)<=3: raise ValueError('2-3 examples per state')
        allrows.extend(checked_feature(f) for f in examples)
        if s=='halt':
            if row['actions']!=[] or row['ratings']!=[]: raise ValueError('Halt cannot send inputs')
        else:
            checked_actions(row['actions']); rates=row['ratings']
            if (not isinstance(rates,list) or len(rates)!=len(row['actions']) or any(
                not isinstance(r,list) or len(r)!=2 or any(type(x) is not int or not 0<=x<=1000 for x in r) for r in rates)):
                raise ValueError('Invalid ratings')
    if len({(f['hud'],f['cue']) for f in allrows})!=len(allrows): raise ValueError('Use distinct screenshots')
    if any(not same_aspect(f['size'],allrows[0]['size']) for f in allrows): raise ValueError('Aspect ratio mismatch')
    for s in states:
        for i,f in enumerate(p['states'][s]['examples']):
            if classify(f,p,(s,i))!=s: raise ValueError('Calibration ambiguous for '+s+'; adjust regions or examples')
    return p

def build_profile(paths,mappings,regions,active,identity=None):
    from PIL import Image
    result={'version':2,'regions':regions,'states':{}}
    states=STATES
    if identity is not None:
        mode,slot=local_identity(*identity)
        states=local_states([s for s in paths if s!='halt'])
        result.update(version=3,mode=mode,slot=slot)
    if set(paths)!=set(states) or set(mappings)!=set(states[:-1]):
        raise ValueError('Calibration does not match states')
    for s in states:
        check(active); examples=[]
        for path in paths[s]:
            check(active); p=safe_file(path,{'.png','.jpg','.jpeg'})
            if not 0<p.stat().st_size<=20*1024*1024: raise ValueError('Screenshot size limit')
            with Image.open(p) as image:
                if image.format not in ('PNG','JPEG') or getattr(image,'n_frames',1)!=1: raise ValueError('Still PNG or JPEG required')
                examples.append(features(image,regions))
        acts=[] if s=='halt' else checked_actions(mappings[s])
        result['states'][s]=dict(examples=examples,actions=acts,ratings=[[0,0] for _ in acts])
    check(active); return validate(result)

def choose(p,s):
    ratings=p['states'][s]['ratings']
    if not ratings or all(g==0 and b>=2 for g,b in ratings): return None
    for i,r in enumerate(ratings):
        if sum(r)==0: return i
    return max(range(len(ratings)),key=lambda i:(ratings[i][0]+1)/(sum(ratings[i])+2))

def feedback(p,reviews):
    result=copy.deepcopy(validate(p)); seen=set()
    for state,index,value in reviews:
        if state not in profile_states(p)[:-1] or type(index) is not int or not 0<=index<len(p['states'][state]['actions']) or value not in ('good','bad') or (state,index) in seen:
            raise ValueError('Invalid reviewed action')
        seen.add((state,index)); r=result['states'][state]['ratings'][index]; j=int(value=='bad')
        r[j]=min(1000,r[j]+1)
    return validate(result)

class CombatStore:
    safe_path=ExperienceStore.safe_path
    def __init__(self,folder,scope,seal=protect,unseal=unprotect,identity=None):
        if not re.fullmatch('[0-9a-f]{64}',scope): raise ValueError('Invalid scope')
        self.path=Path(folder)/('combat-profile-'+scope+'.dpapi')
        self.scope=('combat-profile:'+scope).encode()
        self.seal,self.unseal=seal,unseal
        self.identity=local_identity(*identity) if identity is not None else None
    def bound(self,p):
        validate(p)
        actual=(p['mode'],p['slot']) if p['version']==3 else None
        if actual!=self.identity: raise ValueError('Profile belongs to another mode or controller slot')
        return p
    def load(self):
        self.safe_path()
        if not self.path.exists(): return None
        with self.path.open('rb') as f: raw=f.read(LIMIT+1)
        if len(raw)>LIMIT: raise ValueError('Profile size limit')
        plain=self.unseal(raw,self.scope)
        if len(plain)>LIMIT: raise ValueError('Profile size limit')
        return self.bound(json.loads(plain))
    def save(self,p,expected,active):
        check(active)
        if self.load()!=expected: raise ValueError('Combat profile changed')
        raw=self.seal(json.dumps(self.bound(p),separators=(',',':')).encode(),self.scope)
        if len(raw)>LIMIT: raise ValueError('Profile size limit')
        self.path.parent.mkdir(parents=True,exist_ok=True); self.safe_path()
        fd,name=tempfile.mkstemp(prefix='combat-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(raw); f.flush(); os.fsync(f.fileno())
            check(active); os.replace(name,self.path)
        finally: Path(name).unlink(missing_ok=True)
    def forget(self,active):
        check(active); self.safe_path(); self.path.unlink(missing_ok=True)

def combat_store(api,owner,device,game,identity=None):
    key=scope_key(api,owner,device)+'|'+target_path(game)
    if identity is not None:
        mode,slot=local_identity(*identity)
        key+='|local-v3|'+mode+'|'+str(slot)
    scope=hashlib.sha256(key.encode()).hexdigest()
    return CombatStore(Path(os.environ['LOCALAPPDATA'])/'Athena',scope,identity=identity)

def policy(p,target,guard,pulse,seconds,clock,sleep,capture=None):
    validate(p)
    if type(seconds) is not int or not 15<=seconds<=MAX_SECONDS: raise ValueError('15-90 seconds')
    capture=capture or (lambda target:capture_client(target,lambda im:features(im,p['regions'])))
    end=clock()+seconds; unknown_since=None; previous=None; stable=0; rows=[]; observations=0
    reason='time_limit'
    while clock()<end and len(rows)<MAX_ACTIONS:
        if guard()!=ZERO: raise Player2Error('Controller not neutral')
        start=clock(); frame=capture(target)
        if guard()!=ZERO: raise Player2Error('Controller not neutral after capture')
        now=clock()
        if now>=end: break
        state=classify(frame,p) if now-start<=.65 else None
        observations+=1
        if state=='halt': reason='halt'; break
        if state is None:
            unknown_since=now if unknown_since is None else unknown_since
            if now-unknown_since>=2: reason='unknown'; break
        else: unknown_since=None
        stable=stable+1 if state==previous else 1; previous=state
        if state is not None and stable>=2:
            i=choose(p,state)
            if i is None: reason='policy_unavailable'; break
            seq=p['states'][state]['actions'][i]
            if now+sum(s['ms']/1000+.16 for s in seq)+.6>=end: break
            for step in seq:
                pulse(pad_state(step),step['ms']/1000)
                until=clock()+.08
                while clock()<until:
                    if guard()!=ZERO: raise Player2Error('Controller not neutral between steps')
                    sleep(.02)
            rows.append(dict(state=state,action=i))
            previous=None; stable=0
        sleep(.12)
    if len(rows)>=MAX_ACTIONS: reason='action_limit'
    return dict(reason=reason,observations=observations,decisions=rows)

def verify_receipt(r,p):
    if (not isinstance(r,dict) or set(r)!={'status','slot','verified_pulses','reason','observations','decisions'}
        or r['status']!='completed' or type(r['slot']) is not int or not 1<=r['slot']<=4 or
        r['reason'] not in ENDINGS or type(r['observations']) is not int or not 0<=r['observations']<=1000
        or not isinstance(r['decisions'],list) or len(r['decisions'])>MAX_ACTIONS):
        raise Player2Error('Invalid combat receipt')
    if p['version']==3 and r['slot']!=p['slot']: raise Player2Error('Wrong calibrated slot')
    pulses=1
    for row in r['decisions']:
        if not isinstance(row,dict) or set(row)!={'state','action'}: raise Player2Error('Invalid decision')
        s,i=row['state'],row['action']
        if s not in profile_states(p)[:-1] or type(i) is not int or not 0<=i<len(p['states'][s]['actions']): raise Player2Error('Unapproved action')
        pulses+=len(p['states'][s]['actions'][i])
    if len(r['decisions'])*2>r['observations'] or type(r['verified_pulses']) is not int or r['verified_pulses']!=pulses:
        raise Player2Error('Wrong pulse count')
    return r

def run_combat(game,active,p,seconds):
    game=target_path(game); validate(p); check(active)
    if type(seconds) is not int or not 15<=seconds<=MAX_SECONDS: raise ValueError('15-90 seconds')
    payload=json.dumps(dict(profile=p,seconds=seconds),separators=(',',':')).encode()+b'\n'
    if len(payload)>LIMIT: raise ValueError('Profile size limit')
    interpreter=Path(sys.executable)
    if interpreter.name.lower()=='pythonw.exe': interpreter=interpreter.with_name('python.exe')
    script=Path(__file__).resolve().parent/'scripts'/'player2CombatBridge.py'
    if not interpreter.is_file(): raise Player2Error('Console Python unavailable')
    with tempfile.TemporaryFile() as output:
        child=subprocess.Popen([str(interpreter),str(script),game],stdin=subprocess.PIPE,stdout=output,
            stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        try:
            check(active); child.stdin.write(payload); child.stdin.flush()
            deadline=time.monotonic()+seconds+50
            while child.poll() is None:
                check(active)
                if time.monotonic()>=deadline: raise Player2Error('Combat adapter timed out')
                time.sleep(.05)
            check(active); output.seek(0); raw=output.read(8193)
            if child.returncode or len(raw)>8192: raise Player2Error('Combat adapter failed')
            r=json.loads(raw)
            if isinstance(r,dict) and r.get('status')=='failed' and isinstance(r.get('reason'),str):
                return dict(status='failed',reason=r['reason'][:300])
            return verify_receipt(r,p)
        finally:
            child.stdin.close()
            if child.poll() is None:
                try: child.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    child.kill(); child.wait(timeout=5)

def emergency_key():
    import ctypes as c
    get=c.windll.user32.GetAsyncKeyState
    get.argtypes=[c.c_int]; get.restype=c.c_short
    return all(get(k)&0x8000 for k in (0x11,0x12,0x10,0x79))

def match_session(game,p,seconds,active,foreground,read,make,confirm,emergency,
                  clock=time.monotonic,sleep=time.sleep,capture=None,
                  strict_snapshot=None,policy_runner=policy,receipt_validator=verify_receipt):
    validate(p)
    if type(seconds) is not int or not 15<=seconds<=MAX_SECONDS: raise ValueError('15-90 seconds')
    def allowed():
        check(active)
        if emergency(): raise Player2Error('Emergency stop')
    def pause(): sleep(.025)
    until=clock()+12; target=None
    while clock()<until:
        allowed(); now=foreground()
        if now and now[0]==game:
            if strict_snapshot is not None and tuple(strict_snapshot['target'])!=now:
                raise Player2Error('Approved game window or process changed; inspect again')
            target=now; break
        pause()
    if target is None: raise Player2Error('Approved game did not become foreground')
    def focus():
        allowed()
        if foreground()!=target: raise Player2Error('Game focus or process identity changed')
    focus(); before=set(read())
    if strict_snapshot is not None and before!=set(strict_snapshot['slots']):
        raise Player2Error('Approved controller inventory changed; inspect again')
    expected=next_managed_slot(before) if strict_snapshot is not None else next_slot(before)
    if p['version']==3 and expected!=p['slot']:
        raise Player2Error('Controller count changed; select calibration for next available slot')
    focus(); pad=make(); new=None
    try:
        pad.neutral(); until=clock()+5
        while clock()<until:
            focus(); states=read(); keys=set(states)
            if not before<=keys or len(keys-before)>1: raise Player2Error('Controller topology changed')
            if len(keys-before)==1:
                new=next(iter(keys-before))
                if new!=expected: raise Player2Error('Virtual controller is not in the next available slot')
                if states[new]!=ZERO: raise Player2Error('New controller is not neutral')
                break
            pause()
        if new is None: raise Player2Error('Virtual controller was not detected')
        def guard():
            focus(); states=read()
            if set(states)!=before|{new}: raise Player2Error('Controller topology changed')
            return states[new]
        def neutral():
            until=clock()+.4
            while clock()<until:
                if guard()==ZERO: return
                pause()
            raise Player2Error('Neutral state not observed')
        pulses=0; deadline=None
        def pulse(state,duration):
            nonlocal pulses
            neutral()
            if guard()!=ZERO: raise Player2Error('Controller not neutral before input')
            seen=False
            if deadline is not None and clock()+duration>=deadline: raise Player2Error('Approved session time elapsed')
            try:
                pad.apply_state(state); until=clock()+duration
                while clock()<until:
                    actual=guard()
                    if deadline is not None and clock()>=deadline: raise Player2Error('Approved session time elapsed')
                    if actual==state: seen=True
                    elif actual!=ZERO: raise Player2Error('Unexpected controller state')
                    pause()
            finally: pad.neutral()
            neutral()
            if not seen: raise Player2Error('Expected controller state not observed')
            pulses+=1
        def wait_confirmation(message):
            until=clock()+25; released=False
            while clock()<until:
                if guard()!=ZERO: raise Player2Error('Controller not neutral during confirmation')
                pressed=confirm()
                if not pressed: released=True
                elif released: return
                pause()
            raise Player2Error(message)
        if strict_snapshot is not None:
            # First fresh chord explicitly permits the single join/calibration pulse.
            wait_confirmation('Owner did not confirm offline join screen; no join input sent')
        pulse((BUTTONS['A'],0,0,0,0,0,0),.16)
        # In strict mode the first chord must be released before a second is accepted.
        wait_confirmation('Owner did not confirm assigned player mapping and local arena')
        deadline=clock()+seconds
        result=policy_runner(p,target,guard,pulse,seconds,clock,sleep,capture)
        result.update(status='completed',slot=new,verified_pulses=pulses)
    finally:
        pad.close()
        until=clock()+1.5
        while clock()<until and set(read())!=before: pause()
        if set(read())!=before: raise Player2Error('Controller release not confirmed; check Windows controller list')
    return receipt_validator(result,p)
