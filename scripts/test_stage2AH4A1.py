import sys,unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from desktopAccount import device_payload,profile_call


class Tests(unittest.TestCase):

    def test_profile_without_device(self):

        calls=[]

        def req(*a):
            calls.append(a)
            return {}

        profile_call('https://example.org',req,'oauth-token')

        self.assertEqual(calls[0][1],{'action':'read'})

        with self.assertRaises(PermissionError):
            profile_call('https://example.org',req,'athena_device_secret')

    def test_device_payload(self):

        key='athena_registered_'+'a'*24+'.'+'b'*64

        d=device_payload(key)

        self.assertEqual(d['id'],'a'*24)
        self.assertEqual(len(d['digest']),64)
        self.assertNotIn(key,str(d))
        self.assertTrue(d['consent'])

        with self.assertRaises(ValueError):
            device_payload('legacy')


if __name__=='__main__':
    unittest.main()
