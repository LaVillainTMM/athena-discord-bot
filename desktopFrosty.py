"""Owner-approved, foreground-only Frosty 1.0.6.3 adapter."""
import base64
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from desktopMods import check, hash_file, load_manifest, MAX_FILE
from desktopWorkflows import selected

COMMANDS = {
    'audit frosty mods': 'audit',
    'import frosty mod': 'import',
    'activate frosty mod': 'activate',
    'deactivate frosty mod': 'deactivate',
    'undo last frosty pack change': 'undo',
}


def frosty_command(key):
    return COMMANDS.get(key)


def manager(path):
    p = selected(path, False)
    if p.name.casefold() != 'frostymodmanager.exe':
        raise ValueError('Select the existing FrostyModManager.exe')
    return p


def library_snapshot(folder, active):
    root = selected(folder, True)
    rows = {}
    total = 0
    for p in root.iterdir():
        check(active)
        if len(rows) >= 256 or not p.is_file():
            raise ValueError('Select the exact flat game mod library (max 256 files)')
        key = p.name.casefold()
        if key in rows:
            raise ValueError('Ambiguous library filename')
        total += p.stat().st_size
        if total > 4 * 1024**3:
            raise ValueError('Library exceeds 4 GiB audit budget')
        rows[key] = hash_file(p, 512 * 1024**2, active)
    return rows


def import_plan(stage, library, active):
    root, manifest, stamp = load_manifest(stage, active)
    files = [r for r in manifest['files'] if r['path'].lower().endswith('.fbmod')]
    if len(files) != 1 or any(
        r['path'].lower().endswith(('.fbarchive', '.archive'))
        for r in manifest['files']
    ):
        raise ValueError('Select a stage with one standalone fbmod and no sidecars')
    row = files[0]
    source = selected(root / row['path'], False)
    dest = selected(library, True)
    if dest == root or root in dest.parents or dest in root.parents:
        raise ValueError('Stage and game library must be separate')
    before = library_snapshot(dest, active)
    key = source.name.casefold()
    if key in before:
        if before[key] == (row['sha'], row['size']):
            raise ValueError('Identical file already imported; no duplicate')
        raise ValueError('Filename conflict; no overwrite')
    return dict(stage=str(root), library=str(dest), manifest=stamp,
                source=str(source), sha=row['sha'], size=row['size'],
                game=manifest['game'], before=before)


def verify_import(plan, active):
    _, _, stamp = load_manifest(plan['stage'], active)
    if stamp != plan['manifest']:
        raise ValueError('Stage changed after approval')
    expected = dict(plan['before'])
    expected[Path(plan['source']).name.casefold()] = (plan['sha'], plan['size'])
    if library_snapshot(plan['library'], active) != expected:
        raise ValueError('Import not verified: library differs from expected result')


def normalize(snapshot):
    if not isinstance(snapshot, dict) or set(snapshot) != {
        'window', 'process', 'start', 'path', 'title', 'pack', 'available', 'applied'
    }:
        raise ValueError('Invalid Frosty snapshot')
    for key in ('window', 'process', 'start', 'path', 'title', 'pack'):
        if not isinstance(snapshot[key], str) or not snapshot[key] or len(snapshot[key]) > 1024:
            raise ValueError('Invalid Frosty identity')
    if (not snapshot['title'].startswith('Frosty Mod Manager - 1.0.6.3 (')
        or not snapshot['title'].endswith(')')):
        raise ValueError('Unsupported Frosty version')
    if (snapshot['pack'].startswith('FrostyModManager.')
        or snapshot['pack'] == 'FrostyPack'):
        raise ValueError('Pack display name unavailable')
    for key in ('available', 'applied'):
        rows = snapshot[key]
        if not isinstance(rows, list) or len(rows) > 256:
            raise ValueError('Incomplete Frosty list')
        names = []
        for row in rows:
            if (not isinstance(row, dict) or set(row) != {'name', 'enabled'}
                or not isinstance(row['name'], str) or not row['name']
                or len(row['name']) > 240 or not row['name'].isprintable()
                or row['name'].startswith(('FrostyModManager.', 'FrostySdk.'))
                or (row['enabled'] is not None if key == 'available'
                    else type(row['enabled']) is not bool)):
                raise ValueError('Unsupported accessible mod row')
            names.append(row['name'].casefold())
        if len(set(names)) != len(names):
            raise ValueError('Ambiguous mod titles; no action')
    return snapshot


def bridge(exe, active, operation='audit', before=None, name='', plan=None):
    check(active)
    if sys.platform != 'win32':
        raise OSError('Frosty UI Automation requires Windows')
    exe = manager(exe)
    script = Path(__file__).resolve().parent / 'scripts' / 'frostyBridge.ps1'
    powershell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    payload = dict(operation=operation, exe=str(exe), before=before, name=name)
    if plan:
        payload.update(source=plan['source'], sha=plan['sha'])
    encoded = base64.b64encode(json.dumps(payload).encode()).decode()
    # Let the owner switch to the exact window (or its Install Mod dialog).
    until = time.monotonic() + 8
    while time.monotonic() < until:
        check(active)
        time.sleep(.1)
    with tempfile.TemporaryFile() as out:
        proc = subprocess.Popen([str(powershell), '-NoProfile', '-NonInteractive',
            '-Sta', '-File', str(script), encoded], stdout=out,
            stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            until = time.monotonic() + 45
            while proc.poll() is None:
                check(active)
                if time.monotonic() >= until:
                    raise TimeoutError('Frosty UI Automation timed out; inspect manually')
                time.sleep(.1)
            check(active)
            out.seek(0)
            result = json.loads(out.read(262145).decode('utf-8'))
            if proc.returncode or 'error' in result:
                raise ValueError('Frosty action not verified: ' + str(result.get('error', 'bridge failed'))[:240])
            return normalize(result)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()


def pack_expected(before, operation, name):
    normalize(before)
    available = [r['name'] for r in before['available']]
    rows = [dict(r) for r in before['applied']]
    matches = [r for r in rows if r['name'] == name]
    if operation == 'activate':
        if matches:
            if matches[0]['enabled']:
                raise ValueError('Mod is already active')
            matches[0]['enabled'] = True
        elif name in available:
            rows.append(dict(name=name, enabled=True))
        else:
            raise ValueError('Exact mod not visible')
    elif operation == 'deactivate':
        if len(matches) != 1 or not matches[0]['enabled']:
            raise ValueError('Exact active mod not visible')
        matches[0]['enabled'] = False
    elif operation == 'remove':
        if len(matches) != 1:
            raise ValueError('Exact applied mod not visible')
        rows.remove(matches[0])
    else:
        raise ValueError('Unsupported pack operation')
    return dict(before, applied=rows)


def pack_change(exe, before, operation, name, active, invoke=bridge):
    expected = pack_expected(before, operation, name)
    after = invoke(exe, active, operation, before, name)
    if after != expected:
        raise ValueError('Pack result differs from expected; inspect before retrying')
    return after


def audit_text(s):
    return (s['title'] + '\nPack: ' + s['pack'] + '\nAvailable:\n'
            + '\n'.join(r['name'] for r in s['available'])
            + '\nApplied (in displayed order):\n'
            + '\n'.join(('ON  ' if r['enabled'] else 'OFF ') + r['name']
                        for r in s['applied']))


def import_mod(exe, before, plan, active, invoke=bridge):
    if import_plan(plan['stage'], plan['library'], active) != plan:
        raise ValueError('Import plan changed after approval')
    after = invoke(exe, active, 'import', before, '', plan)
    verify_import(plan, active)
    if (any(after[k] != before[k] for k in before if k != 'available')
        or len(after['available']) != len(before['available']) + 1
        or not all(r in after['available'] for r in before['available'])):
        raise ValueError('Import list change not verified; inspect manually')
    return after
