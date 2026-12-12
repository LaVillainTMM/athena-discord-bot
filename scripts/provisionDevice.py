
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sys

from urllib.request import (
    Request,
    build_opener,
    HTTPRedirectHandler
)

import win32crypt

API = 'https://athena-discord-bot-production.up.railway.app'

folder = Path(
    os.environ['LOCALAPPDATA']
) / 'Athena'

pending = folder / 'pending-device.key'

active = folder / 'registered-device.key'

class NoRedirect(HTTPRedirectHandler):

    def redirect_request(self, *args, **kwargs):
        return None

def load(p):

    _, raw = win32crypt.CryptUnprotectData(
        p.read_bytes(),
        None,None,None,1
    )

    value = json.loads(raw.decode('utf-8'))

    key = value['key']

    if (
        value['api'] != API or
        not re.fullmatch(
            r'athena_registered_[a-f0-9]{24}\.[0-9a-f]{64}',
            key
        )
    ):
        raise ValueError(
            'Invalid local registered credential'
        )

    return key

def main():

    action = sys.argv[1] if len(sys.argv)==2 else ''

    if action == 'prepare':

        folder.mkdir(
            parents=True,
            exist_ok=True
        )

        if not pending.exists():

            key = (
                'athena_registered_'
                + secrets.token_hex(12)
                + '.'
                + secrets.token_hex(32)
            )

            raw = json.dumps({
                'api':API,
                'key':key
            }).encode('utf-8')

            protected = win32crypt.CryptProtectData(
                raw,
                'Athena registered device',
                None,None,None,1
            )

            with pending.open('xb') as f:
                f.write(protected)

        key=load(pending)

        id=key.split('_',2)[2].split('.')[0]

        digest=hashlib.sha256(
            key.encode()
        ).hexdigest()

        print('Run in the linked Railway project:')

        print(
            f'railway run node scripts/deviceRegistry.js enroll {id} {digest} windows desktop "Athena-PC"'
        )

    elif action in ('activate','check'):

        p = pending if action=='activate' else active

        key=load(p)

        req=Request(
            API+'/api/client/me',
            headers={
                'Authorization':'Bearer '+key,
                'Accept':'application/json'
            }
        )

        with build_opener(
            NoRedirect()
        ).open(req,timeout=20) as res:

            info=json.loads(
                res.read(20000)
            )

        d=info.get('device') or {}

        if (
            d.get('id')!=key.split('_',2)[2].split('.')[0] or
            d.get('profile')!='desktop' or
            d.get('platform')!='windows' or
            not info.get('athenaUserId')
        ):
            raise ValueError(
                'Unexpected device response'
            )

        if action=='activate':
            os.replace(pending,active)

        print(
            'Registered device authenticated:',
            d['id']
        )

    else:

        raise ValueError(
            'Use prepare, activate or check'
        )

if __name__=='__main__':

    try:
        main()

    except Exception as e:

        print(
            'Device provisioning failed:',
            type(e).__name__,
            file=sys.stderr
        )

        sys.exit(1)
