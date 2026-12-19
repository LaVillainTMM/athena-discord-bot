import json
import os
import re
import secrets
import tempfile

from pathlib import Path

from desktopExperience import scope_key, protect, unprotect

from desktopWorkflows import (
    inspect_project,
    inspect_zip,
    controller_slots,
    selected
)

from desktopTaskPolicy import project_inventory

from desktopWindowControl import (
    exe_name,
    inspect_window,
    report as window_report
)

COMMANDS = {
    'plan application repair':'repair',
    'plan mod installation':'mods',
    'plan player 2':'player2',
    'plan player two':'player2',
    'plan blender workflow':'blender',
    'plan application controls':'window',
    'task checkpoint':'status',
    'resume task plan':'resume',
    'discard task checkpoint':'discard'
}

MAX_BYTES = 131072
LIMIT = 4000
ERRORS = {
    'permission',
    'timeout',
    'invalid_input',
    'io',
    'operation_failed'
}


def orchestration_command(key):
    return COMMANDS.get(key)


def active_check(active):
    if not active():
        raise PermissionError('Canceled')


def clean(value, limit):
    return (
        isinstance(value, str)
        and 1 <= len(value) <= limit
        and value.isprintable()
    )


def path_ok(value):
    return (
        clean(value, 1024)
        and Path(value).is_absolute()
    )


# ============================================================
# TASK PLAN VALIDATION
# ============================================================

def validate_plan(plan):

    if not isinstance(plan, dict):
        raise ValueError('Invalid plan')

    kind = plan.get('kind')

    fields = {
        'repair': {'kind','app','project'},
        'mods': {'kind','app','archives'},
        'player2': {'kind','app'},
        'blender': {'kind','project','reference'},
        'window': {'kind','app','exe'}
    }

    if (
        not isinstance(kind, str)
        or kind not in fields
        or set(plan) != fields[kind]
    ):
        raise ValueError('Unsupported plan')

    if 'app' in plan and not clean(plan['app'], 100):
        raise ValueError('Invalid application name')

    if kind == 'window':
        exe_name(plan['exe'])

    for field in ('project','reference'):

        if field in plan and not path_ok(plan[field]):
            raise ValueError('Invalid selected path')

    if kind == 'mods':

        items = plan['archives']

        if (
            not isinstance(items, list)
            or not 1 <= len(items) <= 4
            or any(
                not path_ok(p)
                or Path(p).suffix.lower() != '.zip'
                for p in items
            )
            or len(set(p.casefold() for p in items)) != len(items)
        ):
            raise ValueError('Select 1 to 4 unique ZIP archives')

    return plan


def step_names(plan):

    validate_plan(plan)
    kind = plan['kind']

    if kind == 'repair':
        return [
            'project_inventory',
            'installed_application'
        ]

    if kind == 'mods':
        return ['installed_application'] + [
            'archive_' + str(i + 1)
            for i in range(len(plan['archives']))
        ]

    if kind == 'player2':
        return [
            'installed_application',
            'controller_slots'
        ]

    if kind == 'window':
        return [
            'installed_application',
            'window_controls'
        ]

    return [
        'blender_assets',
        'installed_application'
    ]


def description(plan):

    labels = {
        'project_inventory':
            'Inspect selected project files and manifest',

        'installed_application':
            'Discover installed application',

        'controller_slots':
            'Inspect local XInput controller slots',

        'blender_assets':
            'Inspect selected Blender project/reference metadata',

        'window_controls':
            'Inspect selected foreground application control labels and IDs'
    }

    lines = ['Plan type: ' + plan['kind']]

    for key in ('app','exe','project','reference'):

        if key in plan:
            lines.append(key + ': ' + plan[key])

    for path in plan.get('archives', []):
        lines.append('Archive: ' + path)

    for i, name in enumerate(step_names(plan), 1):

        lines.append(
            str(i) + '. ' + labels.get(
                name,
                'Inspect ZIP ' + name.split('_')[-1]
            )
        )

    return '\n'.join(lines)


# ============================================================
# CHECKPOINT VALIDATION
# ============================================================

def validate_record(r):

    if (
        not isinstance(r, dict)
        or set(r) != {
            'id','attempt','plan','state','receipts','error'
        }
        or not isinstance(r['id'], str)
        or not re.fullmatch(r'[a-f0-9]{24}', r['id'])
        or type(r['attempt']) is not int
        or not 1 <= r['attempt'] <= 9999
        or r['state'] not in ('running','paused','complete')
        or not isinstance(r['receipts'], list)
    ):
        raise ValueError('Invalid task checkpoint')

    steps = step_names(r['plan'])
    rows = r['receipts']

    if len(rows) > len(steps):
        raise ValueError('Invalid task progress')

    for i, row in enumerate(rows):

        if (
            not isinstance(row, dict)
            or set(row) != {'step','outcome','detail'}
            or row['step'] != steps[i]
            or row['outcome'] not in ('observed','needs_review')
            or not isinstance(row['detail'], str)
            or not 1 <= len(row['detail']) <= LIMIT
        ):
            raise ValueError('Invalid task receipt')

    if r['state'] == 'complete':

        if len(rows) != len(steps) or r['error'] is not None:
            raise ValueError('Incomplete checkpoint')

    elif r['state'] == 'paused':

        if len(rows) >= len(steps) or r['error'] not in ERRORS:
            raise ValueError('Invalid pause')

    elif r['error'] is not None:
        raise ValueError('Invalid running checkpoint')

    return r


# ============================================================
# ENCRYPTED OWNER-SCOPED STORAGE
# ============================================================

class CheckpointStore:

    def __init__(self, folder, scope, seal=protect, unseal=unprotect):

        if not re.fullmatch(r'[a-f0-9]{64}', scope):
            raise ValueError('Invalid scope')

        self.path = Path(folder) / (
            'orchestrator-' + scope + '.dpapi'
        )

        self.scope = (
            'orchestrator:' + scope
        ).encode('ascii')

        self.seal = seal
        self.unseal = unseal

    def safe(self):

        for p in (self.path, *self.path.parents):

            if p.is_symlink() or (
                p.exists()
                and getattr(
                    p.lstat(),
                    'st_file_attributes',
                    0
                ) & 0x400
            ):
                raise ValueError('Reparse storage path')

    def load(self):

        self.safe()

        if not self.path.exists():
            return None

        with self.path.open('rb') as f:
            raw = f.read(MAX_BYTES + 1)

        if len(raw) > MAX_BYTES:
            raise ValueError('Checkpoint exceeds limits')

        plain = self.unseal(raw, self.scope)

        if len(plain) > MAX_BYTES:
            raise ValueError('Checkpoint exceeds limits')

        return validate_record(json.loads(plain))

    def save(self, record, active):

        active_check(active)
        validate_record(record)
        self.safe()

        raw = self.seal(
            json.dumps(
                record,
                ensure_ascii=False
            ).encode('utf-8'),
            self.scope
        )

        if len(raw) > MAX_BYTES:
            raise ValueError('Checkpoint exceeds limits')

        self.path.parent.mkdir(
            parents=True,
            exist_ok=True
        )

        self.safe()

        fd, name = tempfile.mkstemp(
            prefix='orchestration-',
            dir=self.path.parent
        )

        try:

            with os.fdopen(fd, 'wb') as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())

            active_check(active)

            os.replace(name, self.path)

        finally:

            Path(name).unlink(missing_ok=True)

    def discard(self, expected, active):

        active_check(active)

        if self.load() != expected:
            raise ValueError('Checkpoint changed')

        self.safe()
        active_check(active)

        self.path.unlink(missing_ok=True)


def checkpoint_for(api, owner, device):

    return CheckpointStore(
        Path(os.environ['LOCALAPPDATA']) / 'Athena',
        scope_key(api, owner, device)
    )


# ============================================================
# AUTHORIZED APPLICATION OPERATIONS
# ============================================================

def execute_step(step, plan, active, discovery):

    active_check(active)

    if step not in step_names(plan):
        raise ValueError('Step not authorized by plan')

    if step == 'project_inventory':

        return (
            'observed',
            inspect_project(plan['project'], active)
        )

    if step == 'installed_application':

        name = plan.get('app', 'Blender')

        kind, _, title = discovery(name)

        active_check(active)

        if kind not in ('exe','app','steam'):

            return (
                'needs_review',
                'Installed application not verified; check exact installed name.'
            )

        return (
            'observed',
            'Application discovered: '
            + str(title)[:180]
            + '. Not launched or health-tested.'
        )

    if step.startswith('archive_'):

        idx = int(step.split('_')[1]) - 1

        return (
            'needs_review',
            inspect_zip(plan['archives'][idx], active)
        )

    if step == 'controller_slots':

        slots = controller_slots()

        active_check(active)

        return (
            'needs_review',

            'XInput slots: '
            + (
                'unavailable'
                if slots is None
                else ', '.join(map(str, slots))
                or 'none detected'
            )
            + '. No Athena-controlled controller or multiplayer mode verified.'
        )

    if step == 'window_controls':

        snapshot = inspect_window(
            plan['exe'],
            active
        )

        return (
            'observed'
            if snapshot is not None
            else 'needs_review',

            window_report(snapshot)
        )

    if step == 'blender_assets':

        project = selected(
            plan['project'],
            False
        )

        reference = selected(
            plan['reference'],
            False
        )

        result = project_inventory(
            project,
            reference
        )

        active_check(active)

        return (
            'observed',
            json.dumps(result, ensure_ascii=False)
            + '\nReference and project files inspected by metadata only; '
              'not rendered or edited.'
        )

    raise ValueError('Unsupported adapter')


def failure(error):

    if isinstance(error, PermissionError):
        return 'permission'

    if isinstance(error, TimeoutError):
        return 'timeout'

    if isinstance(error, ValueError):
        return 'invalid_input'

    if isinstance(error, OSError):
        return 'io'

    return 'operation_failed'


# ============================================================
# MULTI-STEP EXECUTION ENGINE
# ============================================================

def run_plan(
    plan,
    store,
    expected,
    resume,
    owner,
    auth,
    active,
    executor
):

    active_check(active)
    validate_plan(plan)

    if auth() != owner:
        raise PermissionError('Owner changed')

    if store.load() != expected:
        raise ValueError('Checkpoint changed; select again')

    if resume:

        if (
            expected is None
            or expected['state'] == 'complete'
            or expected['plan'] != plan
        ):
            raise ValueError('No resumable task')

        record = dict(
            id=expected['id'],
            attempt=expected['attempt'] + 1,
            plan=plan,
            state='running',
            receipts=[],
            error=None
        )

    else:

        record = dict(
            id=secrets.token_hex(12),
            attempt=1,
            plan=plan,
            state='running',
            receipts=[],
            error=None
        )

    # Resume repeats read-only checks to prevent stale results.

    store.save(record, active)

    for step in step_names(plan):

        active_check(active)

        if auth() != owner:
            raise PermissionError('Owner changed')

        active_check(active)

        try:

            outcome, detail = executor(
                step,
                plan,
                active
            )

            if (
                outcome not in ('observed','needs_review')
                or not isinstance(detail, str)
                or not detail
            ):
                raise ValueError('Invalid adapter receipt')

        except Exception as error:

            active_check(active)

            record.update(
                state='paused',
                error=failure(error)
            )

            store.save(record, active)

            return record

        active_check(active)

        record['receipts'].append(
            dict(
                step=step,
                outcome=outcome,
                detail=detail[:LIMIT]
            )
        )

        store.save(record, active)

    active_check(active)

    record['state'] = 'complete'

    store.save(record, active)

    return record


def checkpoint_report(record):

    if record is None:
        return 'No private orchestration checkpoint.'

    validate_record(record)

    total = len(step_names(record['plan']))

    lines = [
        f"Task {record['id']} | attempt {record['attempt']} | {record['state']}",

        f"Inspection steps recorded: {len(record['receipts'])}/{total}",

        description(record['plan'])
    ]

    for row in record['receipts']:

        lines.append(
            row['step']
            + ' | '
            + row['outcome']
            + '\n'
            + row['detail']
        )

    if record['state'] == 'running':

        lines.append(
            'This is a saved checkpoint, not proof a task is still running.'
        )

    if record['error']:

        lines.append(
            'Paused: ' + record['error']
        )

    lines.append(
        'No application repair, installation, game input or Blender edit performed.'
    )

    return '\n\n'.join(lines)
