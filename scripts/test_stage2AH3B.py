import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1])
)

from desktopPlanning import (
    prepare_plan,
    plan_from_report,
    format_plan,
    project_stamp,
    fetch_plan,
    digest,
    MAX_BYTES
)

from desktopTaskPolicy import animation_request


class PlanningTests(unittest.TestCase):

    def setUp(self):

        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

        self.ref = Path(self.tmp.name) / 'private.png'
        self.current = Path(self.tmp.name) / 'render.jpg'

        self.ref.write_bytes(b'\x89PNG\r\n\x1a\nA')
        self.current.write_bytes(b'\xff\xd8\xffB')

        self.payload = prepare_plan(
            self.ref,
            self.current,
            'Finish clothing',
            {
                'materials': 2,
                'objectNames': ['private']
            }
        )

    def result(self):

        return {
            'report': {
                'status': 'provisional_unreviewed',
                'question': self.payload['text'],

                'sources': [
                    {
                        'id': f'E{i}',
                        'sha256': digest(p),
                        'mimeType': p['mimeType']
                    }
                    for i, p in enumerate(
                        self.payload['files'], 1
                    )
                ],

                'observations': [
                    {
                        'id': 1,
                        'sourceId': 'E1',
                        'detail': 'Blue coat',
                        'locator': 'torso',
                        'kind': 'observed'
                    },
                    {
                        'id': 2,
                        'sourceId': 'E2',
                        'detail': 'Gray coat',
                        'locator': 'torso',
                        'kind': 'observed'
                    }
                ],

                'interpretations': [{
                    'refs': [1, 2],
                    'detail': (
                        'Consider changing the coat material; '
                        'compare a new render.'
                    )
                }],

                'contradictions': [],
                'missing': ['Back view'],
                'limitations': ['Single frame']
            }
        }

    def test_payload(self):

        self.assertTrue(self.payload['consent'])

        self.assertNotIn(
            'caseId', self.payload
        )

        self.assertNotIn(
            'private', str(self.payload)
        )

        self.assertIn(
            'Finish clothing',
            self.payload['text']
        )

        self.assertTrue(
            animation_request('Athena, plan animation')
        )

    def test_image_rejection(self):

        with self.assertRaises(ValueError):
            prepare_plan(
                self.ref, self.ref, 'goal', {}
            )

        self.current.write_bytes(b'bad')

        with self.assertRaises(ValueError):
            prepare_plan(
                self.ref, self.current, 'goal', {}
            )

        self.current.write_bytes(
            b'\xff\xd8\xff' + b'x' * MAX_BYTES
        )

        with self.assertRaises(ValueError):
            prepare_plan(
                self.ref, self.current, 'goal', {}
            )

    def test_cross_image_plan(self):

        plan = plan_from_report(
            self.payload,
            self.result()
        )

        self.assertEqual(
            plan['status'],
            'proposed_only'
        )

        self.assertEqual(
            len(plan['steps']), 1
        )

        self.assertIn(
            'NOT EXECUTED',
            format_plan(plan)
        )

    def test_single_source_not_a_correction(self):

        r = self.result()

        r['report']['interpretations'][0]['refs'] = [1]

        self.assertEqual(
            plan_from_report(
                self.payload, r
            )['steps'],
            []
        )

    def test_reject_bad_reference_or_digest(self):

        r = self.result()

        r['report']['sources'][0]['sha256'] = 'bad'

        with self.assertRaises(ValueError):
            plan_from_report(self.payload, r)

        r = self.result()

        r['report']['interpretations'][0]['refs'] = [1, 99]

        with self.assertRaises(ValueError):
            plan_from_report(self.payload, r)

    def test_wrong_question_and_reported_only(self):

        r = self.result()

        r['report']['question'] = 'wrong task'

        with self.assertRaises(ValueError):
            plan_from_report(self.payload, r)

        r = self.result()

        r['report']['observations'][1]['kind'] = 'reported'

        self.assertEqual(
            plan_from_report(
                self.payload, r
            )['steps'],
            []
        )

    def test_project_changed(self):

        p = Path(self.tmp.name) / 'scene.blend'

        p.write_bytes(b'original')

        stamp = project_stamp(p)

        p.write_bytes(b'changed project')

        self.assertNotEqual(
            project_stamp(p),
            stamp
        )

    def test_auth_and_cancel(self):

        calls = []

        def request(*args):
            calls.append('sent')
            return self.result()

        def verify(*args):
            raise PermissionError('denied')

        with self.assertRaises(PermissionError):
            fetch_plan(
                'https://example.org',
                request,
                'device',
                'oauth',
                self.payload,
                lambda: True,
                verify
            )

        self.assertEqual(calls, [])

        state = iter([True, True, False])

        with self.assertRaises(PermissionError):
            fetch_plan(
                'https://example.org',
                request,
                'device',
                'oauth',
                self.payload,
                lambda: next(state),
                lambda *a: None
            )

        self.assertEqual(calls, ['sent'])

        state = iter([True, False])

        with self.assertRaises(PermissionError):
            fetch_plan(
                'https://example.org',
                request,
                'device',
                'oauth',
                self.payload,
                lambda: next(state),
                lambda *a: None
            )

        self.assertEqual(calls, ['sent'])

        self.assertEqual(
            fetch_plan(
                'https://example.org',
                request,
                'device',
                'oauth',
                self.payload,
                lambda: True,
                lambda *a: None
            )['status'],
            'proposed_only'
        )


if __name__ == '__main__':
    unittest.main()
