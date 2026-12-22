import unittest
from desktopReliability import task_status

class Reliability(unittest.TestCase):

    def test_status_is_read_only(self):
        self.assertIn('working',task_status('task status',True,False))
        self.assertIn('approval',task_status('are you busy',True,True))
        self.assertIn('ready',task_status('desktop task status',False,False))
        self.assertIsNone(task_status('open blender',True,False))
