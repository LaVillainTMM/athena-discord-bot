import copy,json,subprocess,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from desktopCharacter import draft,inspect_references
import desktopAvatar as a
import desktopDeployment as d
from desktopEditing import fingerprint
import test_stage2AH6I1 as fixtures

YES=lambda:True
NO=lambda:False
SCOPE='a'*64

class DeploymentTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)
        self.neutral=self.folder/'neutral.blend'
        self.neutral.write_bytes(b'neutral')
        self.clip=self.folder/'clip.blend'
        self.clip.write_bytes(b'animation')
        self.ref=self.folder/'front.png'
        Image.new('RGB',(64,128),'blue').save(self.ref)
        rows,_=inspect_references([(self.ref,'front')],YES)
        self.spec=draft(rows)
        self.review=self.folder/'AppearanceReview.json'
        self.stamp=fingerprint(self.neutral,YES)
        self.review.write_text(json.dumps(dict(decision='accepted',
            candidate=dict(path=str(self.neutral),sha256=self.stamp[-1]))))
        self.outputs=dict.fromkeys(a.EXTENDED_CLIPS,str(self.clip))
        self.record=d.recipe(self.spec,[self.ref],dict(stamp=self.stamp),self.review,self.outputs,YES)
        self.rig=dict(manifest={'model':'accepted'},weights=[1])
        self.prepared=({n:(fingerprint(self.clip,YES),dict(clip=dict(rig=self.rig))) for n in self.outputs},None)

    def store(self,scope=SCOPE):
        # Fake sealing is only for tests. Windows uses the inherited DPAPI functions.
        return d.DeploymentStore(self.folder,scope,seal=lambda raw,s: s+b'|'+raw,
            unseal=lambda raw,s: raw.split(b'|',1)[1] if raw.startswith(s+b'|') else None)

    def prepare(self):
        with patch.object(d,'prepare_refinement',return_value=(self.stamp,dict(rig=self.rig))), \
             patch.object(d,'prepare_avatar',return_value=self.prepared):
            return d.prepare(None,self.record,self.spec,YES)

    def test_resume_and_scope(self):
        store=self.store()
        store.save(self.record,YES)
        self.assertEqual(store.load(),self.record)
        self.assertIsNone(self.store('b'*64).load())
        self.assertEqual(self.prepare(),self.prepared)

    def test_canceled_save(self):
        with self.assertRaises(PermissionError): self.store().save(self.record,NO)
        self.assertIsNone(self.store().load())

    def test_modified_review(self):
        self.review.write_text('{}')
        with self.assertRaises(ValueError): self.prepare()

    def test_modified_clip(self):
        self.clip.write_bytes(b'other')
        with self.assertRaises(ValueError): self.prepare()

    def test_modified_spec(self):
        self.record['spec']='f'*64
        with self.assertRaises(ValueError): self.prepare()

    def test_wrong_rig(self):
        self.prepared[0]['idle'][1]['clip']['rig']={'manifest':{},'weights':[]}
        with self.assertRaises(ValueError): self.prepare()

    def test_rejected_receipt(self):
        r=json.loads(self.review.read_text()); r['decision']='rejected'
        self.review.write_text(json.dumps(r))
        with self.assertRaises(ValueError):
            d.recipe(self.spec,[self.ref],dict(stamp=self.stamp),self.review,self.outputs,YES)

class RollbackTests(unittest.TestCase):
    def setUp(self):
        f=fixtures.AvatarTests(); f.setUp(); self.addCleanup(f.doCleanups)
        self.f=f
        self.first=a.install_avatar(f.package,f.root,YES,scope=SCOPE)
        self.second=a.install_avatar(f.package,f.root,YES,scope=SCOPE)

    def test_rollback_and_reactivate(self):
        p,target=a.rollback_target(self.f.root,SCOPE)
        self.assertEqual(str(target),self.first)
        self.assertEqual(a.rollback_avatar(self.f.root,SCOPE,p,YES),self.first)
        self.assertEqual(str(a.active_avatar(self.f.root)),self.first)
        p,target=a.rollback_target(self.f.root,SCOPE)
        self.assertEqual(str(target),self.second)
        self.assertTrue(Path(self.second).is_file())

    def test_wrong_owner(self):
        with self.assertRaises(ValueError): a.rollback_target(self.f.root,'b'*64)

    def test_corrupt_previous(self):
        Path(self.first).write_bytes(b'bad')
        with self.assertRaises(ValueError): a.rollback_target(self.f.root,SCOPE)
        self.assertEqual(str(a.active_avatar(self.f.root)),self.second)

    def test_canceled_and_stale(self):
        p,_=a.rollback_target(self.f.root,SCOPE)
        with self.assertRaises(PermissionError): a.rollback_avatar(self.f.root,SCOPE,p,NO)
        self.assertEqual(str(a.active_avatar(self.f.root)),self.second)
        a.rollback_avatar(self.f.root,SCOPE,p,YES)
        with self.assertRaises(ValueError): a.rollback_avatar(self.f.root,SCOPE,p,YES)

    def test_legacy(self):
        legacy=a.install_avatar(self.f.package,self.f.root,YES)
        a.install_avatar(self.f.package,self.f.root,YES,scope=SCOPE)
        self.assertEqual(str(a.rollback_target(self.f.root,SCOPE)[1]),legacy)

class PerformanceTests(unittest.TestCase):
    def test_sustained_only(self):
        code="""
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const c={window:{}};vm.createContext(c);
vm.runInContext(fs.readFileSync('assets/athena/avatarPerformance.js','utf8'),c);
const b=c.window.athenaRenderBudget();let t=0;
for(;t<12000;t+=33) assert.equal(b.sample(t),0);
for(;t<15500;t+=100) assert.equal(b.sample(t),0);
for(;t<19000;t+=100) b.sample(t);
assert.equal(b.sample(t),1);
for(;t<26000;t+=100) b.sample(t);
assert.equal(b.sample(t),2);
const c2=c.window.athenaRenderBudget();
for(t=0;t<20000;t+=1000) assert.equal(c2.sample(t),0);
for(t=20000;t<30000;t+=100) assert.equal(c2.sample(t,true),0);
"""
        subprocess.run(['node','-e',code],cwd=Path(__file__).resolve().parents[1],check=True)

if __name__=='__main__': unittest.main()
