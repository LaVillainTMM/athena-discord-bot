import sys
import tempfile
import unittest

from unittest.mock import patch
from pathlib import Path

sys.path.insert(
    0,
    str(Path(__file__).resolve().parents[1])
)

from desktopOrchestrator import (
    orchestration_command,
    step_names,
    run_plan,
    CheckpointStore,
    execute_step,
    checkpoint_report,
    validate_record
)


class Tests(unittest.TestCase):

    def setUp(self):

        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)

        self.store = CheckpointStore(
            self.temp.name,
            'a' * 64,
            lambda raw, _: raw,
            lambda raw, _: raw
        )

        self.plan = {
            'kind':'player2',
            'app':'Tekken 8'
        }

        self.active = lambda: True
        self.auth = lambda: 'owner'
        self.calls = []

    def run_new(self, executor=None):

        return run_plan(
            self.plan,
            self.store,
            None,
            False,
            'owner',
            self.auth,
            self.active,
            executor or self.observe
        )

    def observe(self, step, plan, active):

        self.calls.append(step)

        return 'observed', 'test observation'

    def test_routing(self):

        self.assertEqual(
            orchestration_command('plan player two'),
            'player2'
        )

        self.assertIsNone(
            orchestration_command('join the game')
        )

        self.assertIsNone(
            orchestration_command('inspect app controls')
        )

    def test_order_and_checkpoint(self):

        r = self.run_new()

        self.assertEqual(
            self.calls,
            step_names(self.plan)
        )

        self.assertEqual(r['state'], 'complete')
        self.assertEqual(self.store.load(), r)

        self.assertIn(
            '2/2',
            checkpoint_report(r)
        )

    def test_failure_pause(self):

        def fail(step, plan, active):

            if step == 'controller_slots':
                raise OSError()

            return self.observe(
                step,
                plan,
                active
            )

        r = self.run_new(fail)

        self.assertEqual(r['state'], 'paused')
        self.assertEqual(len(r['receipts']), 1)
        self.assertEqual(r['error'], 'io')

    def test_resume_rechecks(self):

        def fail(*_):
            raise ValueError()

        old = self.run_new(fail)

        r = run_plan(
            self.plan,
            self.store,
            old,
            True,
            'owner',
            self.auth,
            self.active,
            self.observe
        )

        self.assertEqual(r['id'], old['id'])
        self.assertEqual(r['attempt'], 2)

        self.assertEqual(
            self.calls,
            step_names(self.plan)
        )

    def test_stale_checkpoint(self):

        self.run_new()

        with self.assertRaises(ValueError):
            self.run_new()

    def test_owner_mismatch(self):

        self.auth = lambda: 'other'

        with self.assertRaises(PermissionError):
            self.run_new()

        self.assertIsNone(self.store.load())

    def test_cancel_preserves_progress(self):

        current = [True]
        self.active = lambda: current[0]

        def cancel(step, plan, active):

            if step == 'controller_slots':
                current[0] = False

            return 'observed', 'test'

        with self.assertRaises(PermissionError):
            self.run_new(cancel)

        self.assertEqual(
            len(self.store.load()['receipts']),
            1
        )

        self.assertEqual(
            self.store.load()['state'],
            'running'
        )

    def test_unauthorized_step(self):

        with self.assertRaises(ValueError):

            execute_step(
                'shell',
                self.plan,
                self.active,
                lambda _: None
            )

    def test_missing_application_not_verified(self):

        outcome, detail = execute_step(
            'installed_application',
            self.plan,
            self.active,
            lambda _: ('error','','No match')
        )

        self.assertEqual(outcome, 'needs_review')
        self.assertIn('not verified', detail)

    def test_tampered_receipt(self):

        r = self.run_new()

        r['receipts'][0]['step'] = 'unapproved'

        with self.assertRaises(ValueError):
            validate_record(r)

    def test_window_step(self):

        plan = {
            'kind':'window',
            'app':'Blender',
            'exe':'blender.exe'
        }

        self.assertEqual(
            step_names(plan),
            [
                'installed_application',
                'window_controls'
            ]
        )

        with patch(
            'desktopOrchestrator.inspect_window',
            return_value=None
        ):

            outcome, detail = execute_step(
                'window_controls',
                plan,
                self.active,
                lambda _: None
            )

        self.assertEqual(outcome, 'needs_review')
        self.assertIn('unavailable', detail)

    def test_discard(self):

        r = self.run_new()

        self.store.discard(r, self.active)

        self.assertIsNone(self.store.load())


if __name__ == '__main__':
    unittest.main()
