import sys
import unittest

from pathlib import Path

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1])
)

from desktopWindowControl import (
    window_command,
    exe_name,
    inspect_window,
    supported,
    invoke_calculator,
    validate_snapshot,
    report
)


def snapshot():

    return {
        'status': 'inspected',
        'exe': 'CalculatorApp.exe',
        'window': '10',
        'process': '22',
        'start': '1234',
        'limited': False,
        'controls': [
            {
                'name': 'One',
                'id': 'num1Button',
                'type': 'ControlType.Button',
                'enabled': True,
                'offscreen': False
            }
        ]
    }


class WindowTests(unittest.TestCase):

    def test_commands(self):

        self.assertEqual(
            window_command('inspect application controls'),
            'inspect'
        )

        self.assertEqual(
            window_command('calculator control'),
            'calculator'
        )

        self.assertIsNone(
            window_command('inspect application')
        )

        self.assertIsNone(
            window_command('join the game')
        )

    def test_inspection(self):

        calls = []

        def bridge(args, active):

            calls.append(args)

            return snapshot()

        result = inspect_window(
            'CalculatorApp.exe',
            lambda: True,
            bridge
        )

        self.assertEqual(
            calls,
            [
                [
                    '-Action', 'inspect',
                    '-Exe', 'CalculatorApp.exe'
                ]
            ]
        )

        self.assertIn(
            'num1Button',
            report(result)
        )

    def test_target_mismatch(self):

        with self.assertRaises(ValueError):

            validate_snapshot(
                snapshot(),
                'blender.exe'
            )

    def test_blocked_processes(self):

        for name in (
            'consent.exe',
            'cmd.exe',
            'C:\\evil.exe',
            'pythonw.exe'
        ):

            with self.assertRaises(ValueError):

                exe_name(name)

    def test_noncalculator_and_duplicate(self):

        s = snapshot()
        s['exe'] = 'blender.exe'

        self.assertEqual(supported(s), [])

        s = snapshot()
        s['controls'] *= 2

        self.assertEqual(supported(s), [])

    def test_cancel(self):

        with self.assertRaises(PermissionError):

            invoke_calculator(
                snapshot(),
                'num1Button',
                lambda: False
            )

    def test_invoke(self):

        calls = []

        def bridge(args, active):

            calls.append(args)

            return {
                'status': 'invocation_sent',
                'id': 'num1Button'
            }

        result = invoke_calculator(
            snapshot(),
            'num1Button',
            lambda: True,
            bridge
        )

        self.assertIn(
            'outcome not verified',
            result
        )

        self.assertIn(
            '-ExpectedWindow',
            calls[0]
        )

        self.assertIn('10', calls[0])
        self.assertIn('num1Button', calls[0])

    def test_disabled_no_invocation(self):

        s = snapshot()
        s['controls'][0]['enabled'] = False

        with self.assertRaises(PermissionError):

            invoke_calculator(
                s,
                'num1Button',
                lambda: True
            )

    def test_target_unavailable(self):

        result = inspect_window(
            'blender.exe',
            lambda: True,
            lambda *_: {
                'status': 'unavailable_or_target_changed'
            }
        )

        self.assertIsNone(result)


if __name__ == '__main__':

    unittest.main()