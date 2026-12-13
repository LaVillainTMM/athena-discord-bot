import hashlib,sys,tempfile,unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from desktopSoftware import (
    software_command,recommendation,package,checksum,
    inspect_package,open_download,launch_package,PUBLISHER
)

URL='https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5-setup.exe'


class Tests(unittest.TestCase):

    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path=Path(tmp.name)/package(URL)['filename']
        self.path.write_bytes(b'mock installer')
        self.sha=hashlib.sha256(self.path.read_bytes()).hexdigest()
        self.sig=lambda p:{'status':'Valid','publisher':PUBLISHER}
        self.active=lambda:True

    def inspect(self,sig=None):
        return inspect_package(self.path,URL,self.sha,self.active,sig or self.sig)

    def test_commands(self):
        self.assertEqual(software_command('Hey Athena, research software: fabric texture'),('research','fabric texture'))
        self.assertIsNone(software_command('open Krita'))
        self.assertIn('Candidate: Krita',recommendation('iris texture'))
        self.assertIn('No supported',recommendation('rig a skeleton'))

    def test_package(self):
        for bad in (
            URL+'?x=1',
            URL+'\n',
            URL.replace('5.3.5-setup','5.3.4-setup'),
            URL.replace('download.kde.org','evil.example')
        ):
            with self.assertRaises(ValueError):
                package(bad)

        with self.assertRaises(ValueError):
            checksum('bad')

    def test_download_consent(self):
        calls=[]
        op=lambda u:calls.append(u) or True

        with self.assertRaises(PermissionError):
            open_download(URL,{},self.active,op)

        with self.assertRaises(PermissionError):
            open_download(URL,package(URL),lambda:False,op)

        self.assertEqual(calls,[])
        self.assertIn('not confirmed',open_download(URL,package(URL),self.active,op))
        self.assertEqual(calls,[URL])

    def test_digest(self):
        self.assertEqual(self.inspect()['sha256'],self.sha)
        self.path.write_bytes(b'other')

        with self.assertRaises(ValueError):
            self.inspect()

    def test_signature(self):
        for sig in (
            {'status':'NotSigned','publisher':PUBLISHER},
            {'status':'Valid','publisher':'Other'}
        ):
            with self.assertRaises(ValueError):
                self.inspect(lambda p:sig)

    def test_install(self):
        approved=self.inspect()
        calls=[]

        class Lock:
            def Close(self):
                calls.append('unlock')

        lock=lambda p:Lock()
        launch=lambda p:calls.append(p)

        self.assertIn('not confirmed',launch_package(approved,self.active,self.sig,launch,lock,lambda:None))
        self.assertEqual(calls,[self.path,'unlock'])

        calls.clear()
        self.path.write_bytes(b'changed')

        with self.assertRaises(ValueError):
            launch_package(approved,self.active,self.sig,launch,lock,lambda:None)

        self.assertEqual(calls,['unlock'])

    def test_revoked_install(self):
        approved=self.inspect()

        class Lock:
            def Close(self):
                pass

        def denied():
            raise PermissionError('revoked')

        with self.assertRaises(PermissionError):
            launch_package(approved,self.active,self.sig,lambda p:self.fail('launch'),lambda p:Lock(),denied)

    def test_cancel_install(self):
        approved=self.inspect()

        with self.assertRaises(PermissionError):
            launch_package(approved,lambda:False,self.sig,lambda p:self.fail('launch'),lambda p:self.fail('lock'))


if __name__=='__main__':
    unittest.main()
