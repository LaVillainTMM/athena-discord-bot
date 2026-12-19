"""Local source diagnostics and approved JSON repair."""

import hashlib
import json
import os
import tempfile
import warnings

from pathlib import Path
from desktopWorkflows import selected, reparse

MAX_FILE = 262144
MAX_ENTRIES = 250
MAX_FILES = 32

SUFFIXES = {'.py', '.json'}

SKIP = {
    '.git', 'node_modules', 'venv',
    '.venv', '__pycache__', 'dist', 'build'
}


def repair_command(key):
    return {
        'diagnose application source': 'diagnose',
        'repair json configuration': 'json'
    }.get(key)


def check(active):
    if not active():
        raise PermissionError('Canceled')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read_source(path, active):

    check(active)

    p = selected(path, False)

    if p.suffix.lower() not in SUFFIXES:
        raise ValueError('Unsupported source type')

    before = p.stat()

    if before.st_size > MAX_FILE:
        raise ValueError('Source exceeds limit')

    with p.open('rb') as f:
        raw = f.read(MAX_FILE + 1)

    after = p.stat()

    if len(raw) > MAX_FILE or (
        before.st_size,
        before.st_mtime_ns
    ) != (
        after.st_size,
        after.st_mtime_ns
    ):
        raise ValueError('Source changed or exceeds limit')

    check(active)

    return p, raw


def unique(pairs):

    obj = {}

    for k, v in pairs:

        if k in obj:
            raise ValueError('Duplicate JSON key')

        obj[k] = v

    return obj


def no_constant(_):
    raise ValueError('Non-finite JSON constant')


def parse_json(raw):

    return json.loads(
        raw.decode('utf-8-sig'),
        object_pairs_hook=unique,
        parse_constant=no_constant
    )


# ============================================================
# SUPPORTED AUTOMATIC JSON REPAIR
# ============================================================

def trailing_candidate(raw):

    text = raw.decode('utf-8-sig')

    try:

        parse_json(raw)
        return None

    except json.JSONDecodeError:
        pass

    drops = []

    quoted = escaped = False

    prev = ''

    for i, c in enumerate(text):

        if quoted:

            if escaped:
                escaped = False

            elif c == '\\':
                escaped = True

            elif c == '"':
                quoted = False
                prev = c

            continue

        if c == '"':

            quoted = True

        elif c == ',' and prev not in (
            '', '[', '{', ',', ':'
        ):

            j = i + 1

            while j < len(text) and text[j] in ' \t\r\n':
                j += 1

            if j < len(text) and text[j] in ']}':

                drops.append(i)

                if len(drops) > 40:
                    raise ValueError('Repair exceeds limit')

        if c not in ' \t\r\n':
            prev = c

    if not drops:
        raise ValueError('No supported trailing-comma repair')

    removed = set(drops)

    fixed = ''.join(
        c for i, c in enumerate(text)
        if i not in removed
    )

    candidate = (
        b'\xef\xbb\xbf'
        if raw.startswith(b'\xef\xbb\xbf')
        else b''
    ) + fixed.encode('utf-8')

    parse_json(candidate)

    positions = [
        (
            text.count('\n', 0, i) + 1,
            i - text.rfind('\n', 0, i)
        )
        for i in drops
    ]

    return candidate, positions


# ============================================================
# STATIC APPLICATION SOURCE DIAGNOSTICS
# ============================================================

def diagnose_file(path, active):

    p, raw = read_source(path, active)

    if p.suffix.lower() == '.py':

        try:

            with warnings.catch_warnings():

                warnings.simplefilter(
                    'ignore',
                    SyntaxWarning
                )

                compile(
                    raw,
                    'selected.py',
                    'exec',
                    dont_inherit=True
                )

            return 'Python syntax compiled; code not executed'

        except SyntaxError as e:

            return (
                f'Python syntax error at line {e.lineno or 0}, '
                f'column {e.offset or 0}'
            )

        except (ValueError, UnicodeError, RecursionError):

            return 'Python source cannot be statically checked'

    try:

        parse_json(raw)

        return 'JSON strict parse passed'

    except json.JSONDecodeError as e:

        try:

            candidate = trailing_candidate(raw)

            if candidate:

                return (
                    f'JSON syntax error at {e.lineno}:{e.colno}; '
                    'trailing-comma repair candidate'
                )

        except (ValueError, UnicodeError, RecursionError):
            pass

        return (
            f'JSON syntax error at {e.lineno}:{e.colno}; '
            'unsupported automatic repair'
        )

    except (ValueError, UnicodeError, RecursionError):

        return (
            'JSON rejected (encoding, duplicate key, '
            'nesting or non-finite constant)'
        )


def scan_project(folder, active):

    root = selected(folder, True)

    stack = [(root, 0)]

    count = 0
    results = []

    while (
        stack
        and count < MAX_ENTRIES
        and len(results) < MAX_FILES
    ):

        check(active)

        parent, depth = stack.pop()

        if reparse(parent):
            continue

        with os.scandir(parent) as entries:

            for e in entries:

                check(active)

                count += 1

                p = Path(e.path)

                try:

                    if (
                        not e.name.startswith('.')
                        and e.name.lower() not in SKIP
                        and not reparse(p)
                    ):

                        if (
                            e.is_dir(follow_symlinks=False)
                            and depth < 2
                        ):

                            stack.append(
                                (p, depth + 1)
                            )

                        elif (
                            e.is_file(follow_symlinks=False)
                            and p.suffix.lower() in SUFFIXES
                        ):

                            label = ''.join(
                                c if c.isprintable() else '?'
                                for c in p.relative_to(root).as_posix()
                            )[:180]

                            try:

                                findings = diagnose_file(
                                    p,
                                    active
                                )

                            except PermissionError:
                                raise

                            except (OSError, ValueError, UnicodeError):

                                findings = 'File unavailable or exceeds limits'

                            results.append(
                                label + ' | ' + findings
                            )

                except PermissionError:
                    raise

                except OSError:
                    pass

                if (
                    count >= MAX_ENTRIES
                    or len(results) >= MAX_FILES
                ):
                    break

    check(active)

    return '\n'.join([
        f'Static source diagnostics: {len(results)} files; {count} entries checked.',
        *results,
        'Bounded scan: Python and JSON only, at most two nested directories.',
        'No code executed, no test suite run, no project file changed.'
    ])


# ============================================================
# REPAIR PLAN GENERATION
# ============================================================

def plan_and_bytes(source, folder, active):

    p, raw = read_source(source, active)

    if p.suffix.lower() != '.json':
        raise ValueError('Only JSON repair supported')

    root = selected(folder, True)

    if root == p.parent or p.parent in root.parents:

        raise ValueError(
            'Choose an output folder outside the source directory'
        )

    change = trailing_candidate(raw)

    if change is None:
        return None, None

    candidate, positions = change

    dest = root / (
        p.stem[:80]
        + '.repaired-'
        + digest(candidate)[:12]
        + '.json'
    )

    if dest.exists() or dest.is_symlink():
        raise FileExistsError('Output already exists')

    check(active)

    return dict(
        source=str(p),
        folder=str(root),
        output=str(dest),
        before=digest(raw),
        after=digest(candidate),
        positions=positions
    ), candidate


def prepare_json_repair(source, folder, active):

    return plan_and_bytes(
        source,
        folder,
        active
    )[0]


def describe(plan):

    return '\n'.join([
        'Source: ' + plan['source'],
        'Source SHA-256: ' + plan['before'],
        'Destination (new file only): ' + plan['output'],
        'Candidate SHA-256: ' + plan['after'],
        'Remove exactly these trailing commas (line:column): '
        + ', '.join(
            f'{a}:{b}' for a, b in plan['positions']
        ),
        'Candidate strict JSON parse passed. Application functionality not tested.'
    ])


# ============================================================
# APPROVED REPAIR EXECUTION AND OUTPUT VERIFICATION
# ============================================================

def apply_repair(approved, active):

    check(active)

    plan, raw = plan_and_bytes(
        approved['source'],
        approved['folder'],
        active
    )

    if plan != approved:
        raise ValueError('Source or approved candidate changed')

    root = selected(
        plan['folder'],
        True
    )

    dest = Path(plan['output'])

    fd, tmp = tempfile.mkstemp(
        prefix='athena-repair-',
        dir=root
    )

    temp = Path(tmp)

    try:

        with os.fdopen(fd, 'wb') as f:

            f.write(raw)
            f.flush()
            os.fsync(f.fileno())

        _, current = read_source(
            plan['source'],
            active
        )

        if digest(current) != plan['before']:

            raise ValueError(
                'Original changed before publication'
            )

        selected(root, True)

        check(active)

        # Publish a complete file exclusively.
        # Never overwrite an existing application file.

        os.link(temp, dest)

        check(active)

        _, verified = read_source(
            dest,
            active
        )

        if digest(verified) != plan['after']:
            raise ValueError('Output digest mismatch')

        parse_json(verified)

        check(active)

        return (
            'Verified repaired JSON copy: '
            + str(dest)
            + '\nSHA-256: '
            + digest(verified)
            + '\nOriginal was not modified by Athena. '
              'Application behavior has not been tested.'
        )

    finally:

        temp.unlink(missing_ok=True)