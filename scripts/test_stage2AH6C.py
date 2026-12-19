import hashlib,base64,tempfile,unittest
from pathlib import Path
from desktopCharacter import (inspect_references,draft,analysis_payload,parse_analysis,
    fields_from_text,report,CharacterStore,validate)
try:
    from PIL import Image
except ImportError:
    Image=None

class CharacterTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)

    def images(self):
        if Image is None: self.skipTest('Optional Pillow missing')
        a=self.root/'front.png'; b=self.root/'side.jpg'
        Image.new('RGB',(64,32),'red').save(a)
        Image.new('RGB',(32,64),'blue').save(b)
        return a,b

    def scan(self):
        a,b=self.images()
        return inspect_references([(a,'front'),(b,'side')],lambda:True)

    def test_local_metadata(self):
        rows,previews=self.scan()
        self.assertEqual(rows[0]['palette'],['#ff0000'])
        self.assertEqual(rows[0]['width'],64)
        self.assertEqual(rows[1]['height'],64)
        self.assertEqual(len(previews),2)
        self.assertNotIn(str(self.root),str(rows))
        self.assertIn('back, face',report(draft(rows)))

    def test_duplicate_bad_format_and_cancel(self):
        a,b=self.images()
        with self.assertRaises(ValueError):
            inspect_references([(a,'front'),(a,'face')],lambda:True)
        wrong=self.root/'wrong.jpg'; wrong.write_bytes(a.read_bytes())
        with self.assertRaises(ValueError):
            inspect_references([(wrong,'front')],lambda:True)
        with self.assertRaises(PermissionError):
            inspect_references([(b,'side')],lambda:False)

    def test_pixel_budget(self):
        if Image is None: self.skipTest('Optional Pillow missing')
        p=self.root/'large.png'
        Image.new('RGB',(4000,3001),'black').save(p)
        with self.assertRaises(ValueError):
            inspect_references([(p,'front')],lambda:True)

    def test_confirmed_fields_separate(self):
        self.assertEqual(fields_from_text('hair=Black\nface=\neyes=Blue'),{'hair':'Black','eyes':'Blue'})
        with self.assertRaises(ValueError): fields_from_text('command=execute')
        with self.assertRaises(ValueError): fields_from_text('hair=A\nhair=B')

    def visual_report(self,payload):
        return {'report':{'status':'provisional_unreviewed','question':payload['text'],
            'sources':[dict(id='E'+str(i+1),name=p['name'],mimeType=p['mimeType'],
                sha256=hashlib.sha256(base64.b64decode(p['data'])).hexdigest())
                for i,p in enumerate(payload['files'])],
            'observations':[dict(id=1,sourceId='E1',kind='observed',locator='head',detail='hair: dark')],
            'interpretations':[],'contradictions':[],'missing':['rear view'],'limitations':[]}}

    def test_cloud_mapping_and_hash_binding(self):
        rows,previews=self.scan()
        p,m=analysis_payload(rows,previews,[2,1])
        r=self.visual_report(p)
        a=parse_analysis(p,m,r)
        self.assertEqual(a['observations'][0]['source'],'R2')
        self.assertEqual(a['observations'][0]['category'],'hair')
        s=draft(rows); s['analysis']=a
        self.assertIn('hair: Unknown / not confirmed',report(s))
        r['report']['sources'][0]['sha256']='0'*64
        with self.assertRaises(ValueError): parse_analysis(p,m,r)
        with self.assertRaises(ValueError): analysis_payload(rows,previews,[1,1])

    def test_encrypted_store_and_cancel(self):
        rows,_=self.scan(); s=draft(rows); s['fields']={'hair':'Black'}
        def seal(raw,scope): return scope+b'|'+raw
        def unseal(raw,scope):
            if not raw.startswith(scope+b'|'): raise ValueError('Scope mismatch')
            return raw[len(scope)+1:]
        store=CharacterStore(self.root,'a'*64,seal,unseal)
        store.save(s,lambda:True)
        self.assertEqual(store.load(),s)
        other=CharacterStore(self.root,'b'*64,seal,unseal)
        self.assertIsNone(other.load())
        with self.assertRaises(PermissionError): store.forget(lambda:False)
        self.assertEqual(store.load(),s)
        store.forget(lambda:True)
        self.assertIsNone(store.load())

    def test_bad_spec_denied(self):
        rows,_=self.scan()
        s=draft(rows); s['references'][0]['path']='not allowed'
        with self.assertRaises(ValueError): validate(s)

if __name__=='__main__': unittest.main()
