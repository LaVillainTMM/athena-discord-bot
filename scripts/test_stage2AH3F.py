import hashlib, json, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from desktopExperience import (
    receipt,reviewed,ExperienceStore,scope_key,advice,LIMIT
)


class Tests(unittest.TestCase):

    def setUp(self):

        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)

        self.output=self.folder/'working.blend'
        self.output.write_bytes(b'working')

        self.sha=hashlib.sha256(b'working').hexdigest()

        self.r=receipt({
            'path':str(self.output),
            'sha256':self.sha
        })

        self.active=lambda:True

        # Test codec only; production uses Windows DPAPI.

        self.store=ExperienceStore(
            self.folder,
            'a'*64,
            lambda b,s:s+b,
            lambda b,s:b[len(s):]
        )

    def entry(self,review='visually_accepted'):

        return reviewed(
            self.r,review,self.active
        )

    def test_review_and_minimal_data(self):

        e=self.entry()

        self.assertEqual(e['review'],'visually_accepted')
        self.assertNotIn('path',e)
        self.assertNotIn(str(self.output),json.dumps(e))

        self.assertIn(
            'Retained',
            self.store.remember(e,self.active)
        )

        self.assertEqual(
            self.store.load(),[e]
        )

        self.assertEqual(
            self.store.remember(e,self.active),
            'Already retained'
        )

        self.assertIn(
            'Owner accepted: 1',
            advice(self.store.load())
        )

        changed=self.entry('needs_revision')

        self.assertEqual(
            self.store.remember(changed,self.active),
            'Review updated privately'
        )

        self.assertEqual(
            self.store.load(),[changed]
        )

    def test_changed_output(self):

        self.output.write_bytes(b'changed')

        with self.assertRaises(ValueError):
            self.entry()

        self.assertFalse(
            self.store.path.exists()
        )

    def test_failed_operation(self):

        r=receipt(
            error=TimeoutError('private text')
        )

        e=reviewed(
            r,'failure_acknowledged',self.active
        )

        self.assertEqual(e['reason'],'timeout')
        self.assertNotIn('private text',json.dumps(e))
        self.assertIn('Prior failures',advice([e]))

        with self.assertRaises(PermissionError):
            receipt(error=PermissionError())

    def test_cancel(self):

        e=self.entry()

        with self.assertRaises(PermissionError):
            self.store.remember(e,lambda:False)

        self.assertFalse(
            self.store.path.exists()
        )

        with self.assertRaises(PermissionError):
            reviewed(self.r,'not_reviewed',lambda:False)

    def test_bound_and_delete(self):

        for i in range(LIMIT):

            e=dict(self.entry(),id=f'{i:024x}')

            self.store.remember(e,self.active)

        with self.assertRaises(ValueError):
            self.store.remember(self.entry(),self.active)

        self.assertEqual(
            len(self.store.load()),LIMIT
        )

        self.store.forget('0'*24,self.active)

        self.assertEqual(
            len(self.store.load()),LIMIT-1
        )

    def test_scope(self):

        token='athena_registered_'+'a'*24+'.'+'b'*64

        key=scope_key('https://example.com','owner',token)

        self.assertNotEqual(
            key,scope_key('https://example.com','other',token)
        )

        self.assertNotEqual(
            key,scope_key('https://other.example','owner',token)
        )

        self.assertNotIn(token,key)

        self.assertEqual(
            key,scope_key('https://example.com','owner',token[:-1]+'c')
        )

        with self.assertRaises(PermissionError):
            scope_key('api','owner','legacy')

    def test_corrupt_archive(self):

        self.store.path.write_bytes(b'corrupt')

        with self.assertRaises(ValueError):
            self.store.remember(self.entry(),self.active)

        self.assertEqual(
            self.store.path.read_bytes(),b'corrupt'
        )

    def test_advice_not_authority(self):

        e=self.entry('needs_revision')

        self.assertIn('Prior visual revisions',advice([e]))

        self.assertIn(
            'No retained lesson grants permission',
            advice([e])
        )

        with self.assertRaises(ValueError):
            self.store.remember(dict(e,permission=True),self.active)


if __name__=='__main__':
    unittest.main()
