import json,tempfile,unittest
from pathlib import Path
from desktopExistingHair import design,receipt
from desktopEditing import fingerprint

class HairTests(unittest.TestCase):

    def test_design_requires_saved_color_and_features(self):

        self.assertEqual(
            design({
                'fields':{
                    'hair':'#a64024 copper braids',
                    'accessories':'feathers'
                }
            }),
            {'color':'#A64024'}
        )

        with self.assertRaises(ValueError):
            design({'fields':{'hair':'red braids'}})

    def test_receipt_binds_exact_facial_candidate_and_refs(self):

        with tempfile.TemporaryDirectory() as tmp:

            p=Path(tmp)/'Athena_Styled_Facial.blend'
            p.write_bytes(b'original')

            stamp=fingerprint(p,lambda:True)

            refs=[{'id':'R1'}]
            face={'mask_vertices':8}

            (p.parent/'Face.json').write_text(
                json.dumps(dict(
                    candidate_sha256=stamp[-1],
                    references=refs,
                    face=face
                ))
            )

            self.assertEqual(
                receipt(p,stamp,refs),
                face
            )

            with self.assertRaises(ValueError):
                receipt(p,stamp,[])

            p.write_bytes(b'changed')

            with self.assertRaises(ValueError):
                receipt(p,fingerprint(p,lambda:True),refs)

if __name__=='__main__':
    unittest.main()