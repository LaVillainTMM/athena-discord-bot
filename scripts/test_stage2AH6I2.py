import ast,copy,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image,ImageDraw

import desktopAvatar as avatar

from desktopAvatarSprites import (LABELS,CELL,ATLAS,frame_times,make_sprite,
    verify_sprites,sprite_name,display_mode,set_display_mode)

from desktopCharacterMotion import clip_plan
from desktopCharacterAnimationEdit import original_revision
from test_stage2AH6I1 import fixture,encode
from desktopMesh import part_roles

class ExpandedAvatarTests(unittest.TestCase):

    def setUp(self):
        t=tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)

        self.folder=Path(t.name)
        self.root=self.folder/'store'

        self.r={n:original_revision(n) for n in avatar.EXTENDED_CLIPS}
        self.parts=sorted(part_roles({'hair_style':'short'}))

        with patch('test_stage2AH6I1.CLIP_NAMES',avatar.EXTENDED_CLIPS):
            d,b=fixture(self.r,self.parts)

        raw=encode(d,b)

        (self.folder/avatar.GL).write_bytes(raw)

        im=Image.new('RGBA',(32,64))
        ImageDraw.Draw(im).rectangle((5,5,25,55),fill='red')

        im.save(
            self.folder/avatar.PREVIEW,
            format='WEBP',
            lossless=True)

        frames=[]

        for i in range(8):
            p=self.folder/('%02d.png'%i)

            im=Image.new('RGBA',CELL)
            ImageDraw.Draw(im).rectangle((30+i,40,110+i,200),fill='red')

            im.save(p)
            frames.append(p)

        self.sprites={
            label:dict(
                sha256=make_sprite(frames,self.folder/sprite_name(label)),
                durations=frame_times(self.r[n])[1])
            for n,label in avatar.EXTENDED_CLIPS.items()
        }

        self.receipt=dict(
            version=2,
            spec_hash='a'*64,
            revisions=self.r,
            parts=self.parts,
            sources={n:'b'*64 for n in self.r},
            glb_sha256=avatar.sha(raw),
            preview_sha256=avatar.sha((self.folder/avatar.PREVIEW).read_bytes()),
            clips=avatar.verify_glb(raw,self.r,self.parts),
            sprites=self.sprites)

        self.save()

    def save(self):
        (self.folder/avatar.META).write_text(
            json.dumps(self.receipt),encoding='utf-8')

    def test_six_clips(self):
        self.assertEqual(
            set(avatar.package_info(self.folder)['clips']),
            set(LABELS))

    def test_walk_opposite_legs(self):
        p=clip_plan('walking')

        self.assertEqual(
            p['tracks']['thigh.L'][1][0],
            -p['tracks']['thigh.R'][1][0])

        self.assertGreater(p['tracks']['shin.L'][1][0],0)

        self.assertEqual(
            p['tracks']['thigh.L'][0],
            p['tracks']['thigh.L'][-1])

    def test_timing(self):
        r=self.r['walking']
        r['frames']=[1,6,15,22,33]

        frames,durations=frame_times(r)

        self.assertEqual(len(frames),8)
        self.assertEqual(sum(durations),1333)
        self.assertTrue(all(d>0 for d in durations))

    def test_partial_extended_rejected(self):
        r=dict(self.r)
        del r['thinking']

        with self.assertRaises(ValueError):
            avatar.checked_revisions(r)

    def test_wrong_version(self):
        self.receipt['version']=1
        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_sprite_missing(self):
        (self.folder/sprite_name('Walk')).unlink()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_sprite_timing_changed(self):
        self.sprites['Walk']['durations'][0]+=1
        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_bad_sprite_dimensions(self):
        p=self.folder/sprite_name('Walk')

        Image.new('RGBA',(80,80)).save(p,format='WEBP')

        self.sprites['Walk']['sha256']=avatar.sha(p.read_bytes())
        self.save()

        with self.assertRaises(ValueError):
            avatar.package_info(self.folder)

    def test_activate_extended(self):
        path=Path(avatar.install_avatar(
            dict(folder=str(self.folder),receipt=self.receipt),
            self.root,lambda:True))

        self.assertEqual(avatar.active_avatar(self.root),path)

        self.assertTrue(
            path.with_name(sprite_name('Walk')).is_file())

        avatar.deactivate_avatar(self.root,lambda:True)

        self.assertIsNone(avatar.active_avatar(self.root))
        self.assertTrue(path.is_file())

    def test_display_persistence(self):
        self.assertEqual(display_mode(self.root),'auto')

        set_display_mode(self.root,'lightweight',lambda:True)

        self.assertEqual(display_mode(self.root),'lightweight')

        with self.assertRaises(PermissionError):
            set_display_mode(self.root,'auto',lambda:False)

        self.assertEqual(display_mode(self.root),'lightweight')

        set_display_mode(self.root,'auto',lambda:True)

        self.assertEqual(display_mode(self.root),'auto')

    def test_bad_display_setting(self):
        self.root.mkdir()

        (self.root/'display.json').write_text('"invalid"')

        self.assertEqual(display_mode(self.root),'auto')

    def test_no_unsafe_sprite_path(self):
        with self.assertRaises(ValueError):
            sprite_name('../secret')

if __name__=='__main__':
    unittest.main()