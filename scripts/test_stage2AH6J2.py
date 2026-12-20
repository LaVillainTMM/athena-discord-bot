import io
from pathlib import Path
import subprocess
import unittest

from desktopSpeechVisemes import FaceSpeech, SpeechStream, parse_event

ROOT = Path(__file__).resolve().parents[1]

A = 'a'*24
B = 'b'*24


class LipSyncTests(unittest.TestCase):

    def test_valid_visemes(self):
        for i in range(22):
            self.assertEqual(
                parse_event(f'V {i} 0 100 250\r\n'.encode()),
                (i, 0, 100, 250)
            )

    def test_invalid_visemes(self):
        for raw in (
            b'V 22 0 100 0',
            b'V 0 22 100 0',
            b'V 1 0 0 0',
            b'V 1 0 5001 0',
            b'V 1 0 100 65001',
            b'V -1 0 5 0',
            b'V 1 0 100 0 extra',
            b'private text'
        ):
            self.assertIsNone(parse_event(raw))

    def test_pending_and_fallback(self):
        s = SpeechStream(A)

        self.assertEqual(s.update(1)['mode'], 'pending')

        s.feed(b'R\n', 2)
        self.assertIsNone(s.update(3))

        self.assertEqual(s.update(3.3)['mode'], 'fallback')

        s.feed(b'V 21 0 100 200\n', 4)

        self.assertEqual(s.update(4)['mode'], 'timed')
        self.assertIsNone(s.update(5))

    def test_helper_failure(self):
        s = SpeechStream(A)

        s.feed(b'F\n', 1)

        self.assertEqual(s.update(1)['mode'], 'fallback')
        self.assertIn('No timed', s.status())

    def test_pipe_reader(self):
        s = SpeechStream(
            A,
            io.BytesIO(
                b'R\n'+b'x'*200+b'V 2 0 100 5\n'
                b'V 21 0 100 100\r\n'
                b'V 2 0 100 50\n'
            )
        )

        self.assertTrue(s.done.wait(2))
        self.assertEqual(s.count, 1)
        self.assertEqual(s.update(100)['event'], (21,0,100,100))

    def test_frame_age_and_silence(self):
        s = SpeechStream(A)

        s.feed(b'V 0 1 100 250\n', 10)

        f = FaceSpeech()

        f.apply(s.update(10), 10.02)

        self.assertEqual(f.snapshot(10.05)[1]['age'], 50)
        self.assertEqual(f.snapshot(10.05)[1]['event'][0], 0)
        self.assertNotIn('event', f.snapshot(10.21)[1])

    def test_cancel_and_new_session(self):
        f = FaceSpeech()
        s = SpeechStream(A)

        f.apply(s.update(0), 0)
        f.apply(s.stop_frame(), 1)

        self.assertFalse(f.snapshot(1)[1]['active'])

        s.feed(b'V 2 0 100 50\n', 2)

        f.apply(s.update(2), 2)

        self.assertFalse(f.snapshot(2)[1]['active'])

        t = SpeechStream(B)

        f.apply(t.update(3), 3)
        f.apply(s.stop_frame(), 3)

        self.assertEqual(f.snapshot(3)[1]['session'], B)

    def test_timeout_cannot_extend(self):
        f, s = FaceSpeech(), SpeechStream(A)

        f.apply(s.update(0), 0)

        s.feed(b'V 21 0 100 200\n',64)

        f.apply(s.update(64),64)

        self.assertFalse(f.snapshot(65)[1]['active'])

    def test_bad_frame_cannot_replace_session(self):
        f = FaceSpeech()

        f.apply(SpeechStream(A).update(0), 0)

        f.apply(
            dict(
                active=True,
                session=B,
                mode='timed',
                event=[99,0,100,0],
                stamp=1
            ),
            1
        )

        self.assertEqual(f.snapshot(1)[1]['session'], A)

    def test_legacy(self):
        f = FaceSpeech()

        for t in (1, 5):

            f.apply(dict(active=True),t)

            self.assertEqual(
                f.snapshot(t)[1]['mode'],
                'fallback'
            )

            f.apply(dict(active=False),t+1)

            self.assertFalse(
                f.snapshot(t+1)[1]['active']
            )

    def test_renderer_and_morphs(self):
        code = """
const fs=require('fs'),vm=require('vm'),assert=require('assert');

let now=1000;

const context={
    window:{},
    performance:{now:()=>now}
};

vm.createContext(context);

vm.runInContext(
    fs.readFileSync('assets/athena/avatarFace.js','utf8')+
    '\\nthis.sample= speechMouth;',
    context
);

const w=context.window;

const sample=()=>Array.from(context.sample(1));

w.athenaFaceSpeech({active:true,mode:'pending'});

assert.deepEqual(sample(),[0,0,0,0]);

w.athenaFaceSpeech({
    active:true,
    mode:'timed',
    event:[21,2,100,5],
    age:0
});

assert.deepEqual(sample(),[0,0,0,1]);

now=1090;

assert(sample()[0]>.5 && sample()[3]<.5);

now=1250;

assert.deepEqual(sample(),[0,0,0,0]);

w.athenaFaceSpeech({
    active:true,
    mode:'timed',
    event:[0,2,100,105],
    age:0
});

assert.deepEqual(sample(),[0,0,0,0]);

w.athenaFaceSpeech({
    active:true,
    mode:'timed',
    event:[2,0,100,205],
    age:0
});

const bindings={
    Athena_A:1,
    Athena_O:1,
    Athena_E:1,
    Athena_M:1,
    Athena_Smile:1,
    Athena_Frown:1,
    Athena_Blink:6,
    Athena_BrowUp:2,
    Athena_BrowDown:2
};

const nodes=[];

for (const [name,n] of Object.entries(bindings)) {
    for(let i=0;i<n;i++) {
        nodes.push({
            morphTargetDictionary:{[name]:0},
            morphTargetInfluences:[0]
        });
    }
}

const update=w.athenaMakeFace({
    traverse:fn=>nodes.forEach(fn)
});

update('reply',1,1);

assert.equal(nodes[0].morphTargetInfluences[0],1);

w.athenaFaceSpeech({active:false});

update('idle',1,1);

assert.equal(nodes[0].morphTargetInfluences[0],0);
"""

        subprocess.run(
            ['node','-e',code],
            cwd=ROOT,
            check=True
        )

    def test_desktop_and_visualizer_wiring(self):

        desktop=(ROOT/'AthenaDesktop.pyw').read_text()

        visual=(ROOT/'AthenaVisualizer.pyw').read_text()

        for path in ('AthenaDesktop.pyw','AthenaVisualizer.pyw'):
            compile((ROOT/path).read_text(),path,'exec')

        self.assertIn(
            'SpeechStream(secrets.token_hex(12), voice_job.stdout)',
            desktop
        )

        self.assertIn(
            'speech_stream.done.is_set()',
            desktop
        )

        self.assertIn(
            'speech.apply(c,time.monotonic())',
            visual
        )

        self.assertIn(
            'speech.snapshot(now)',
            visual
        )

        self.assertIn(
            'VisemeReached += OnViseme',
            (ROOT/'scripts/AthenaSpeechVisemes.cs').read_text()
        )


if __name__ == '__main__':
    unittest.main()
