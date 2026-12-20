import copy,json,struct,unittest
from pathlib import Path

from desktopFaceRig import FACE_PARTS,bounds,delta,verify_face

import desktopAvatar as avatar
import test_stage2AH6I2 as prev

from test_stage2AH6I1 import encode

def face_fixture(doc,data):
    data=bytearray(data)

    pts=[
        (x,y,z)
        for x in (-.03,.03)
        for y in (-.02,.02)
        for z in (-.01,.01)
    ]

    box=bounds(pts)

    def add(rows):
        start=len(data)

        for row in rows:
            data.extend(struct.pack('<fff',*row))

        view=len(doc['bufferViews'])

        doc['bufferViews'].append(
            dict(buffer=0,
                 byteOffset=start,
                 byteLength=len(data)-start)
        )

        index=len(doc['accessors'])

        doc['accessors'].append(
            dict(type='VEC3',
                 componentType=5126,
                 count=len(rows),
                 bufferView=view)
        )

        return index

    for node in doc['nodes']:
        name=node.get('name')

        if name not in FACE_PARTS:
            continue

        keys=list(FACE_PARTS[name])
        m=doc['meshes'][node['mesh']]

        m.update(
            extras={'targetNames':keys},
            weights=[0]*len(keys)
        )

        m['primitives']=[
            dict(
                attributes={'POSITION':add(pts)},
                targets=[
                    {'POSITION':add([
                        delta(key,p,box) for p in pts
                    ])}
                    for key in keys
                ]
            )
        ]

    doc['buffers'][0]['byteLength']=len(data)

    return doc,bytes(data)

class FaceRigTests(unittest.TestCase):

    def setUp(self):
        old=prev.ExpandedAvatarTests()
        old.setUp()

        self.addCleanup(old.doCleanups)

        self.old=old
        self.folder=old.folder

        raw=(self.folder/avatar.GL).read_bytes()

        self.doc,self.data=face_fixture(
            *avatar.glb_data(raw)
        )

        self.receipt=copy.deepcopy(old.receipt)

        self.receipt['version']=3
        self.receipt['face']={
            n:list(keys)
            for n,keys in FACE_PARTS.items()
        }

        self.save()

    def save(self):
        raw=encode(self.doc,self.data)

        (self.folder/avatar.GL).write_bytes(raw)

        self.receipt['glb_sha256']=avatar.sha(raw)

        (self.folder/avatar.META).write_text(
            json.dumps(self.receipt),encoding='utf-8')

    def test_face_binding_count(self):
        face=verify_face(self.doc,self.data)

        self.assertEqual(len(face),9)
        self.assertEqual(sum(map(len,face.values())),16)

    def test_mouth_open_and_close(self):
        box=(0,0,.06,.04)
        point=(.03,.02,0)

        self.assertGreater(delta('Athena_A',point,box)[1],0)
        self.assertLess(delta('Athena_M',point,box)[1],0)
        self.assertEqual(delta('Athena_Blink',point,box)[1],-.019)

    def test_invalid_shape_name(self):
        with self.assertRaises(ValueError):
            delta('unsupported',(0,0,0),(0,0,.1,.1))

    def test_wrong_target_name(self):
        m=next(
            m for m in self.doc['meshes']
            if m.get('extras',{}).get('targetNames')
        )

        m['extras']['targetNames'][0]='wrong'

        with self.assertRaises(ValueError):
            verify_face(self.doc,self.data)

    def test_nonzero_rest_weight(self):
        m=next(m for m in self.doc['meshes'] if m.get('weights'))
        m['weights'][0]=1

        with self.assertRaises(ValueError):
            verify_face(self.doc,self.data)

    def test_bad_displacement(self):
        m=next(m for m in self.doc['meshes'] if m.get('weights'))

        a=self.doc['accessors'][
            m['primitives'][0]['targets'][0]['POSITION']
        ]

        offset=self.doc['bufferViews'][a['bufferView']]['byteOffset']

        b=bytearray(self.data)

        struct.pack_into('<f',b,offset,.5)

        with self.assertRaises(ValueError):
            verify_face(self.doc,b)

    def test_face_track_rejected(self):
        self.doc['animations'][0]['channels'].append(
            dict(target=dict(path='weights'))
        )

        with self.assertRaises(ValueError):
            verify_face(self.doc,self.data)

    def test_legacy_morph_rejected(self):
        with self.assertRaises(ValueError):
            avatar.verify_glb(
                encode(self.doc,self.data),
                self.old.r,
                self.old.parts)

    def test_face_package(self):
        self.assertEqual(
            avatar.package_info(self.folder),
            self.receipt)

    def test_face_receipt_wrong(self):
        self.receipt['face'].pop('Mouth')
        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_face_package_activation(self):
        path=Path(avatar.install_avatar(
            dict(folder=str(self.folder),receipt=self.receipt),
            self.old.root,lambda:True))

        self.assertEqual(
            avatar.active_avatar(self.old.root),path)

        avatar.deactivate_avatar(
            self.old.root,lambda:True)

        self.assertIsNone(
            avatar.active_avatar(self.old.root))

    def test_legacy_version_cannot_claim_face(self):
        self.receipt['version']=2
        self.receipt.pop('face')

        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

if __name__=='__main__':
    unittest.main()