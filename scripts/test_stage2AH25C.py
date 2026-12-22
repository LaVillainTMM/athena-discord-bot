import base64,hashlib,json,tempfile,unittest
from pathlib import Path
from PIL import Image
from desktopCharacter import inspect_references
from desktopReferenceVision import reviewed,visual_proposal,side_for
from desktopAutoMotion import numbered_references
from desktopMesh import suggested_plan
YES=lambda:True

class AutomaticReferences(unittest.TestCase):
    def test_named_five_and_local_review(self):
        with tempfile.TemporaryDirectory() as td:
            folder=Path(td)
            for i in range(1,6):
                Image.new('RGB',(32,64),(40*i,40,50)).save(folder/('Athena Reference Picture '+str(i)+'.webp'),lossless=True)
            paths=numbered_references(folder)
            rows,_=inspect_references([(p,'other') for p in paths],YES)
            profile=dict(views={r['sha256']:('front' if i==4 else 'other') for i,r in enumerate(rows)},
                fields={'hair':'#A64024; long','eyes':'#5B8EA0','skin':'#C79575','outfit':'#9D2624; bottom=#8E2823'})
            spec=reviewed(rows,profile)
            self.assertEqual(spec['references'][4]['view'],'front')
            p=suggested_plan(spec)
            self.assertEqual((p['hair'],p['hair_style'],p['bottom']),('#A64024','long','#8E2823'))
            self.assertIsNone(reviewed(rows[:-1],profile))
            (folder/'1.jpg').write_bytes(b'other')
            with self.assertRaises(ValueError): numbered_references(folder)

    def test_mock_vision_full_coverage(self):
        with tempfile.TemporaryDirectory() as td:
            paths=[]
            for i in range(5):
                p=Path(td)/(str(i)+'.png')
                Image.new('RGB',(32,64),(i*40,50,70)).save(p); paths.append(p)
            rows,previews=inspect_references([(p,'other') for p in paths],YES)
            calls=[]
            def fetch(payload):
                calls.append(payload)
                sources=[]; obs=[]
                for i,p in enumerate(payload['files'],1):
                    eid='E'+str(i); rid=p['name'].split('-')[0]
                    sources.append(dict(id=eid,name=p['name'],mimeType=p['mimeType'],
                        sha256=hashlib.sha256(base64.b64decode(p['data'])).hexdigest()))
                    a=dict(view='front' if rid=='R5' else 'left' if rid=='R1' else 'other',
                        skin='#C79575',hair='#A64024',eyes='#5B8EA0',top='#9D2624',bottom='#8E2823',
                        hair_style='long',accessories='earrings',notes='Visible fictional design')
                    obs.append(dict(id=i,sourceId=eid,kind='observed',locator='character',
                        detail='VISION '+json.dumps(a)))
                return {'report':dict(status='provisional_unreviewed',question=payload['text'],
                    sources=sources,observations=obs,interpretations=[],contradictions=[],missing=[],limitations=[])}
            spec=visual_proposal(rows,previews,fetch,YES,wait=lambda _:None)
            self.assertEqual(len(calls),2)
            self.assertEqual([r['view'] for r in spec['references']],['side','other','other','other','front'])
            self.assertEqual(side_for(spec,'R1'),'left')
            self.assertEqual(suggested_plan(spec)['hair_style'],'long')
            def bad(payload):
                value=fetch(payload); value['report']['sources'][0]['sha256']='0'*64; return value
            with self.assertRaises(ValueError): visual_proposal(rows,previews,bad,YES,wait=lambda _:None)

if __name__=='__main__':unittest.main()
