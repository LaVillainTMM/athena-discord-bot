import unittest
from desktopHandoff import mobile_launch_intent, mobile_target

class AndroidRoutingTests(unittest.TestCase):
    def test_phone_voice_and_text(self):
        self.assertEqual(mobile_launch_intent('Athena, open OneNote on my phone'), 'OneNote')
        self.assertEqual(mobile_launch_intent('Start Dragon Ball Legends on Android'), 'Dragon Ball Legends')

    def test_windows_and_chat_unchanged(self):
        self.assertIsNone(mobile_launch_intent('Open Blender on my desktop'))
        self.assertIsNone(mobile_launch_intent('Tell me about my phone'))
        self.assertEqual(mobile_launch_intent('Open https://example.org on my phone'), '')

    def test_no_ambiguous_target(self):
        phone={'id':'a'*24,'label':'Phone','platform':'android','profile':'mobile'}
        self.assertEqual(mobile_target([phone,{'platform':'windows'}]), phone)
        with self.assertRaises(ValueError): mobile_target([])
        with self.assertRaises(ValueError): mobile_target([phone,dict(phone,id='b'*24)])

if __name__=='__main__':
    unittest.main()
