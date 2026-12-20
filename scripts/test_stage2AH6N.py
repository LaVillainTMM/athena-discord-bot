import copy,json,math,shutil,subprocess,unittest
from pathlib import Path
from PIL import Image
import test_stage2AH6G3B as fixtures
import desktopChoreography as c
from desktopCharacterAnimationEdit import original_revision
from desktopCharacterReview import DIMS
from desktopEditing import fingerprint
from desktopIntent import Intent,select

YES=lambda:True

class ChoreographyTests(unittest.TestCase):
    def setUp(self):
        self.f=fixtures.AnimationEditTests()
        self.f.setUp(); self.addCleanup(self.f.doCleanups)
        self.sources=[self.f.source,self.f.root/'greeting.blend']
        self.sources[1].write_bytes(b'greeting source')
        self.revisions=[self.f.after,original_revision('greeting')]
        self.plan=c.plan_for(self.revisions,6)
        self.t=c.timeline(self.plan)

    def prepare(self):
        return c.prepare(self.f.exe,self.sources,self.f.spec,[self.f.ref],6,YES,self.runner)

    def fake_result(self):
        return dict(rig=self.f.rig,action=c.ACTION,plan=c.plan_digest(self.plan),
            end=self.t['end'],curves=3*len(self.t['tracks']),keyframes=len(self.t['frames']),
            samples=len(c.samples(self.t)),metrics=c.diagnostics(self.t),segments=self.t['segments'],
            mesh_motion={n:.02 for n in self.f.rig['manifest']['parts']})

    def runner(self,exe,source,script,mode,req,output,report,active):
        if mode=='inspect': result=self.f.record(self.revisions[self.sources.index(Path(source))])
        elif mode.startswith(('compose:','verify:')):
            result=self.fake_result()
            if mode.startswith('compose:'): output.write_bytes(b'choreography')
        elif mode=='choreography-fixed':
            r=json.loads(req.read_text()); w,h=DIMS[r['view']]
            im=Image.new('RGBA',(w,h)); im.paste((100,100,100,255),(w//4,h//4,w*3//4,h*3//4)); im.save(output)
            result=dict(view=r['view'],frame=r['frame'],fixed_height=r['fixed_height'],
                        dimensions=[w,h],scene={'range':[1,self.t['end']]})
        else: raise AssertionError(mode)
        report.write_text(json.dumps(result),encoding='utf-8')

    def test_route(self):
        self.assertEqual(select(Intent('blender','Blender'),16)[0],'blender_character_choreography')

    def test_timeline_key_strength_and_hold(self):
        s=self.t['segments']; self.assertEqual(s[0]['end']+6,s[1]['start'])
        for n in self.t['tracks']:
            for f in (1,s[0]['end'],s[0]['end']+2,s[1]['start'],s[1]['end']):
                self.assertEqual(c.expected(self.t,n,f),[0,0,0])
        from desktopCharacterAnimationEdit import revision_plan
        p=revision_plan(self.revisions[0])
        for n,v in p['tracks'].items():
            for f,pose in zip(p['frames'],v): self.assertEqual(c.expected(self.t,n,f),pose)
        self.assertAlmostEqual(c.expected(self.t,'head',1.001)[1],0,places=6)

    def test_invalid_plans(self):
        for rows,hold in [(self.revisions,True),(self.revisions,25),([],0),
                          ([original_revision('idle')]*8,24)]:
            with self.assertRaises(ValueError): c.plan_for(rows,hold)
        p=c.plan_for(self.revisions,0); t=c.timeline(p)
        self.assertEqual(t['segments'][0]['end'],t['segments'][1]['start'])
        self.assertEqual(t['frames'],sorted(set(t['frames'])))

    def test_diagnostics(self):
        m=c.diagnostics(self.t)
        self.assertTrue(m['continuous_zero_velocity_at_keys'])
        self.assertAlmostEqual(m['eased_peak_euler_deg_s'],1.5*m['linear_peak_euler_deg_s'],places=2)
        self.assertGreater(m['eased_peak_euler_deg_s2'],0)

    def test_prepare_compose_and_previews(self):
        ready,p=self.prepare()
        r=c.compose(self.f.exe,ready,p,'front',YES,self.runner)
        self.assertEqual(Path(r['path']).read_bytes(),b'choreography')
        self.assertTrue(Path(r['receipt']).is_file())
        self.assertTrue(Path(r['contact_sheet']).is_file())
        self.assertEqual(len(r['previews']),2)
        self.assertEqual(self.sources[0].read_bytes(),b'original')
        self.assertEqual(self.sources[1].read_bytes(),b'greeting source')

    def test_mismatched_weights(self):
        def broken(*args):
            self.runner(*args)
            if args[1]==self.sources[1]:
                r=json.loads(args[6].read_text()); r['clip']['rig']['weights']['Head']['digest']='c'*64
                args[6].write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            c.prepare(self.f.exe,self.sources,self.f.spec,[self.f.ref],6,YES,broken)

    def test_changed_sources(self):
        ready,p=self.prepare(); self.sources[1].write_bytes(b'changed')
        with self.assertRaises(ValueError): c.compose(self.f.exe,ready,p,'front',YES,self.runner)
        self.assertFalse(list(self.f.root.glob('Athena-choreography-*')))

    def test_failed_reopen_restores(self):
        ready,p=self.prepare()
        def broken(*args):
            self.runner(*args)
            if args[3].startswith('verify:'):
                r=json.loads(args[6].read_text()); r['samples']+=1; args[6].write_text(json.dumps(r))
        with self.assertRaises(ValueError): c.compose(self.f.exe,ready,p,'front',YES,broken)
        self.assertFalse(list(self.f.root.glob('Athena-choreography-*')))

    def test_cancellation_and_bad_render(self):
        ready,p=self.prepare()
        with self.assertRaises(PermissionError): c.compose(self.f.exe,ready,p,'front',lambda:False,self.runner)
        def broken(*args):
            self.runner(*args)
            if args[3]=='choreography-fixed': args[5].write_bytes(b'bad png')
        with self.assertRaises(Exception): c.compose(self.f.exe,ready,p,'front',YES,broken)
        self.assertFalse(list(self.f.root.glob('Athena-choreography-*')))

    @unittest.skipUnless(shutil.which('node'),'Node required for JS state test')
    def test_interruptible_blend(self):
        src=Path('AthenaVisualizer.pyw').read_text(encoding='utf-8-sig')
        code=src.split('// ANIMATION STATE ENGINE',1)[1].split('window.athenaState =',1)[0]
        harness="""
const assert=require('node:assert/strict');
let active=null, wanted='idle',clips=['idle','walk','thinking','wave'].map(name=>({name}));
const THREE={LoopOnce:1,LoopRepeat:2};
const actions=new Map();
const mixer={clipAction(clip){
    if(!actions.has(clip)) actions.set(clip,{
        weight:0,paused:false,stops:0,resets:0,
        reset(){this.resets++;this.paused=false;return this;},
        setEffectiveWeight(w){this.weight=w;return this;},
        setEffectiveTimeScale(){return this;},setLoop(){return this;},
        play(){return this;},stop(){this.stops++;return this;}
    });
    return actions.get(clip);
}};
const selectClip=(wanted,clips)=>clips.find(c=>c.name===wanted);
"""
        checks="""
play(); const idle=active;
wanted='walk';play(); const walk=active;
advanceBlend(.1);
const before=[idle.weight,walk.weight];
wanted='thinking';play();const think=active;
assert.deepEqual([idle.weight,walk.weight],before);
assert.equal(think.weight,0);
advanceBlend(.06);
assert.ok(Math.abs(idle.weight+walk.weight+think.weight-1)<1e-10);
wanted='walk';play();assert.equal(active,walk);assert.equal(walk.resets,1);
advanceBlend(.22);
assert.equal(walk.weight,1);assert.equal(idle.stops,1);assert.equal(think.stops,1);
assert.equal(weights.size,1);
wanted='wave';play();advanceBlend(.22);assert.equal(weights.size,1);
wanted='idle';play();advanceBlend(.22);assert.equal(weights.size,1);
assert.equal(active,idle);assert.equal(idle.resets,2);
"""
        subprocess.run(['node','-e',harness+code+checks],check=True)

if __name__=='__main__': unittest.main()
