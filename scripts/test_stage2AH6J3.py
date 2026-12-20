import copy,json,struct,subprocess,unittest
from pathlib import Path
from unittest.mock import patch

import desktopAvatar as avatar

from desktopFaceRig import (
    FACE_PARTS,
    ADVANCED_FACE_PARTS,
    face_parts,
    delta,
    verify_face
)

import test_stage2AH6I2 as base

from test_stage2AH6I1 import encode
from test_stage2AH6J1 import face_fixture

ROOT=Path(__file__).resolve().parents[1]

class AdvancedFaceTests(unittest.TestCase):

    def setUp(self):
        b=base.ExpandedAvatarTests()
        b.setUp()

        self.addCleanup(b.doCleanups)

        self.b=b
        self.folder=b.folder

        raw=(self.folder/avatar.GL).read_bytes()

        with patch(
            'test_stage2AH6J1.FACE_PARTS',
            ADVANCED_FACE_PARTS
        ):
            self.doc,self.data=face_fixture(
                *avatar.glb_data(raw)
            )

        self.receipt=copy.deepcopy(b.receipt)

        self.receipt.update(
            version=4,
            face={
                n:list(keys)
                for n,keys in ADVANCED_FACE_PARTS.items()
            }
        )

        self.save()

    def save(self):
        raw=encode(self.doc,self.data)

        (self.folder/avatar.GL).write_bytes(raw)

        self.receipt['glb_sha256']=avatar.sha(raw)

        (self.folder/avatar.META).write_text(
            json.dumps(self.receipt),
            encoding='utf-8'
        )

    def test_binding_counts(self):
        self.assertEqual(
            sum(map(len,face_parts().values())),
            16
        )

        face=verify_face(self.doc,self.data,True)

        self.assertEqual(len(face),10)
        self.assertEqual(sum(map(len,face.values())),50)

        self.assertEqual(
            len({k for keys in face.values() for k in keys}),
            31
        )

    def test_advanced_package(self):
        self.assertEqual(
            avatar.package_info(self.folder),
            self.receipt
        )

    def test_version3_cannot_claim_advanced(self):
        self.receipt.update(
            version=3,
            face={
                n:list(k)
                for n,k in FACE_PARTS.items()
            }
        )

        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_wrong_advanced_receipt(self):
        self.receipt['face']['Mouth'].pop()

        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_left_right_isolation(self):
        box=(0,0,.06,.04)

        for side,x in [('L',.03),('R',-.03)]:

            self.assertGreater(
                delta('Athena_Smile.'+side,(x,0,0),box)[1],
                0
            )

            self.assertEqual(
                delta('Athena_Smile.'+side,(-x,0,0),box),
                (0,0,0)
            )

            self.assertGreater(
                delta('Athena_Cheek.'+side,(x,0,0),box)[1],
                0
            )

            self.assertEqual(
                delta('Athena_Cheek.'+side,(-x,0,0),box),
                (0,0,0)
            )

    def test_eye_translation_same(self):
        for side in ('L','R'):
            for direction in ('Left','Right','Up','Down'):

                k='Athena_Look'+direction+'.'+side

                self.assertEqual(
                    delta(k,(.01,.01,0),(0,0,.02,.02)),
                    delta(k,(.02,.01,0),(0,0,.04,.04))
                )

    def test_jaw_and_press(self):
        box=(0,0,.06,.04)

        self.assertLess(
            delta('Athena_Jaw',(0,-.02,0),box)[1],
            0
        )

        self.assertEqual(
            delta('Athena_Jaw',(0,.02,0),box),
            (0,0,0)
        )

        self.assertLess(
            delta('Athena_JawOpen',(0,-.02,0),box)[1],
            0
        )

        self.assertGreater(
            delta('Athena_LipPress',(0,-.02,0),box)[1],
            0
        )

    def test_wrong_advanced_delta(self):
        mesh=next(
            self.doc['meshes'][n['mesh']]
            for n in self.doc['nodes']
            if n.get('name')=='Head'
        )

        a=self.doc['accessors'][
            mesh['primitives'][0]['targets'][0]['POSITION']
        ]

        data=bytearray(self.data)

        struct.pack_into(
            '<f',
            data,
            self.doc['bufferViews'][a['bufferView']]['byteOffset'],
            .2
        )

        with self.assertRaises(ValueError):
            verify_face(self.doc,data,True)

    def test_activation(self):
        path=Path(
            avatar.install_avatar(
                dict(
                    folder=str(self.folder),
                    receipt=self.receipt
                ),
                self.b.root,
                lambda:True
            )
        )

        self.assertEqual(
            avatar.active_avatar(self.b.root),
            path
        )

        self.assertEqual(
            avatar.package_info(path.parent),
            self.receipt
        )

        avatar.deactivate_avatar(
            self.b.root,
            lambda:True
        )

        self.assertTrue(path.exists())

    def test_renderer(self):
        code=r"""
const fs=require('fs'),vm=require('vm'),assert=require('assert');

let now=1000;

const c={
    window:{},
    performance:{now:()=>now}
};

vm.createContext(c);

vm.runInContext(
    fs.readFileSync('assets/athena/avatarFace.js','utf8'),
    c
);

const parts=JSON.parse(process.argv[1]);

const nodes=Object.entries(parts).map(([name,keys])=>({
    name,
    morphTargetDictionary:Object.fromEntries(
        keys.map((k,i)=>[k,i])
    ),
    morphTargetInfluences:keys.map(()=>0)
}));

const v=(part,key)=>{
    const n=nodes.find(n=>n.name===part);

    return n.morphTargetInfluences[
        n.morphTargetDictionary[key]
    ];
};

const w=c.window;

const root={
    traverse:fn=>nodes.forEach(fn)
};

assert.equal(
    typeof w.athenaMakeFace(root),
    'function'
);

const update=w.athenaMakeFace(root,true);

assert.equal(typeof update,'function');

update('wave',3.88,1);

assert(
    v('Eye.L','Athena_Blink.L')>
    v('Eye.R','Athena_Blink.R')
);

assert.equal(v('Eye.L','Athena_Blink'),0);

assert(v('Head','Athena_Cheek.L')>0);

assert(v('Brow.L','Athena_BrowUp.L')>0);

assert.equal(
    v('Iris.L','Athena_LookLeft.L'),
    v('Pupil.L','Athena_LookLeft.L')
);

w.athenaFaceSpeech({
    active:true,
    mode:'timed',
    event:[2,0,100,0],
    age:0
});

update('reply',1,1);

assert(
    v('Mouth','Athena_A')>0 &&
    v('Head','Athena_Jaw')>0
);

w.athenaFaceSpeech({
    active:true,
    mode:'timed',
    event:[21,0,100,100],
    age:0
});

update('reply',1,1);

assert.equal(v('Mouth','Athena_M'),1);

assert(v('Mouth','Athena_LipPress')<=.1);

assert.equal(v('Head','Athena_Jaw'),0);

w.athenaFaceSpeech({active:false});

update('idle',10,1);

assert.equal(v('Mouth','Athena_M'),0);

assert(v('Iris.L','Athena_LookDown.L')>0);
"""

        subprocess.run(
            [
                'node',
                '-e',
                code,
                json.dumps(ADVANCED_FACE_PARTS)
            ],
            cwd=ROOT,
            check=True
        )

    def test_missing_advanced_binding(self):
        code=r"""
const fs=require('fs'),vm=require('vm'),assert=require('assert');

const c={window:{}};

vm.createContext(c);

vm.runInContext(
    fs.readFileSync('assets/athena/avatarFace.js','utf8'),
    c
);

const parts=JSON.parse(process.argv[1]);

delete parts.Head;

const nodes=Object.values(parts).map(keys=>({
    morphTargetDictionary:Object.fromEntries(
        keys.map((k,i)=>[k,i])
    ),
    morphTargetInfluences:keys.map(()=>0)
}));

assert.equal(
    c.window.athenaMakeFace(
        {traverse:fn=>nodes.forEach(fn)},
        true
    ),
    null
);
"""

        subprocess.run(
            [
                'node',
                '-e',
                code,
                json.dumps(ADVANCED_FACE_PARTS)
            ],
            cwd=ROOT,
            check=True
        )

    def test_workflow_wiring(self):
        for path in (
            'AthenaDesktop.pyw',
            'AthenaVisualizer.pyw',
            'scripts/exportDesktopAvatar.py',
            'scripts/faceRig.py'
        ):
            compile(
                (ROOT/path).read_text(),
                path,
                'exec'
            )

        self.assertIn(
            "'build advanced desktop avatar':'advanced'",
            (ROOT/'AthenaDesktop.pyw').read_text()
        )

        self.assertIn(
            'window.athenaFaceEnabled===4',
            (ROOT/'AthenaVisualizer.pyw').read_text()
        )

        self.assertIn(
            'verify-advanced-face',
            (ROOT/'scripts/exportDesktopAvatar.py').read_text()
        )

if __name__=='__main__':
    unittest.main()
