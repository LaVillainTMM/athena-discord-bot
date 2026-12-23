import json,tempfile,unittest
from pathlib import Path
from desktopEditing import fingerprint
from desktopExistingDetails import receipt


class ExistingDetailsTests(unittest.TestCase):

    def test_bound_receipt(self):

        with tempfile.TemporaryDirectory() as tmp:

            p=Path(tmp)/'Athena_Styled_Refined.blend'
            p.write_bytes(b'original')

            refs=[{'id':'R1','sha256':'saved'}]

            stamp=fingerprint(p,lambda:True)

            (p.parent/'Appearance.json').write_text(
                json.dumps(dict(
                    candidate_sha256=stamp[-1],
                    references=refs,
                    result={'materials':'verified'},
                    visual_metrics={},
                    viewport='Material Preview'
                ))
            )

            self.assertEqual(
                receipt(p,stamp,refs),
                {'materials':'verified'}
            )

            with self.assertRaises(ValueError):
                receipt(p,stamp,[])

            p.write_bytes(b'changed')

            with self.assertRaises(ValueError):
                receipt(p,fingerprint(p,lambda:True),refs)


if __name__=='__main__':
    unittest.main()