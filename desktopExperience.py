import hashlib, json, os, re, secrets, tempfile, time
from pathlib import Path
from desktopEditing import fingerprint

LIMIT=32
REVIEWS=('not_reviewed','visually_accepted','needs_revision')
FAILURES=('unsupported_or_changed_input','timeout','io_failure','execution_failure')


def failure_kind(error):
    if isinstance(error,TimeoutError): return 'timeout'
    if isinstance(error,ValueError): return 'unsupported_or_changed_input'
    if isinstance(error,OSError): return 'io_failure'
    return 'execution_failure'


def receipt(result=None,error=None):
    r={'id':secrets.token_hex(12),'created':int(time.time()),
       'technique':'blender_material_v1'}

    if error is not None:
        if isinstance(error,PermissionError): raise error
        return dict(r,outcome='failed',reason=failure_kind(error))

    if not re.fullmatch(r'[a-f0-9]{64}',result['sha256']):
        raise ValueError('Invalid output digest')

    return dict(r,outcome='properties_verified',path=result['path'],
                sha256=result['sha256'])


def check_active(active):
    if not active(): raise PermissionError('Task canceled')


def reviewed(r,review,active,hash_file=fingerprint):
    check_active(active)

    entry={k:r[k] for k in ('id','created','technique','outcome')}

    if r['outcome']=='properties_verified':

        if review not in REVIEWS: raise ValueError('Invalid review')

        if hash_file(r['path'],active)[-1]!=r['sha256']:
            raise ValueError('Working copy changed since verification')

        entry.update(review=review,sha256=r['sha256'])

    elif r['outcome']=='failed' and review=='failure_acknowledged':

        entry.update(review=review,reason=r['reason'])

    else:
        raise ValueError('Invalid outcome')

    check_active(active)
    validate_entry(entry)

    return entry


def validate_entry(e):
    if (not isinstance(e,dict) or
        not re.fullmatch(r'[a-f0-9]{24}',str(e.get('id',''))) or
        type(e.get('created')) is not int or e['created']<0 or
        e.get('technique')!='blender_material_v1'):
        raise ValueError('Invalid lesson')

    common={'id','created','technique','outcome','review'}

    if e.get('outcome')=='properties_verified':

        if (set(e)!=common|{'sha256'} or e['review'] not in REVIEWS or
            not re.fullmatch(r'[a-f0-9]{64}',str(e['sha256']))):
            raise ValueError('Invalid verified lesson')

    elif e.get('outcome')=='failed':

        if (set(e)!=common|{'reason'} or e['review']!='failure_acknowledged' or
            e['reason'] not in FAILURES):
            raise ValueError('Invalid failure lesson')

    else:
        raise ValueError('Invalid outcome')


# =====================================================
# PRIVATE OWNER AND DEVICE-SCOPED MEMORY
# =====================================================

def scope_key(api,owner,device):
    m=re.fullmatch(r'athena_registered_([a-f0-9]{24})\.[a-f0-9]{64}',device or '')

    if not m or not isinstance(owner,str) or not owner:
        raise PermissionError('Registered owner required')

    return hashlib.sha256(json.dumps([api,owner,m[1]]).encode()).hexdigest()


def protect(raw,scope):
    import win32crypt
    return win32crypt.CryptProtectData(raw,'Athena private lessons',scope,None,None,1)


def unprotect(raw,scope):
    import win32crypt
    return win32crypt.CryptUnprotectData(raw,scope,None,None,1)[1]


class ExperienceStore:

    def __init__(self,folder,scope,seal=protect,unseal=unprotect):

        if not re.fullmatch(r'[a-f0-9]{64}',scope):
            raise ValueError('Invalid scope')

        self.path=Path(folder)/('lessons-'+scope+'.dpapi')
        self.scope=scope.encode('ascii')
        self.seal,self.unseal=seal,unseal

    def safe_path(self):

        for p in (self.path,*self.path.parents):

            if p.is_symlink() or (p.exists() and getattr(p.lstat(),'st_file_attributes',0)&0x400):
                raise ValueError('Reparse storage path')

    def load(self):

        self.safe_path()

        if not self.path.exists(): return []

        with self.path.open('rb') as f:
            raw=f.read(131073)

        if len(raw)>131072:
            raise ValueError('Archive too large')

        data=json.loads(self.unseal(raw,self.scope))

        if not isinstance(data,list) or len(data)>LIMIT:
            raise ValueError('Invalid archive')

        for e in data:
            validate_entry(e)

        if len({e['id'] for e in data})!=len(data):
            raise ValueError('Duplicate lessons')

        return data

    def write(self,data,active):

        check_active(active)
        self.safe_path()

        if len(data)>LIMIT:
            raise ValueError('Lesson limit reached')

        for e in data:
            validate_entry(e)

        raw=self.seal(json.dumps(data,separators=(',',':')).encode(),self.scope)

        if len(raw)>131072:
            raise ValueError('Archive too large')

        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.safe_path()

        fd,name=tempfile.mkstemp(prefix='lesson-',dir=self.path.parent)

        try:

            with os.fdopen(fd,'wb') as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())

            check_active(active)
            os.replace(name,self.path)

        finally:
            Path(name).unlink(missing_ok=True)

    def remember(self,e,active):

        check_active(active)
        validate_entry(e)

        data=self.load()

        prior=next((x for x in data if x['id']==e['id']),None)

        if prior is not None:

            if prior==e: return 'Already retained'

            if {k:v for k,v in prior.items() if k!='review'}!={k:v for k,v in e.items() if k!='review'}:
                raise ValueError('Receipt mismatch')

            self.write([e if x['id']==e['id'] else x for x in data],active)

            return 'Review updated privately'

        self.write(data+[e],active)

        return 'Retained privately'

    def forget(self,id,active):

        check_active(active)

        data=self.load()

        remaining=[e for e in data if e['id']!=id]

        if len(remaining)==len(data):
            raise ValueError('Lesson not found')

        self.write(remaining,active)


def store_for(api,owner,device):

    return ExperienceStore(
        Path(os.environ['LOCALAPPDATA'])/'Athena',
        scope_key(api,owner,device)
    )


# =====================================================
# ADAPTIVE OPERATIONAL ADVICE
# =====================================================

def advice(data):

    accepted=sum(e['review']=='visually_accepted' for e in data)
    revise=sum(e['review']=='needs_revision' for e in data)
    pending=sum(e['review']=='not_reviewed' for e in data)
    failures=sum(e['outcome']=='failed' for e in data)

    lines=[
        f'Private material-edit lessons: {len(data)}/{LIMIT}. Owner accepted: {accepted}; needs revision: {revise}; visual review pending: {pending}; failed operations: {failures}.'
    ]

    if revise:
        lines.append('Prior visual revisions: compare a new render before treating shader values as a design match.')

    if failures:
        lines.append('Prior failures: check local single-user mesh, unlinked shader inputs, project integrity and Blender availability before retrying.')

    if accepted:
        lines.append('Previously accepted edits are local examples, not proof the same technique fits this project.')

    lines.append('No retained lesson grants permission or triggers an action.')

    return '\n'.join(lines)
