import json
import math
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopRigging import (rig_command, pose_spec, frames, inspect_rigs,
                           animate_copy, verify_pose)
from desktopEditing import fingerprint


class RigTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.src=self.root/'source.blend'
        self.src.write_bytes(b'original')
        self.exe=self.root/('blender.exe' if os.name=='nt' else 'blender')
        self.exe.touch()
        self.check=lambda:True
        self.spec=pose_spec('Rig','Bone','Z',30,1,24)
        self.stamp=fingerprint(self.src,self.check)
        self.calls=[]

    def runner(self,exe,source,script,mode,request,output,report,check):
        self.calls.append(mode)
        if mode=='inspect':
            data={'rigCount':1,'rigs':[],'range':[1,250]}
        else:
            if mode=='animate':
                output.write_bytes(b'new animation')
            data=dict(spec=self.spec,frames=frames(self.spec),action='AthenaPose_test',
                      samples=[[0,0,0],[0,0,math.pi/6],[0,0,0]])
        report.write_text(json.dumps(data),encoding='utf-8')

    def test_commands(self):
        self.assertEqual(rig_command('inspect blender rig'),'inspect')
        self.assertEqual(rig_command('create bone animation'),'animate')
        self.assertIsNone(rig_command('edit blender material'))

    def test_validation(self):
        for patch in ({'axis':'Q'},{'angle':float('nan')},{'angle':91},
                      {'angle':0},{'length':3},{'length':242},
                      {'start':True},{'bone':''}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                pose_spec(**dict(self.spec,**patch))

    def test_inspection(self):
        stamp,report=inspect_rigs(self.exe,self.src,self.check,self.runner)
        self.assertEqual(stamp,self.stamp)
        self.assertEqual(report['rigCount'],1)
        self.assertEqual(self.calls,['inspect'])

    def test_copy_verified(self):
        result=animate_copy(self.exe,self.src,self.stamp,self.spec,
                            self.check,self.runner)
        self.assertEqual(self.calls,['animate','verify'])
        self.assertEqual(Path(result['path']).read_bytes(),b'new animation')
        self.assertEqual(self.src.read_bytes(),b'original')
        self.assertEqual(result['frames'],[1,13,25])
        self.assertEqual(list(Path(result['path']).parent.iterdir()),
                         [Path(result['path'])])

    def test_changed_source(self):
        self.src.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            animate_copy(self.exe,self.src,self.stamp,self.spec,self.check,self.runner)
        self.assertEqual(self.calls,[])

    def test_cancel(self):
        with self.assertRaises(PermissionError):
            animate_copy(self.exe,self.src,self.stamp,self.spec,lambda:False,self.runner)
        self.assertEqual(self.calls,[])

    def test_bad_samples(self):
        path=self.root/'report.json'
        path.write_text(json.dumps(dict(spec=self.spec,frames=[1,13,25],
            action='AthenaPose_test',samples=[[0,0,0],[0,0,0],[0,0,0]])))
        with self.assertRaises(ValueError):
            verify_pose(path,self.spec)

    def test_failed_reopen_cleans_copy(self):
        def bad(*args):
            self.runner(*args)
            if args[3]=='verify':
                args[6].write_text('{}')
        with self.assertRaises(ValueError):
            animate_copy(self.exe,self.src,self.stamp,self.spec,self.check,bad)
        self.assertEqual(list(self.root.glob('Athena-pose-*')),[])
        self.assertEqual(self.src.read_bytes(),b'original')

    def test_source_changed_during_edit(self):
        def bad(*args):
            self.runner(*args)
            if args[3]=='animate':
                self.src.write_bytes(b'external edit')
        with self.assertRaises(ValueError):
            animate_copy(self.exe,self.src,self.stamp,self.spec,self.check,bad)
        self.assertEqual(list(self.root.glob('Athena-pose-*')),[])
        self.assertEqual(self.src.read_bytes(),b'external edit')

    def test_cancel_during_edit(self):
        state=[True]
        def cancel(*args):
            self.runner(*args)
            state[0]=False
        with self.assertRaises(PermissionError):
            animate_copy(self.exe,self.src,self.stamp,self.spec,
                         lambda:state[0],cancel)
        self.assertEqual(list(self.root.glob('Athena-pose-*')),[])


if __name__=='__main__':
    unittest.main()