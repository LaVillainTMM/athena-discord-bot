import json,tempfile,unittest
from pathlib import Path
from desktopEditing import fingerprint
from desktopExistingFace import receipt

class FaceReceiptTest(unittest.TestCase):
    def test_detail_receipt_binds_project_and_references(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'Athena_Styled_Detailed.blend'
            p.write_bytes(b'original')
            refs=[{'id':'R1','sha256':'saved'}]
            stamp=fingerprint(p,lambda:True)
            g={'name':'jewelry','digest':'proof'}

            (p.parent/'Details.json').write_text(json.dumps(dict(
                candidate_sha256=stamp[-1],
                references=refs,
                geometry=g
            )))

            self.assertEqual(receipt(p,stamp,refs),g)

            with self.assertRaises(ValueError):
                receipt(p,stamp,[])

            p.write_bytes(b'changed')

            with self.assertRaises(ValueError):
                receipt(p,fingerprint(p,lambda:True),refs)

if __name__=='__main__':
    unittest.main()