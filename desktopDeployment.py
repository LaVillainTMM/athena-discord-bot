"""Private deployment handoff: a recipe is not permission to export or activate."""
import hashlib,json,os,re,tempfile
from pathlib import Path
from desktopCharacter import CharacterStore
from desktopExperience import scope_key
from desktopEditing import current,fingerprint
from desktopCharacterRig import spec_hash
from desktopCharacterRefine import prepare_refinement
from desktopAvatar import EXTENDED_CLIPS,prepare_avatar,bounded
from desktopWorkflows import selected

HEX=re.compile(r'[a-f0-9]{64}')

def file_hash(path,limit):
    return hashlib.sha256(bounded(path,limit)).hexdigest()

def recipe(spec,paths,batch,receipt,outputs,active):
    stamp=batch['stamp']
    if fingerprint(stamp[0],active)!=stamp or set(outputs)!=set(EXTENDED_CLIPS):
        raise ValueError('Accepted geometry or animation set changed')
    receipt=selected(receipt,False)
    raw=bounded(receipt,512*1024)
    r=json.loads(raw)
    if (r.get('decision')!='accepted' or r['candidate']['sha256']!=stamp[-1]
        or Path(r['candidate']['path']).resolve()!=Path(stamp[0])):
        raise ValueError('Accepted appearance receipt required')
    return dict(version=1,spec=spec_hash(spec),references=[str(selected(p,False)) for p in paths],
        neutral=[stamp[0],stamp[-1]],review=[str(receipt),hashlib.sha256(raw).hexdigest()],
        clips={n:[str(selected(p,False)),fingerprint(p,active)[-1]] for n,p in outputs.items()})

def validate(r):
    if (not isinstance(r,dict) or set(r)!={'version','spec','references','neutral','review','clips'}
        or type(r['version']) is not int or r['version']!=1 or not HEX.fullmatch(r['spec'])
        or not isinstance(r['references'],list) or not 1<=len(r['references'])<=6
        or not isinstance(r['clips'],dict) or set(r['clips'])!=set(EXTENDED_CLIPS)):
        raise ValueError('Invalid deployment recipe')
    def path(p):
        if not isinstance(p,str) or not 1<=len(p)<=4096 or not Path(p).is_absolute() or not p.isprintable():
            raise ValueError('Invalid deployment path')
    for p in r['references']: path(p)
    for row in [r['neutral'],r['review'],*r['clips'].values()]:
        if not isinstance(row,list) or len(row)!=2 or not HEX.fullmatch(row[1]):
            raise ValueError('Invalid deployment fingerprint')
        path(row[0])
    return r

class DeploymentStore(CharacterStore):
    def __init__(self,folder,scope,**kwargs):
        super().__init__(folder,scope,**kwargs)
        self.path=Path(folder)/('deployment-'+scope+'.dpapi')
        self.scope=('athena-deployment-v1:'+scope).encode()

    def load(self):
        self.safe()
        if not self.path.exists(): return None
        return validate(json.loads(self.unseal(bounded(self.path,131072),self.scope)))

    def save(self,record,active):
        self.safe(); current(active)
        raw=self.seal(json.dumps(validate(record)).encode(),self.scope)
        if len(raw)>131072: raise ValueError('Deployment recipe too large')
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.safe()
        fd,name=tempfile.mkstemp(prefix='deployment-',dir=self.path.parent)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(raw); f.flush(); os.fsync(f.fileno())
            current(active); os.replace(name,self.path)
        finally:
            Path(name).unlink(missing_ok=True)

def store_for(api,owner,device):
    return DeploymentStore(Path(os.environ['LOCALAPPDATA'])/'Athena',scope_key(api,owner,device))

def prepare(exe,r,spec,active):
    validate(r); current(active)
    if r['spec']!=spec_hash(spec): raise ValueError('Saved reference specification changed')
    def check():
        if file_hash(r['review'][0],512*1024)!=r['review'][1]:
            raise ValueError('Accepted appearance receipt changed')
        for p,h in [r['neutral'],*r['clips'].values()]:
            if fingerprint(p,active)[-1]!=h: raise ValueError('Prepared project changed: '+p)
    check()
    stamp,neutral=prepare_refinement(exe,r['neutral'][0],spec,r['references'],active)
    if stamp[-1]!=r['neutral'][1]: raise ValueError('Neutral project changed')
    data=prepare_avatar(exe,{n:v[0] for n,v in r['clips'].items()},spec,r['references'],active)
    for n,(s,record) in data[0].items():
        rig=record['clip']['rig']
        if (s[-1]!=r['clips'][n][1] or rig['manifest']!=neutral['rig']['manifest']
            or rig['weights']!=neutral['rig']['weights']):
            raise ValueError('Clip does not match accepted geometry: '+n)
    check()
    return data
