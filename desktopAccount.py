import hashlib,json,os,re,secrets
from pathlib import Path
from desktopSession import verify_owner

FIELDS=('firstName','lastName','preferredName','city','state')

PATTERN=r'athena_registered_[a-f0-9]{24}\.[a-f0-9]{64}'


def profile_call(api,request,oauth,device=None,fields=None):

    if not oauth or oauth.startswith('athena_'):
        raise PermissionError('Discord login required')

    body={'action':'read' if fields is None else 'update'}

    if fields is not None:
        body['fields']=fields

    if device and re.fullmatch(PATTERN,device):
        body['deviceToken']=device

    return request(api+'/api/client/profile',body,oauth)


def device_payload(key):

    if not re.fullmatch(PATTERN,key):
        raise ValueError('Invalid registered key')

    return {
        'id':key.split('_',2)[2].split('.')[0],
        'digest':hashlib.sha256(key.encode()).hexdigest(),
        'label':'Athena-PC',
        'consent':True
    }


def enroll_device(api,request,oauth,active):

    import win32crypt

    if not active():
        raise PermissionError('Canceled')

    folder=Path(os.environ['LOCALAPPDATA'])/'Athena'

    pending=folder/'pending-account-enrollment.key'
    dest=folder/'registered-device.key'

    for p in (pending,dest,folder,*folder.parents):

        if p.is_symlink() or (
            p.exists() and
            getattr(p.lstat(),'st_file_attributes',0)&0x400
        ):
            raise ValueError('Reparse path')

    if dest.exists():
        raise ValueError('Existing credential; use recovery or rotation separately')

    folder.mkdir(parents=True,exist_ok=True)

    if not pending.exists():

        key='athena_registered_'+secrets.token_hex(12)+'.'+secrets.token_hex(32)

        raw=win32crypt.CryptProtectData(
            json.dumps({'api':api,'key':key}).encode(),
            'Athena registered device',
            None,None,None,1
        )

        with pending.open('xb') as f:
            f.write(raw)

    value=json.loads(win32crypt.CryptUnprotectData(
        pending.read_bytes(),None,None,None,1
    )[1])

    key=value['key']

    if value['api']!=api:
        raise ValueError('Wrong backend')

    body=device_payload(key)

    if not active():
        raise PermissionError('Canceled')

    result=request(api+'/api/client/enroll',body,oauth)

    if result.get('id')!=body['id'] or result.get('status')!='registered':
        raise ValueError('Enrollment not confirmed')

    verify_owner(api,request,key,oauth)

    if not active():
        raise PermissionError('Canceled; pending credential retained')

    if dest.exists():
        raise ValueError('Existing credential')

    pending.rename(dest)

    return key
