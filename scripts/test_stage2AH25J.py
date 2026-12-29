
import json
import tempfile
import unittest
import subprocess
import shutil

from pathlib import Path

from desktopExistingExpression import (
    ALIASES,
    canonical,
    receipt
)

from desktopEditing import fingerprint

class ExpressionTest(unittest.TestCase):

    def test_role_aliases_are_disjoint(self):

        flattened=[
            a for values in ALIASES.values()
            for a in values
        ]

        self.assertEqual(
            len(flattened),
            len(set(flattened))
        )

        self.assertIn(
            canonical('eyeBlinkLeft'),
            ALIASES['Blink.L']
        )

        self.assertNotIn(
            canonical('jawOpen'),
            ALIASES['A']
        )

    def test_receipt_binds_source_and_references(self):

        with tempfile.TemporaryDirectory() as tmp:

            p=Path(tmp)/'Athena_Styled_Costume.blend'

            p.write_bytes(b'fixture')

            stamp=fingerprint(p,lambda:True)

            refs=[{'id':'R1'}]
            d={'belt':1,'digest':'fixture'}

            (p.parent/'Costume.json').write_text(
                json.dumps(dict(
                    candidate_sha256=stamp[-1],
                    references=refs,
                    costume=d
                ))
            )

            self.assertEqual(
                receipt(p,stamp,refs),
                d
            )

            with self.assertRaises(ValueError):

                receipt(p,stamp,[])

            p.write_bytes(b'changed')

            with self.assertRaises(ValueError):

                receipt(
                    p,
                    fingerprint(p,lambda:True),
                    refs
                )

    @unittest.skipUnless(shutil.which('node'),'Node required')
    def test_runtime_mouth_and_blink(self):

        subprocess.run(['node','-e',"""
const fs=require('fs'),vm=require('vm'),assert=require('assert');

const ctx={
    window:{},
    performance:{now:()=>1000}
};

vm.createContext(ctx);

vm.runInContext(
    fs.readFileSync('assets/athena/avatarFace.js','utf8'),
    ctx
);

const dict={
    AthenaExisting_A:0,
    AthenaExisting_O:1,
    AthenaExisting_E:2,
    AthenaExisting_M:3,
    'AthenaExisting_Blink.L':4,
    'AthenaExisting_Blink.R':5
};

const influences=[0,0,0,0,0,0];

const root={
    traverse:fn=>fn({
        morphTargetDictionary:dict,
        morphTargetInfluences:influences
    })
};

const names=Object.keys(dict).map(
    s=>s.replace('AthenaExisting_','')
);

const w=ctx.window;

assert.equal(
    w.athenaMakeExistingFace(root,['A']),
    null
);

assert.equal(w.athenaMakeFace(root),null);

const tick=w.athenaMakeExistingFace(root,names);

assert(tick);

w.athenaFaceSpeech({
    active:true,
    mode:'timed',
    event:[2,0,100,0],
    age:0
});

tick('idle',3.88,1);

assert.equal(influences[0],1);
assert.equal(influences[4],1);
assert.equal(influences[5],1);

w.athenaFaceSpeech(false);

tick('idle',0,1);

assert(influences.every(x=>x===0));

w.athenaFaceSpeech({
    active:true,
    mode:'fallback'
});

tick('idle',0,1);

assert(influences[0]>0);

"""],check=True,timeout=15)

if __name__=='__main__':

    unittest.main()
