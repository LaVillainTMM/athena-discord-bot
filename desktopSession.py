import base64
import hashlib
import os
import re
import secrets
import time
import webbrowser
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlencode, urlsplit, parse_qs

REDIRECT = 'http://127.0.0.1:8765/callback'


def exit_requested(text):
    s = ' '.join(re.findall(r'[a-z]+', text.lower()))
    return s in (
        'athena exit',
        'athena exit the system',
        'athena exit full system',
        'athena stop control',
        'athena stop listening',
        'hey athena exit',
        'hey athena exit the system',
        'athena leave full system',
        'athena exit system',
        'exit full system',
        'exit the system',
        'stop control'
    )


def verify_owner(api, request, device, oauth):
    if not device or not oauth or not device.startswith('athena_registered_'):
        raise PermissionError('Registered device and Discord login required')

    d = request(api + '/api/client/me', token=device)
    o = request(api + '/api/client/me', token=oauth)
    info = d.get('device') or {}

    if (
        info.get('platform') != 'windows'
        or info.get('profile') != 'desktop'
        or 'desktop_actions' not in info.get('scopes', [])
        or info.get('id') != device.split('_',2)[2].split('.')[0]
        or not d.get('athenaUserId')
        or d['athenaUserId'] != o.get('athenaUserId')
        or not re.fullmatch(r'\d{17,20}',o.get('discordId') or '')
        or d.get('discordId') != o.get('discordId')
        or o.get('device') is not None
    ):
        raise PermissionError('Owner or device mismatch')

    return o['athenaUserId']


def discord_login(api, request, device=None, on_grant=None):
    cfg = request(api + '/api/client/login-config')
    client = cfg.get('clientId', '')

    if not re.fullmatch(r'\d{17,20}', client) or cfg.get('redirect') != REDIRECT:
        raise ValueError('Invalid login configuration')

    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)

    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode()).digest()
    ).decode().rstrip('=')

    received = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            u = urlsplit(self.path)
            q = parse_qs(u.query)
            code = q.get('code', [''])[0]

            ok = (
                u.path == '/callback'
                and q.get('state') == [state]
                and len(q.get('code', [])) == 1
                and bool(re.fullmatch(r'[A-Za-z0-9._-]{10,512}', code))
            )

            self.send_response(200 if ok else 400)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()

            if ok:
                received.append(code)

            self.wfile.write(
                b'Return to Athena. Login is being verified.'
                if ok else b'Invalid callback.'
            )

    class LocalServer(HTTPServer):
        def get_request(self):
            conn, address = super().get_request()
            conn.settimeout(2)
            return conn, address

    with LocalServer(('127.0.0.1',8765),Handler) as server:
        server.timeout = 1

        if not webbrowser.open(
            'https://discord.com/oauth2/authorize?' + urlencode({
                'client_id':client,
                'response_type':'code',
                'scope':'identify',
                'redirect_uri':REDIRECT,
                'state':state,
                'code_challenge':challenge,
                'code_challenge_method':'S256',
                'prompt':'consent'
            })
        ):
            raise RuntimeError('Browser unavailable')

        deadline = time.monotonic()+120

        while not received and time.monotonic()<deadline:
            server.handle_request()

    if not received:
        raise TimeoutError('Discord login expired')

    result = request(
        api+'/api/client/login-exchange',
        {'code':received[0], 'verifier':verifier}
    )

    oauth = result['accessToken']
    identity=request(api+'/api/client/me',token=oauth)

    if not identity.get('athenaUserId') or identity.get('device') is not None:
        raise PermissionError('Discord identity not verified')

    if on_grant is not None:
        on_grant(result)
    return oauth


def single_instance():
    if os.name != 'nt':
        return None

    import win32api, win32event, winerror

    key = hashlib.sha256(
        os.environ['LOCALAPPDATA'].lower().encode()
    ).hexdigest()[:24]

    name = 'Local\\AthenaDesktop-'+key

    event = win32event.CreateEvent(
        None,False,False,name+'-restore'
    )

    mutex = win32event.CreateMutex(None,False,name)

    if win32api.GetLastError() == winerror.ERROR_ALREADY_EXISTS:
        win32event.SetEvent(event)
        raise SystemExit(0)

    return mutex,event


def restore_requested(handles):
    if handles is None:
        return False

    import win32event

    return win32event.WaitForSingleObject(
        handles[1],0
    ) == win32event.WAIT_OBJECT_0
