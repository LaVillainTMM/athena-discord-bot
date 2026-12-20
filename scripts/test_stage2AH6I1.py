import copy,json,math,struct,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image,ImageDraw
from desktopAvatar import (CLIP_NAMES,GL,PREVIEW,META,verify_glb,sha,
    euler_angle,package_info,install_avatar,active_avatar,deactivate_avatar,prepare_avatar)
from desktopCharacterAnimationEdit import original_revision,revision_plan
from desktopCharacterMotion import FPS,sample_frames,expected_sample
from desktopCharacterRig import PARENTS
from desktopMesh import part_roles
from desktopIntent import Intent,select

def encode(doc,data):
    b=json.dumps(doc,separators=(',',':')).encode()
    b+=b' '*(-len(b)%4)
    return struct.pack('<4sII',b'glTF',2,28+len(b)+len(data))+struct.pack('<I4s',len(b),b'JSON')+b+struct.pack('<I4s',len(data),b'BIN\0')+data

def fixture(revisions,parts):
    names=list(PARENTS)+parts
    doc=dict(asset={'version':'2.0'},
        nodes=[{'name':n} for n in PARENTS]+[dict(name=n,mesh=i,skin=0) for i,n in enumerate(parts)],
        meshes=[{} for n in parts],skins=[{'joints':list(range(len(PARENTS)))}],
        animations=[],bufferViews=[],accessors=[])
    data=bytearray()

    def acc(rows,kind):
        start=len(data)
        for r in rows: data.extend(struct.pack('<'+'f'*len(r),*r))
        view=len(doc['bufferViews'])
        doc['bufferViews'].append(dict(buffer=0,byteOffset=start,byteLength=len(data)-start))
        index=len(doc['accessors'])
        doc['accessors'].append(dict(type=kind,componentType=5126,count=len(rows),bufferView=view))
        return index

    for name,label in CLIP_NAMES.items():
        p=revision_plan(revisions[name])
        a=dict(name=label,channels=[],samplers=[])
        frames=sample_frames(p)
        t=acc([[(f-1)/FPS] for f in frames],'SCALAR')
        for bone in p['tracks']:
            angles=[euler_angle(expected_sample(p,bone,f))/2 for f in frames]
            out=acc([(math.sin(x),0,0,math.cos(x)) for x in angles],'VEC4')
            a['channels'].append(dict(sampler=len(a['samplers']),target=dict(node=names.index(bone),path='rotation')))
            a['samplers'].append(dict(input=t,output=out))
        doc['animations'].append(a)
    doc['buffers']=[dict(byteLength=len(data))]
    return doc,bytes(data)

class AvatarTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder=Path(tmp.name)
        self.root=self.folder/'store'
        self.r={n:original_revision(n) for n in CLIP_NAMES}
        self.r['greeting']['frames']=[1,17,25,33,49]
        self.parts=sorted(part_roles({'hair_style':'short'}))
        self.doc,self.data=fixture(self.r,self.parts)
        raw=encode(self.doc,self.data)
        self.clips=verify_glb(raw,self.r,self.parts)
        (self.folder/GL).write_bytes(raw)

        im=Image.new('RGBA',(32,64))
        ImageDraw.Draw(im).rectangle((5,5,25,55),fill='red')
        im.save(self.folder/PREVIEW,format='WEBP',lossless=True)

        self.receipt=dict(version=1,spec_hash='a'*64,revisions=self.r,parts=self.parts,
            sources={n:'b'*64 for n in CLIP_NAMES},glb_sha256=sha(raw),
            preview_sha256=sha((self.folder/PREVIEW).read_bytes()),clips=self.clips)

        (self.folder/META).write_text(json.dumps(self.receipt),encoding='utf-8')
        self.package=dict(folder=str(self.folder),receipt=self.receipt)

    def test_four_clips(self):
        self.assertEqual(set(self.clips),{'Idle','Wave','Listen','Talk'})
        self.assertEqual(self.clips['Wave'],dict(duration=2,animated_bones=4,sampled_frames=9))

    def test_wrong_revision(self):
        r=copy.deepcopy(self.r)
        r['greeting']['frames']=[1,13,25,37,49]
        with self.assertRaises(ValueError):
            verify_glb(encode(self.doc,self.data),r,self.parts)

    def test_no_external_data(self):
        self.doc['buffers'][0]['uri']='https://example.invalid/buffer'
        with self.assertRaises(ValueError):
            verify_glb(encode(self.doc,self.data),self.r,self.parts)

    def test_missing_clip(self):
        self.doc['animations'].pop()
        with self.assertRaises(ValueError):
            verify_glb(encode(self.doc,self.data),self.r,self.parts)

    def test_wrong_joints(self):
        self.doc['skins'][0]['joints'].pop()
        with self.assertRaises(ValueError):
            verify_glb(encode(self.doc,self.data),self.r,self.parts)

    def test_wrong_sample(self):
        a=self.doc['animations'][1]['samplers'][0]['output']
        view=self.doc['accessors'][a]['bufferView']
        data=bytearray(self.data)
        offset=self.doc['bufferViews'][view]['byteOffset']
        struct.pack_into('<ffff',data,offset+16,0,0,0,1)
        with self.assertRaises(ValueError):
            verify_glb(encode(self.doc,data),self.r,self.parts)

    def test_activate_and_restore(self):
        self.assertEqual(package_info(self.folder),self.receipt)
        path=Path(install_avatar(self.package,self.root,lambda:True))
        self.assertEqual(active_avatar(self.root),path)
        deactivate_avatar(self.root,lambda:True)
        self.assertIsNone(active_avatar(self.root))
        self.assertTrue(path.is_file())

    def test_corrupt_package_keeps_active(self):
        path=Path(install_avatar(self.package,self.root,lambda:True))
        (self.folder/PREVIEW).write_bytes(b'bad')
        with self.assertRaises(ValueError):
            install_avatar(self.package,self.root,lambda:True)
        self.assertEqual(active_avatar(self.root),path)

    def test_canceled_activation(self):
        with self.assertRaises(PermissionError):
            install_avatar(self.package,self.root,lambda:False)
        self.assertIsNone(active_avatar(self.root))

    def test_corrupt_active(self):
        path=Path(install_avatar(self.package,self.root,lambda:True))
        path.write_bytes(b'bad')
        self.assertIsNone(active_avatar(self.root))

    def test_different_rig(self):
        def prep(exe,source,spec,paths,active):
            return (None,dict(revision=self.r[source],clip=dict(rig=dict(manifest=source,weights=[]))))
        with patch('desktopAvatar.prepare_revision',side_effect=prep):
            with self.assertRaises(ValueError):
                prepare_avatar(None,{n:n for n in CLIP_NAMES},{},[],lambda:True)

    def test_route(self):
        self.assertEqual(select(Intent('blender','Blender'),14)[0],'blender_character_avatar')

if __name__=='__main__': unittest.main()