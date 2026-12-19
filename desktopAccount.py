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



def history_call(api,request,oauth,cursor=None):

    if not oauth or oauth.startswith('athena_'):
        raise PermissionError('Discord login required')

    result=request(
        api+'/api/client/history',
        {'cursor':cursor},
        oauth
    )

    rows=result.get('messages')
    next_cursor=result.get('nextCursor')

    if not isinstance(rows,list) or len(rows)>25 or (
        next_cursor is not None and (
        not isinstance(next_cursor,str) or
        not re.fullmatch(r'[A-Za-z0-9_-]{1,128}',next_cursor))
    ):
        raise ValueError('Invalid history page')

    for row in rows:

        if not isinstance(row,dict) or not isinstance(row.get('text'),str) or len(row['text'])>4000 or (row.get('reply') is not None and (not isinstance(row['reply'],str) or len(row['reply'])>12000)):
            raise ValueError('Invalid history row')

    return result


def http_diagnostic(error):

    from urllib.error import HTTPError
    from urllib.parse import urlsplit

    if not isinstance(error,HTTPError):
        return type(error).__name__

    path=urlsplit(error.geturl() or '').path

    endpoint=path.rsplit('/',1)[-1] if path.startswith('/api/client/') else 'gateway'

    if endpoint not in (
        'login-config','login-exchange','me','profile',
        'history','discord-dm-history','device-session','enroll','chat','evidence','resources'
    ):
        endpoint='gateway'

    tips={
        401:'Sign in again; OAuth code/token was rejected.',
        403:'Check owner ID, OAuth configuration or device authorization.',
        404:'Check deployed API version and owner/client configuration.',
        409:'Account or device state conflict.',
        424:'History query needs its Firestore index.',
        429:'Request rate limited; retry later.',
        503:'Backend or provider unavailable; inspect Railway logs.'
    }

    return f'HTTP {error.code} at {endpoint}. '+tips.get(
        error.code,'Check the backend configuration.'
    )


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
