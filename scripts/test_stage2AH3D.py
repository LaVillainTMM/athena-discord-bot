import unittest,sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from desktopResources import (
    resource_query,
    public_topic,
    suggested_topic,
    resource_call,
    validate_results
)


class ResourceTests(unittest.TestCase):

    def test_public_topic(self):

        self.assertEqual(
            resource_query('Hey Athena, research resources: coat fabric'),
            'coat fabric'
        )

        self.assertIsNone(
            resource_query('research asset: fabric')
        )

        for value in (
            'C:\\private',
            'https://site.example',
            'me@example.com'
        ):
            with self.assertRaises(ValueError):
                public_topic(value)

        self.assertEqual(
            suggested_topic({
                'steps':[{'proposal':'private name coat'}]
            }),
            'cloth modeling fabric materials'
        )

    def test_cancel_and_request(self):

        calls=[]

        def request(url,body,token):
            calls.append(body)

            return {
                'query':'fabric',
                'status':'completed',
                'leads':[]
            }

        with self.assertRaises(PermissionError):
            resource_call(
                'https://example.com',
                request,
                'device','owner','fabric',
                lambda:False
            )

        self.assertEqual(calls,[])

        state=iter([True,False])

        with self.assertRaises(PermissionError):
            resource_call(
                'https://example.com',
                request,
                'device','owner','fabric',
                lambda:next(state)
            )

        self.assertEqual(calls,[{
            'action':'search',
            'query':'fabric',
            'consent':True,
            'ownerToken':'owner'
        }])

    def test_result_validation(self):

        row={
            'kind':'asset',
            'url':'https://polyhaven.com/a/fabric',
            'title':'Fabric',
            'snippet':'Unreviewed'
        }

        r={
            'query':'fabric',
            'status':'completed',
            'leads':[row]
        }

        self.assertEqual(
            validate_results(r,'fabric')['leads'],
            [row]
        )

        with self.assertRaises(ValueError):
            validate_results(r,'other')

        with self.assertRaises(ValueError):
            validate_results(
                dict(r,leads=[
                    dict(row,url='https://evil.example/fabric.zip')
                ]),
                'fabric'
            )

        with self.assertRaises(ValueError):
            resource_call(
                'https://example.com',
                lambda *a:None,
                'device','owner','fabric',
                lambda:True,
                row['url']
            )


if __name__=='__main__':
    unittest.main()
