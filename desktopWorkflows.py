"""Local inspection adapters. No execution of supplied files or input injection."""

import json
import ntpath
import os
import re
import stat
import struct
import sys
import zipfile
from pathlib import Path, PureWindowsPath

MAX_SCAN = 400
MAX_ZIP_ENTRIES = 5000
MAX_ZIP_INDEX = 8 * 1024 * 1024

SKIP = {
    '.git', 'node_modules', '.venv',
    'venv', '__pycache__'
}

EXEC = {
    '.exe', '.dll', '.msi', '.bat', '.cmd',
    '.ps1', '.vbs', '.js', '.py', '.scr',
    '.com', '.jar'
}


def workflow_command(key):

    s = re.sub(r'^(?:hey )?athena ', '', key)

    if (
        s in (
            'join game',
            'join the game',
            'play as player 2',
            'game readiness',
            'join the game and play me as player 2'
        )
        or re.match(r'^(?:join|play)\b', s)
        and re.search(r'\bplayer (?:2|two)\b', s)
    ):
        return 'game'

    if (
        s.startswith('inspect application')
        or re.search(r'\b(?:fix|repair|diagnose)\b', s)
        and re.search(r'\b(?:application|mod manager)\b', s)
    ):
        return 'repair'

    if (
        s.startswith('inspect mod pack')
        or re.search(r'\bmod (?:pack|packs)\b', s)
        and re.search(r'\b(?:install|configure|set up|inspect)\b', s)
    ):
        return 'mods'

    return None


def check(active):

    if not active():
        raise PermissionError('Canceled')


def reparse(p):

    st = p.lstat()

    return stat.S_ISLNK(st.st_mode) or bool(
        getattr(st, 'st_file_attributes', 0) & 0x400
    )


def selected(path, directory):

    p = Path(path).absolute()

    if str(p).startswith(('\\\\', '//')) or p == p.parent:
        raise ValueError('Select a local file or specific folder')

    for part in (p, *p.parents):
        if reparse(part):
            raise ValueError('Links and reparse points are unsupported')

    if not (p.is_dir() if directory else p.is_file()):
        raise ValueError('Wrong selection type')

    return p


def display(s):

    return ''.join(
        c if c.isprintable() else '?'
        for c in str(s)
    )[:180]


# APPLICATION PROJECT INSPECTION

def inspect_project(path, active):

    check(active)

    root = selected(path, True)
    stack = [(root, 0)]
    names, skipped = [], 0
    scanned = 0
    limited = False

    while stack and scanned < MAX_SCAN:

        check(active)

        parent, depth = stack.pop()

        if reparse(parent):
            skipped += 1
            continue

        with os.scandir(parent) as entries:

            for e in entries:

                check(active)
                scanned += 1
                p = Path(e.path)

                if (
                    e.name.startswith('.')
                    or e.name.lower() in SKIP
                    or reparse(p)
                ):
                    skipped += 1

                elif e.is_dir(follow_symlinks=False):

                    if depth < 2:
                        stack.append((p, depth + 1))
                    else:
                        limited = True

                elif e.is_file(follow_symlinks=False):

                    names.append(
                        p.relative_to(root).as_posix()
                    )

                if scanned >= MAX_SCAN:
                    limited = True
                    break

    lines = [
        'Application inspection (read-only)',
        'Folder: ' + display(root.name),
        f'Entries checked: {scanned}; files listed: {len(names)}; skipped: {skipped}',
        'Coverage limited: ' + ('yes' if limited else 'no')
    ]

    files = set(names)

    for marker in (
        'package.json',
        'pyproject.toml',
        'requirements.txt',
        'README.md',
        'CMakeLists.txt'
    ):

        if marker in files:
            lines.append('Detected: ' + marker)

    if 'package.json' in files:

        check(active)

        p = selected(root / 'package.json', False)

        if p.stat().st_size <= 131072:

            try:

                with p.open('rb') as f:
                    raw = f.read(131073)

                if len(raw) > 131072:
                    raise ValueError('Too large')

                data = json.loads(raw)

                if not isinstance(data, dict):
                    raise ValueError('Not an object')

                lines.append(
                    'package.json parses as an object.'
                )

                main = data.get('main')

                if isinstance(main, str):

                    win = PureWindowsPath(main)

                    if (
                        win.drive
                        or win.root
                        or '..' in win.parts
                        or ':' in main
                    ):
                        lines.append(
                            'Declared main path is not a safe relative path.'
                        )

                    elif win.as_posix() in files:

                        lines.append(
                            'Declared main file appears in inventory.'
                        )

                    else:

                        lines.append(
                            'Declared main not seen; may be missing or outside scan coverage.'
                        )

            except (ValueError, UnicodeError):

                lines.append(
                    'package.json is invalid or exceeds limits.'
                )

        else:

            lines.append(
                'package.json exceeds inspection limit.'
            )

    lines += ['Candidate files:']

    lines += [
        display(x)
        for x in sorted(names)[:40]
    ]

    if len(names) > 40:
        lines.append('Additional filenames omitted.')

    lines += [
        'Next: reproduce the failure in a disposable copy; inspect logs and source; '
        'approve an exact patch and verify the intended functions. No repairs applied.'
    ]

    check(active)

    return '\n'.join(lines)


# MOD ARCHIVE INSPECTION

def zip_index(p):

    with p.open('rb') as f:

        f.seek(0, 2)
        size = f.tell()
        f.seek(max(0, size - 65557))
        tail = f.read(65557)

    i = tail.rfind(b'PK\x05\x06')

    if (
        i < 0
        or len(tail) - i < 22
        or (
            i >= 20
            and tail[i-20:i-16] == b'PK\x06\x07'
        )
    ):
        raise ValueError('Invalid or ZIP64 archive')

    (
        _, disk, cd_disk, local, total,
        length, offset, comment
    ) = struct.unpack(
        '<4s4H2LH',
        tail[i:i+22]
    )

    if (
        disk
        or cd_disk
        or local != total
        or total > MAX_ZIP_ENTRIES
        or length > MAX_ZIP_INDEX
        or length == 0xffffffff
        or offset == 0xffffffff
        or i + 22 + comment != len(tail)
        or offset + length != size - len(tail) + i
    ):
        raise ValueError(
            'Unsupported ZIP layout or index limit'
        )

    return total


def member_key(name):

    s = name.replace('\\', '/').rstrip('/')
    w = PureWindowsPath(s)
    parts = s.split('/')

    reserved = {
        'CON', 'PRN', 'AUX', 'NUL',
        *(f'COM{i}' for i in range(1, 10)),
        *(f'LPT{i}' for i in range(1, 10))
    }

    if (
        not s or w.drive or w.root
        or any(
            not part
            or part in ('.', '..')
            or part.endswith((' ', '.'))
            or re.search(r'[<>:"|?*\x00-\x1f]', part)
            or ntpath.basename(part).split('.')[0].upper() in reserved
            for part in parts
        )
    ):
        raise ValueError('Unsafe member path')

    return s.casefold()


def inspect_zip(path, active):

    check(active)

    p = selected(path, False)

    if p.suffix.lower() != '.zip':
        raise ValueError(
            'Only standard ZIP archives supported'
        )

    stamp = p.stat()
    count = zip_index(p)

    flags, keys, examples = set(), set(), []
    size = 0

    with zipfile.ZipFile(p) as z:

        rows = z.infolist()

        if len(rows) != count:
            raise ValueError('ZIP index mismatch')

        for row in rows:

            check(active)

            name = row.orig_filename

            try:

                key = member_key(name)

                if key in keys:
                    flags.add('Duplicate Windows path')

                keys.add(key)

            except ValueError:

                flags.add('Unsafe Windows path')

            if stat.S_ISLNK(row.external_attr >> 16):
                flags.add('Symbolic link entry')

            if row.flag_bits & 1:
                flags.add('Encrypted member')

            if PureWindowsPath(name).suffix.lower() in EXEC:
                flags.add('Executable or script content')

            if (
                row.file_size > 1024 * 1024 * 1024
                or row.file_size >
                1000 * max(1, row.compress_size)
            ):
                flags.add(
                    'Large or unusually compressed member'
                )

            size += row.file_size

            if len(examples) < 20:
                examples.append(display(name))

    if size > 4 * 1024 ** 3:
        flags.add('Expanded size above 4 GiB')

    after = p.stat()

    if (
        stamp.st_size,
        stamp.st_mtime_ns
    ) != (
        after.st_size,
        after.st_mtime_ns
    ):
        raise ValueError(
            'Archive changed during inspection'
        )

    check(active)

    return '\n'.join([
        'Mod archive inspection (metadata only)',
        'Archive: ' + display(p.name),
        f'Members: {count}',
        f'Declared expanded bytes: {size}',
        'Review flags: ' + (
            '; '.join(sorted(flags))
            or 'none detected'
        ),
        'Sample paths:',
        *examples,
        'Not extracted, installed or proven safe/compatible. '
        'Next: identify target game/build and supported loader; '
        'obtain separate approval for a reversible staging and install plan.'
    ])


# LOCAL CONTROLLER READINESS

def controller_slots():

    if sys.platform != 'win32':
        return None

    import ctypes

    class State(ctypes.Structure):

        _fields_ = [
            ('packet', ctypes.c_uint32),
            ('gamepad', ctypes.c_byte * 12)
        ]

    try:

        dll = ctypes.WinDLL(
            str(
                Path(os.environ['SystemRoot'])
                / 'System32'
                / 'xinput1_4.dll'
            )
        )

        get = dll.XInputGetState

        get.argtypes = [
            ctypes.c_uint32,
            ctypes.POINTER(State)
        ]

        get.restype = ctypes.c_uint32

        return [
            i + 1
            for i in range(4)
            if get(
                i,
                ctypes.byref(State())
            ) == 0
        ]

    except (OSError, KeyError, AttributeError):

        return None


def game_report(
    name,
    discovery,
    active,
    slots=controller_slots
):

    check(active)

    kind, _, title = discovery(name)

    check(active)

    connected = slots()

    check(active)

    return '\n'.join([
        'Local Player 2 readiness (no controller input sent)',
        'Installed application: ' + (
            display(title)
            if kind != 'error'
            else 'not verified'
        ),
        'XInput slots: ' + (
            'unavailable'
            if connected is None
            else ', '.join(map(str, connected))
            or 'none detected'
        ),
        'A connected controller is not an Athena-controlled controller.',
        'Next: confirm local versus mode, supported controller mapping and '
        'a permitted input adapter. No online automation, process injection, '
        'anti-cheat bypass or gameplay started.'
    ])