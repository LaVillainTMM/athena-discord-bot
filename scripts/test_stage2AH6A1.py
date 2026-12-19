import unittest
from desktopDmHistory import call,format_page

CURSOR='555555555555555555'

ROW={
    'speaker':'owner',
    'text':'test',
    'at':'2025-01-01T00:00:00.000Z',
    'truncated':False
}


class DmHistoryTests(unittest.TestCase):

    def test_private_call(self):
        def request(url,body,token):
            self.assertEqual(
                url,
                'https://example.test/api/client/discord-dm-history'
            )
            self.assertEqual(
                body,{'cursor':None,'consent':True}
            )
            self.assertEqual(token,'oauth')

            return {
                'messages':[ROW],
                'nextCursor':None,
                'scanned':1
            }

        self.assertEqual(
            call(
                'https://example.test',request,'oauth'
            )['messages'],[ROW]
        )

    def test_no_device_credential(self):
        with self.assertRaises(PermissionError):
            call(
                'https://example.test',
                lambda *a:self.fail('request'),
                'athena_device_test'
            )

    def test_invalid_cursor(self):
        with self.assertRaises(ValueError):
            call(
                'https://example.test',
                lambda *a:self.fail('request'),
                'oauth','bad'
            )

    def test_invalid_rows(self):
        for row in (
            {**ROW,'speaker':'other'},
            {**ROW,'text':'x'*4001},
            {**ROW,'at':'invalid'}
        ):
            with self.assertRaises(ValueError):
                call(
                    'https://example.test',
                    lambda *a:{
                        'messages':[row],
                        'nextCursor':None,
                        'scanned':1
                    },
                    'oauth'
                )

    def test_empty_filtered_page(self):
        page={
            'messages':[],
            'nextCursor':CURSOR,
            'scanned':25
        }

        self.assertEqual(
            call(
                'https://example.test',
                lambda *a:page,
                'oauth'
            ),page
        )

        self.assertIn(
            'Older Discord DM history',
            format_page(page)
        )

    def test_speaker_display(self):
        page={
            'messages':[dict(ROW,speaker='athena'),ROW],
            'nextCursor':None,
            'scanned':2
        }

        message=format_page(page)

        self.assertIn('You: test',message)
        self.assertIn('Athena: test',message)
        self.assertIn(
            'End of available Discord DM history',
            message
        )