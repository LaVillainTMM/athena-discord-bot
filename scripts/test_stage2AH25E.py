import copy,json,tempfile,unittest
from pathlib import Path
from desktopExistingAppearance import colors,role_for,plan_for,source_receipt,comparison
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
        self.assertEqual(plan_for({'fields':fields},inv),[{'role':'hair','material':'Hair','color':'#A64024','factor':.40}])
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

if __name__=='__main__':unittest.main()
