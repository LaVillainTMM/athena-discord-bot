import json,tempfile,unittest
from pathlib import Path
from desktopExistingCostume import design,receipt
from desktopEditing import fingerprint

class CostumeTest(unittest.TestCase):

    def test_reference_design_and_optional_accessories(self):

        self.assertEqual(
            design({
                'fields':{
                    'outfit':'#9d2624 red fabric',
                    'accessories':'earrings and cuffs'
                }
            }),
            {
                'color':'#9D2624',
                'cuffs':True,
                'earrings':True
            }
        )

        self.assertFalse(
            design({
                'fields':{
                    'outfit':'#9D2624'
                }
            })['cuffs']
        )

        with self.assertRaises(ValueError):

            design({
                'fields':{
                    'outfit':'red'
                }
            })

    def test_receipt_rejects_changed_hair_or_refs(self):

        with tempfile.TemporaryDirectory() as tmp:

            p=Path(tmp)/'Athena_Styled_Hair.blend'

            p.write_bytes(b'hair')

            stamp=fingerprint(p,lambda:True)

            refs=[{'id':'R1'}]

            h={
                'braids':2,
                'feathers':5,
                'digest':'fixture'
            }

            (p.parent/'Hair.json').write_text(
                json.dumps(dict(
                    candidate_sha256=stamp[-1],
                    references=refs,
                    hair=h
                ))
            )

            self.assertEqual(
                receipt(p,stamp,refs),
                h
            )

            with self.assertRaises(ValueError):

                receipt(p,stamp,[])

            p.write_bytes(b'different')

            with self.assertRaises(ValueError):

                receipt(
                    p,
                    fingerprint(p,lambda:True),
                    refs
                )

if __name__=='__main__':

    unittest.main()