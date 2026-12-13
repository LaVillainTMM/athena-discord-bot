import sys,unittest
from pathlib import Path
from urllib.error import HTTPError

sys.path.insert(
    0,str(Path(__file__).resolve().parents[1])
)

from desktopAccount import history_call,http_diagnostic
from desktopSession import verify_owner


class Tests(unittest.TestCase):

    def test_diagnostics_no_query_or_body(self):

        e=HTTPError(
            'https://example.test/api/client/login-config?secret=abc',
            403,'Forbidden',{},None
        )

        s=http_diagnostic(e)

        self.assertIn('HTTP 403 at login-config',s)
        self.assertNotIn('secret',s)

    def test_history_oauth_only(self):

        with self.assertRaises(PermissionError):

            history_call(
                'https://example.test',
                lambda *a:None,
                'athena_device_test'
            )

        self.assertEqual(
            history_call(
                'https://example.test',
                lambda *a:{
                    'messages':[],
                    'nextCursor':None
                },
                'oauth'
            ),
            {'messages':[],'nextCursor':None}
        )

    def test_account_device_mismatch(self):

        key='athena_registered_'+'a'*24+'.'+'b'*64

        def request(url,token):

            return {
                'athenaUserId':'uid',
                'discordId':'123456789012345678'
                    if token==key else '222222222222222222',
                'device':{
                    'id':'a'*24,
                    'platform':'windows',
                    'profile':'desktop',
                    'scopes':['desktop_actions']
                } if token==key else None
            }

        with self.assertRaises(PermissionError):

            verify_owner(
                'https://example.test',
                request,key,'oauth'
            )


if __name__=='__main__':
    unittest.main()
