import copy,json,tempfile,unittest
from pathlib import Path
from desktopExistingAppearance import colors,role_for,plan_for,source_receipt,comparison,render_difference
from desktopExistingRig import CLIPS
from desktopEditing import fingerprint
from PIL import Image

class ExistingAppearanceTests(unittest.TestCase):
    def test_roles_and_reference_colors(self):
        fields={'hair':'#a64024; long','outfit':'#9D2624; bottom=#8E2823','eyes':'blue'}
        self.assertEqual(colors({'fields':fields}),{'hair':'#A64024','outfit':'#9D2624'})
        self.assertEqual(role_for('makeskinmaterial',['Human.long01'],['long01_diffuse.png']),'hair')
        self.assertIsNone(role_for('Human.body',['Human'],['young_lightskinned_female_diffuse6.png','blue_eye.png']))
        self.assertIsNone(role_for('Eye',['Human'],['blue_eye.png']))
        inv={'targets':[{'role':'hair','material':'Hair'},{'role':'eyes','material':'Eye'}]}
        self.assertEqual(plan_for({'fields':fields},inv),[{'role':'hair','material':'Hair','color':'#A64024','factor':.50}])
    def test_indirect_texture_role_selection(self):
        self.assertEqual(role_for('Human.body',['Human'],['young_lightskinned_female_diffuse6.png']),'skin')
        self.assertEqual(role_for('Human.elvs_goddess_dress6',['Human.elvs_goddess_dress6'],['goddessdress6tex1.png']),'outfit')
        self.assertEqual(role_for('makeskinmaterial.002',['Human.long01'],['long01_diffuse.png']),'hair')
        self.assertIsNone(role_for('makeskinmaterial.001',['Human.high-poly'],['blue_eye.png']))
        self.assertIsNone(role_for('Human.body',['Human','Human.long01'],['young_lightskinned_female_diffuse6.png']))
        self.assertIsNone(role_for('Human.elvs_goddess_dress6',['Human.elvs_goddess_dress6'],['goddessdress6tex1.png','normals.png']))

    def test_receipt_rejects_changed_source(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)/'Athena_Styled_Continued.blend';p.write_bytes(b'copy')
            stamp=fingerprint(p,lambda:True)
            (p.parent/'ExistingRig.json').write_text(json.dumps(dict(candidate_sha256=stamp[-1],
                result=dict(manifest={'rig':'Human.rig'},clips={k:{} for k in CLIPS}))))
            self.assertEqual(source_receipt(p,stamp),{'rig':'Human.rig'})
            p.write_bytes(b'other')
            with self.assertRaises(ValueError):source_receipt(p,fingerprint(p,lambda:True))
    def test_identical_preview_rejected(self):
        import io
        with tempfile.TemporaryDirectory() as t:
            p=Path(t);a=p/'a.png';b=p/'b.png';o=p/'sheet.png'
            Image.new('RGBA',(384,512),(100,120,140,255)).save(a)
            b.write_bytes(a.read_bytes())
            ref=io.BytesIO();Image.new('RGB',(100,150)).save(ref,format='JPEG')
            with self.assertRaisesRegex(ValueError,'identical'):
                comparison(a,b,ref.getvalue(),o)
            Image.new('RGBA',(384,512),(120,130,140,255)).save(b)
            self.assertEqual(len(comparison(a,b,ref.getvalue(),o)),64)
            self.assertTrue(o.is_file())

    def test_visible_change_threshold(self):
        import io

        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            a=p/'a.png'
            b=p/'b.png'
            o=p/'sheet.png'

            base=Image.new('RGBA',(384,512),(100,120,140,255))
            base.save(a)

            base.putpixel((10,10),(255,10,10,255))
            base.save(b)

            self.assertFalse(render_difference(a,b)['visible_change'])

            ref=io.BytesIO()
            Image.new('RGB',(100,150)).save(ref,format='PNG')

            with self.assertRaisesRegex(ValueError,'Insufficient visible'):
                comparison(a,b,ref.getvalue(),o)

            self.assertEqual(
                len(comparison(a,b,ref.getvalue(),o,review=True)),
                64
            )

            Image.new('RGBA',(384,512),(145,120,100,255)).save(b)

            self.assertTrue(render_difference(a,b)['visible_change'])

    def test_output_only_voice_does_not_require_microphone(self):
        import ast,types,re

        source=(
            Path(__file__).resolve().parents[1]/'AthenaDesktop.pyw'
        ).read_text(encoding='utf-8-sig')

        tree=ast.parse(source)

        ns=dict(
            voice_enabled=types.SimpleNamespace(get=lambda:False),
            voice_output_enabled=types.SimpleNamespace(get=lambda:True),
            voice_pending=None,
            voice_kind=None,
            device_token='valid',
            PATTERN='valid',
            re=re
        )

        for name in ('speech_enabled','voice_say'):
            node=next(
                n for n in tree.body
                if isinstance(n,ast.FunctionDef) and n.name==name
            )

            exec(
                compile(
                    ast.Module(body=[node],type_ignores=[]),
                    '<voice-test>',
                    'exec'
                ),
                ns
            )

        ns['voice_say']('Test voice')

        self.assertEqual(ns['voice_pending'],'Test voice')

        ns['voice_output_enabled'].get=lambda:False
        ns['voice_pending']=None

        ns['voice_say']('Muted')

        self.assertIsNone(ns['voice_pending'])


if __name__=='__main__':unittest.main()
