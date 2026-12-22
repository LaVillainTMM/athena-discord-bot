import hashlib
import tempfile
import unittest
from pathlib import Path
from PIL import Image
from desktopCharacter import inspect_references,draft
from desktopAutoMotion import numbered_references
from desktopMesh import bind_references
from desktopCharacterReview import reference

YES=lambda:True

class WebPReferences(unittest.TestCase):
    def test_five_originals_and_verified_previews(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            for i in range(1,6):
                Image.new('RGBA',(80,100),(i*40,50,60,255)).save(
                    root/(str(i)+'.WEBP'),format='WEBP',lossless=True)
            paths=numbered_references(root)
            raw=[Path(p).read_bytes() for p in paths]
            self.assertEqual([Path(p).stem for p in paths],list('12345'))
            rows,previews=inspect_references(list(zip(paths,
                ('front','side','back','face','detail'))),YES)
            self.assertEqual([r['sha256'] for r in rows],
                [hashlib.sha256(b).hexdigest() for b in raw])
            spec=draft(rows)
            refs,images=bind_references(spec,list(reversed(paths)),YES)
            self.assertEqual(len(refs),5)
            self.assertTrue(all(b.startswith(bytes.fromhex('ffd8ff'))
                for b in images.values()))
            self.assertEqual(reference(spec,paths[0],'R1',YES)[1],images['R1'])
            self.assertEqual(raw,[Path(p).read_bytes() for p in paths])
            self.assertTrue(all(p['mimeType']=='image/jpeg' for p in previews))

    def test_invalid_format_and_animated_webp(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/'fake.webp'
            Image.new('RGB',(16,16),'red').save(p,format='PNG')
            with self.assertRaises(ValueError):
                inspect_references([(p,'front')],YES)
            Image.new('RGB',(16,16),'red').save(p,format='WEBP',
                save_all=True,append_images=[Image.new('RGB',(16,16),'blue')],
                duration=100,loop=0)
            with self.assertRaises(ValueError):
                inspect_references([(p,'front')],YES)

    def test_numbered_ambiguity_preserved(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td)
            for i in range(1,6):
                (root/(str(i)+'.webp')).write_bytes(b'fixture')
            (root/'3.jpg').write_bytes(b'other')
            with self.assertRaises(ValueError):
                numbered_references(root)

    def test_character_file_pickers(self):
        s=Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig')
        s=s[s.index('def character_task('):s.index('def scene_plan_dialog(')]
        self.assertEqual(s.count("('PNG, JPEG, WebP','*.png *.jpg *.jpeg *.webp')"),14)

if __name__=='__main__':
    unittest.main()
