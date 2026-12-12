import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktopPerception import PerceptionSession, SESSION_SECONDS


class PerceptionTests(unittest.TestCase):
    def setUp(self):
        self.now = 10
        self.calls = 0
        self.app = 'notepad.exe'
        self.s = PerceptionSession(self.read, lambda: self.now)

    def read(self):
        self.calls += 1
        return self.app

    def test_default_off(self):
        self.assertIsNone(self.s.poll(True))
        self.assertEqual(self.calls, 0)

    def test_latest_and_transitions(self):
        self.s.start()
        self.assertEqual(self.s.poll(True), 'notepad.exe')
        self.s.poll(True)
        self.app = 'mspaint.exe'
        self.assertEqual(self.s.poll(True), 'mspaint.exe')
        self.assertEqual(self.s.changes, 2)

    def test_stop_clears_and_blocks(self):
        self.s.start()
        self.s.poll(True)
        self.s.stop()
        self.assertIsNone(self.s.latest)
        self.assertEqual(self.s.changes, 0)
        self.s.poll(True)
        self.assertEqual(self.calls, 1)

    def test_hidden_indicator_stops(self):
        self.s.start()
        self.s.poll(False)
        self.assertFalse(self.s.active)
        self.assertEqual(self.calls, 0)

    def test_expiration(self):
        self.s.start()
        self.now += SESSION_SECONDS
        self.s.poll(True)
        self.assertFalse(self.s.active)
        self.assertEqual(self.calls, 0)

    def test_invalid_or_unavailable_clears(self):
        self.s.start()
        self.s.poll(True)
        for value in (None, r'C:\Private\app.exe', 'bad\n.exe', 'document.txt'):
            self.app = value
            self.assertIsNone(self.s.poll(True))
            self.assertIsNone(self.s.latest)

    def test_reader_failure_stops(self):
        def fail():
            raise OSError('unavailable')
        self.s.reader = fail
        self.s.start()
        self.assertIsNone(self.s.poll(True))
        self.assertFalse(self.s.active)


if __name__ == '__main__':
    unittest.main()
