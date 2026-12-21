"""Local, owner-calibrated visual policy and reviewed gameplay memory."""
import copy
import hashlib
import json
import os
import tempfile
from pathlib import Path
from desktopExperience import scope_key, protect, unprotect, ExperienceStore
from desktopPlayer2 import BUTTONS, Player2Error, check, target_path
from desktopTaskPolicy import safe_file

STATES=('attack','defense')
SIZE=(24,14)
N=SIZE[0]*SIZE[1]*3
LIMIT=32768


def game_ai_command(key):
    return {'configure adaptive player 2':'configure',
            'adaptive player 2':'play',
            'adaptive gameplay':'play',
            'forget game profile':'forget'}.get(key)


def parse_buttons(text):
    names=text.upper().replace(',',' ').split()
    if not 1<=len(names)<=2 or len(set(names))!=len(names) or any(
            b not in BUTTONS for b in names):
        raise ValueError('Choose one or two distinct supported buttons')
    return names


def distance(a,b):
    return sum(abs(x-y) for x,y in zip(a,b))/(255*N)


def same_aspect(a,b):
    return abs((a[0]*b[1])/(a[1]*b[0])-1)<=.03


def feature(image):
    from PIL import Image
    w,h=image.size
    if not (160<=w<=4096 and 90<=h<=4096):
        raise ValueError('Unsupported screenshot dimensions')
    vector=list(image.convert('RGB').resize(SIZE,Image.Resampling.BILINEAR).tobytes())
    light=[sum(vector[i:i+3]) for i in range(0,N,3)]
    if max(light)-min(light)<60:
        raise ValueError('Blank or low-contrast frame')
    return {'size':[w,h],'pixels':vector}


def read_example(path):
    from PIL import Image
    p=safe_file(path,{'.png','.jpg','.jpeg'})
    if not 0<p.stat().st_size<=20*1024*1024:
        raise ValueError('Screenshot size limit')
    with Image.open(p) as image:
        if image.format not in ('PNG','JPEG') or getattr(image,'n_frames',1)!=1:
            raise ValueError('Use a still PNG or JPEG')
        return feature(image)


def validate(profile):
    if not isinstance(profile,dict) or set(profile)!={'version','states'} or profile['version']!=1:
        raise ValueError('Invalid game profile')
    states=profile['states']
    if not isinstance(states,dict) or set(states)!=set(STATES):
        raise ValueError('Invalid state labels')
    for row in states.values():
        if not isinstance(row,dict) or set(row)!={'size','pixels','buttons','ratings'}:
            raise ValueError('Invalid state example')
        size,v,buttons,ratings=(row[k] for k in ('size','pixels','buttons','ratings'))
        if (not isinstance(size,list) or len(size)!=2 or
            any(type(x) is not int for x in size) or not
            (160<=size[0]<=4096 and 90<=size[1]<=4096)):
            raise ValueError('Invalid dimensions')
        if (not isinstance(v,list) or len(v)!=N or
            any(type(x) is not int or not 0<=x<=255 for x in v)):
            raise ValueError('Invalid visual features')
        if not isinstance(buttons,list) or not all(isinstance(b,str) for b in buttons):
            raise ValueError('Invalid buttons')
        if parse_buttons(' '.join(buttons))!=buttons:
            raise ValueError('Invalid button mappings')
        if not isinstance(ratings,dict) or set(ratings)!=set(buttons):
            raise ValueError('Invalid ratings')
        for counts in ratings.values():
            if (not isinstance(counts,list) or len(counts)!=2 or
                any(type(x) is not int or not 0<=x<=1000 for x in counts)):
                raise ValueError('Invalid feedback counts')
    a,b=(states[k] for k in STATES)
    if not same_aspect(a['size'],b['size']) or distance(a['pixels'],b['pixels'])<.10:
        raise ValueError('Examples must be distinct and have matching aspect ratios')
    return profile


def build_profile(examples,mappings,active):
    rows={}
    for state in STATES:
        check(active)
        buttons=parse_buttons(mappings[state])
        rows[state]=dict(read_example(examples[state]),buttons=buttons,
                         ratings={b:[0,0] for b in buttons})
    check(active)
    return validate({'version':1,'states':rows})


def classify(frame,profile):
    states=profile['states']
    if not all(same_aspect(frame['size'],states[s]['size']) for s in STATES):
        return None
    scores=sorted((distance(frame['pixels'],states[s]['pixels']),s) for s in STATES)
    best,label=scores[0]
    if best>.09 or scores[1][0]-best<.045:
        return None
    return label


def choose(profile,state):
    row=profile['states'][state]
    ratings=row['ratings']
    for b in row['buttons']:
        if sum(ratings[b])==0:
            return b
    if all(g==0 and bad>=2 for g,bad in ratings.values()):
        return None
    return max(row['buttons'],key=lambda b:(ratings[b][0]+1)/(sum(ratings[b])+2))


def reviewed(profile,decisions,ratings):
    result=copy.deepcopy(validate(profile))
    if len(decisions)!=len(ratings) or len(decisions)>4:
        raise ValueError('Invalid review count')
    for row,rating in zip(decisions,ratings):
        if not isinstance(row,dict) or set(row)!={'state','button'}:
            raise ValueError('Invalid decision')
        state,button=row['state'],row['button']
        if state not in STATES or button not in result['states'][state]['buttons']:
            raise ValueError('Unapproved decision')
        if rating not in ('good','bad','skip'):
            raise ValueError('Invalid review')
        if rating!='skip':
            counts=result['states'][state]['ratings'][button]
            i=0 if rating=='good' else 1
            counts[i]=min(1000,counts[i]+1)
    return validate(result)


class GameStore:
    def __init__(self,folder,scope,seal=protect,unseal=unprotect):
        if len(scope)!=64 or any(c not in '0123456789abcdef' for c in scope):
            raise ValueError('Invalid scope')
        self.path=Path(folder)/('game-profile-'+scope+'.dpapi')
        self.scope=('game-profile:'+scope).encode('ascii')
        self.seal,self.unseal=seal,unseal

    safe_path=ExperienceStore.safe_path

    def load(self):
        self.safe_path()
        if not self.path.exists():
            return None
        with self.path.open('rb') as f:
            raw=f.read(LIMIT+1)
        if len(raw)>LIMIT:
            raise ValueError('Game profile too large')
        plain=self.unseal(raw,self.scope)
        if len(plain)>LIMIT:
            raise ValueError('Game profile too large')
        return validate(json.loads(plain))

    def save(self,profile,expected,active):
        check(active)
        if self.load()!=expected:
            raise ValueError('Game profile changed')
        plain=json.dumps(validate(profile),separators=(',',':')).encode()
        raw=self.seal(plain,self.scope)
        if len(raw)>LIMIT:
            raise ValueError('Game profile too large')
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.safe_path()
        fd,name=tempfile.mkstemp(prefix='game-profile-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
            check(active)
            os.replace(name,self.path)
        finally:
            Path(name).unlink(missing_ok=True)

    def forget(self,active):
        check(active)
        self.safe_path()
        self.path.unlink(missing_ok=True)


def game_store(api,owner,device,game):
    key=hashlib.sha256((scope_key(api,owner,device)+'|'+target_path(game)).encode()).hexdigest()
    return GameStore(Path(os.environ['LOCALAPPDATA'])/'Athena',key)


def prepare_capture():
    import ctypes
    ctypes.windll.user32.SetProcessDPIAware()


def capture_client(target,extract=feature):
    import ctypes as c
    from ctypes import wintypes as w
    from PIL import ImageGrab
    u=c.WinDLL('user32',use_last_error=True)
    u.GetClientRect.argtypes=[w.HWND,c.POINTER(w.RECT)]
    u.GetClientRect.restype=w.BOOL
    u.ClientToScreen.argtypes=[w.HWND,c.POINTER(w.POINT)]
    u.ClientToScreen.restype=w.BOOL
    rect=w.RECT()
    hwnd=target[1]
    if not u.GetClientRect(hwnd,c.byref(rect)):
        raise Player2Error('Cannot locate game client')
    origin=w.POINT(0,0)
    if not u.ClientToScreen(hwnd,c.byref(origin)):
        raise Player2Error('Cannot locate game client')
    x,y=origin.x,origin.y
    width,height=rect.right-rect.left,rect.bottom-rect.top
    if (not 160<=width<=4096 or not 90<=height<=4096 or
        x<0 or y<0 or x+width>u.GetSystemMetrics(0) or y+height>u.GetSystemMetrics(1)):
        raise Player2Error('Use a fully visible game on the primary display')
    image=ImageGrab.grab(bbox=(x,y,x+width,y+height))
    try:
        if image.size!=(width,height):
            raise Player2Error('Capture size mismatch')
        try:
            return extract(image)
        except ValueError:
            return None
    finally:
        image.close()


def adaptive_drill(profile,target,guard,pulse,clock,sleep,capture=capture_client):
    validate(profile)
    decisions=[]
    previous=None
    stable=0
    last=None
    deadline=clock()+8
    while clock()<deadline and len(decisions)<4:
        if guard()!=0:
            raise Player2Error('Controller not neutral before observation')
        started=clock()
        frame=capture(target)
        if guard()!=0:
            raise Player2Error('Controller not neutral after observation')
        if clock()>=deadline:
            break
        state=classify(frame,profile) if frame is not None and clock()-started<=.7 else None
        stable=stable+1 if state==previous else 1
        previous=state
        if stable>=2 and state!=last:
            if state is None:
                last=None
            else:
                last=state
                button=choose(profile,state)
                if button:
                    guard()
                    pulse(button)
                    decisions.append({'state':state,'button':button})
                    previous=None
                    stable=0
        sleep(.14)
    return decisions