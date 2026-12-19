"""Local, Windows-user encrypted Discord session; never a hardware password."""
import hashlib,hmac,json,os,re,subprocess,tempfile,time
from pathlib import Path
from urllib.error import HTTPError
from desktopSession import verify_owner

KEY=re.compile(r'athena_registered_([a-f0-9]{24})\.[a-f0-9]{64}')
TOKEN=re.compile(r'[A-Za-z0-9._-]{10,512}')

def device_id(key):
    m=KEY.fullmatch(key or '')
    if not m: raise PermissionError('Registered device required')
    return m[1]

def grant(value):
    g={k:value.get(k) for k in ('accessToken','refreshToken','expiresAt')}
    for k in ('accessToken','refreshToken'):
        if not isinstance(g[k],str) or not TOKEN.fullmatch(g[k]) or g[k].startswith('athena_'):
            raise ValueError('Renewable Discord grant unavailable')
    if type(g['expiresAt']) is not int or g['expiresAt']<=0:
        raise ValueError('Invalid expiry')
    return g

def hardware_hash(key):
    try:
        raw=subprocess.check_output([
            'powershell.exe','-NoProfile','-NonInteractive','-Command',
            '(Get-CimInstance Win32_BIOS -ErrorAction Stop).SerialNumber'
        ],timeout=10,creationflags=subprocess.CREATE_NO_WINDOW,
          stderr=subprocess.DEVNULL).decode('utf-8',errors='strict').strip().upper()
        if (not re.fullmatch(r'[A-Z0-9 ._-]{3,128}',raw) or
            raw in ('DEFAULT STRING','TO BE FILLED BY O.E.M.','SYSTEM SERIAL NUMBER','UNKNOWN','NONE') or
            len(set(raw.replace('0','').replace(' ','').replace('-','')))==0):
            return None
        return hmac.new(key.encode(),('athena-bios-v1:'+raw).encode(),hashlib.sha256).hexdigest()
    except Exception:
        return None

def protect(raw,entropy):
    import win32crypt
    return win32crypt.CryptProtectData(raw,'Athena remembered login',entropy,None,None,1)

def unprotect(raw,entropy):
    import win32crypt
    return win32crypt.CryptUnprotectData(raw,entropy,None,None,1)[1]

class LoginStore:
    def __init__(self,folder,api,key,seal=protect,unseal=unprotect):
        self.path=Path(folder)/'remembered-login.key'
        self.entropy=hashlib.sha256((api+'\n'+key).encode()).digest()
        self.seal,self.unseal=seal,unseal

    def safe(self):
        for p in (self.path,*self.path.parents):
            if p.is_symlink() or (p.exists() and getattr(p.lstat(),'st_file_attributes',0)&0x400):
                raise ValueError('Unsafe credential path')

    def load(self):
        self.safe()
        if not self.path.exists(): return None
        if self.path.stat().st_size>16384: raise ValueError('Invalid cache size')
        return json.loads(self.unseal(self.path.read_bytes(),self.entropy))

    def save(self,value):
        self.safe()
        self.path.parent.mkdir(parents=True,exist_ok=True)
        raw=self.seal(json.dumps(value).encode(),self.entropy)
        fd,name=tempfile.mkstemp(prefix='.athena-login-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
            os.replace(name,self.path)
        finally:
            if os.path.exists(name): os.unlink(name)

    def forget(self):
        self.safe()
        self.path.unlink(missing_ok=True)

class RememberedLogin:
    def __init__(self,api,request,key,store,value,hash_value):
        self.api,self.request,self.key,self.store=api,request,key,store
        self.value=value
        self.hash=hash_value
        self.alias=grant(value)['accessToken']
        if value.get('device')!=device_id(key) or not value.get('owner') or not re.fullmatch(r'\d{17,20}',value.get('discord','')):
            raise PermissionError('Cached owner mismatch')
        old=value.get('hardwareFingerprint')
        if old is not None and not re.fullmatch(r'[a-f0-9]{64}',old):
            raise ValueError('Invalid hardware fingerprint')
        if old and self.hash and old!=self.hash:
            raise PermissionError('Hardware changed')
        if self.hash is None: self.hash=old

    def check_device(self):
        d=self.request(self.api+'/api/client/me',token=self.key)
        i=d.get('device') or {}
        if (d.get('athenaUserId')!=self.value['owner'] or d.get('discordId')!=self.value['discord'] or
            i.get('id')!=device_id(self.key) or i.get('platform')!='windows' or
            i.get('profile')!='desktop' or 'desktop_actions' not in i.get('scopes',[])):
            raise PermissionError('Registered device no longer valid')

    def stamp(self):
        r=self.request(self.api+'/api/client/device-session',{
            'action':'remember','consent':True,'deviceToken':self.key,
            'hardwareFingerprint':self.hash
        },self.value['accessToken'])
        if r!={'id':device_id(self.key),'status':'remembered'}:
            raise PermissionError('Device remembrance unconfirmed')

    def refresh(self):
        g=grant(self.request(self.api+'/api/client/device-session',{
            'action':'refresh','refreshToken':self.value['refreshToken'],
            'hardwareFingerprint':self.hash
        },self.key))
        if g['expiresAt']<=int(time.time()*1000): raise PermissionError('Expired grant')
        self.value.update(g)
        self.value['hardwareFingerprint']=self.hash
        self.store.save(self.value)

    def current(self):
        self.check_device()
        if self.value['expiresAt']<=int(time.time()*1000)+60000:
            self.refresh()
        return self.value['accessToken']

    def restore(self):
        access=self.current()
        try:
            owner=verify_owner(self.api,self.request,self.key,access)
        except HTTPError as e:
            if e.code!=401: raise
            self.refresh()
            owner=verify_owner(self.api,self.request,self.key,self.value['accessToken'])
        if owner!=self.value['owner']: raise PermissionError('Wrong owner')
        self.stamp()
        return self

def remember(api,request,key,store,g,hash_value):
    g=grant(g)
    owner=verify_owner(api,request,key,g['accessToken'])
    identity=request(api+'/api/client/me',token=g['accessToken'])
    if owner!=identity.get('athenaUserId'): raise PermissionError('Owner changed')
    value=dict(g,owner=owner,discord=identity['discordId'],device=device_id(key),
               hardwareFingerprint=hash_value)
    s=RememberedLogin(api,request,key,store,value,hash_value)
    s.stamp()
    s.store.save(s.value)
    return s

def restore(api,request,key,store,hash_value):
    value=store.load()
    if value is None: return None
    return RememberedLogin(api,request,key,store,value,hash_value).restore()
