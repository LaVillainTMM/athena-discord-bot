import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import time

from pathlib import Path

EXE = re.compile(
    r'[A-Za-z0-9_.-]{1,90}\.exe',
    re.I
)

CONTROL = re.compile(
    r'(?:num[0-9]Button|plusButton|minusButton|multiplyButton|divideButton|'
    r'equalButton|clearButton|clearEntryButton|decimalSeparatorButton)'
)

IDENTITY = re.compile(r'[0-9]{1,20}')

TYPES = {
    'ControlType.' + t
    for t in (
        'Button',
        'CheckBox',
        'RadioButton',
        'MenuItem',
        'TabItem',
        'ComboBox'
    )
}

BLOCKED = {
    'consent.exe',
    'credentialuibroker.exe',
    'logonui.exe',
    'lsass.exe',
    'winlogon.exe',
    'securityhealthsystray.exe',
    'securityhealthhost.exe',
    'python.exe',
    'pythonw.exe',
    'powershell.exe',
    'pwsh.exe',
    'cmd.exe'
}


def window_command(key):

    return {
        'inspect foreground window': 'inspect',
        'inspect app controls': 'inspect',
        'inspect application controls': 'inspect',
        'calculator control': 'calculator'
    }.get(key)


def exe_name(value):

    if (
        not isinstance(value, str)
        or not EXE.fullmatch(value)
        or value.lower() in BLOCKED
    ):
        raise ValueError('Unsupported executable name')

    return value


def check(active):

    if not active():
        raise PermissionError('Canceled')


def wait_focus(active):

    until = time.monotonic() + 5

    while time.monotonic() < until:

        check(active)
        time.sleep(.1)


def bridge(args, active, script_name="windowBridge.ps1"):

    if script_name not in ("windowBridge.ps1", "navigationBridge.ps1", "appTaskBridge.ps1"):
        raise ValueError("Unsupported local UI adapter")

    check(active)

    if sys.platform != 'win32':
        raise OSError('Windows required')

    exe = (
        Path(os.environ['SystemRoot'])
        / 'System32'
        / 'WindowsPowerShell'
        / 'v1.0'
        / 'powershell.exe'
    )

    script = (
        Path(__file__).resolve().parent
        / 'scripts'
        / script_name
    )

    wait_focus(active)
    check(active)

    with tempfile.TemporaryFile() as out:

        p = subprocess.Popen(
            [
                str(exe),
                '-NoProfile',
                '-NonInteractive',
                '-Sta',
                '-File',
                str(script),
                *args
            ],
            stdout=out,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW
        )

        until = time.monotonic() + 25

        try:

            while p.poll() is None:

                check(active)

                if time.monotonic() >= until:

                    raise TimeoutError(
                        'UI Automation deadline'
                    )

                time.sleep(.1)

            check(active)

            if p.returncode != 0:

                raise OSError(
                    'UI Automation unavailable'
                )

            out.seek(0)
            raw = out.read(65537)

            if len(raw) > 65536:

                raise ValueError(
                    'Oversized response'
                )

            result = json.loads(
                raw.decode('utf-8-sig')
            )

        finally:

            if p.poll() is None:

                p.kill()
                p.wait(timeout=5)

    if not isinstance(result, dict):
        raise ValueError('Invalid response')

    return result


def validate_snapshot(result, name):

    if result.get('status') == 'unavailable_or_target_changed':
        return None

    if (
        result.get('status') != 'inspected'
        or not isinstance(result.get('exe'), str)
        or result['exe'].lower() != name.lower()
        or any(
            not isinstance(result.get(k), str)
            or not IDENTITY.fullmatch(result[k])
            for k in ('window', 'process', 'start')
        )
        or type(result.get('limited')) is not bool
        or not isinstance(result.get('controls'), list)
        or len(result['controls']) > 40
    ):

        raise ValueError('Invalid snapshot')

    for row in result['controls']:

        if (
            not isinstance(row, dict)
            or row.get('type') not in TYPES
            or any(
                not isinstance(row.get(k), str)
                or len(row[k]) > 100
                for k in ('name', 'id')
            )
            or any(
                type(row.get(k)) is not bool
                for k in ('enabled', 'offscreen')
            )
        ):

            raise ValueError('Invalid control')

    return result


def inspect_window(name, active, call=bridge):

    name = exe_name(name)
    check(active)

    result = call(
        ['-Action', 'inspect', '-Exe', name],
        active
    )

    check(active)

    return validate_snapshot(result, name)


def supported(snapshot):

    if (
        not snapshot
        or snapshot['exe'].lower() != 'calculatorapp.exe'
    ):

        return []

    rows = snapshot['controls']

    return [
        r for r in rows
        if r['type'] == 'ControlType.Button'
        and CONTROL.fullmatch(r['id'])
        and r['enabled']
        and not r['offscreen']
        and r['name']
        and r['name'].isprintable()
        and sum(
            x['id'] == r['id']
            for x in rows
        ) == 1
    ]


def invoke_calculator(
    snapshot,
    control_id,
    active,
    call=bridge
):

    check(active)

    validate_snapshot(
        snapshot,
        'CalculatorApp.exe'
    )

    items = [
        r for r in supported(snapshot)
        if r['id'] == control_id
    ]

    if len(items) != 1:

        raise PermissionError(
            'Control not eligible'
        )

    label = base64.b64encode(
        items[0]['name'].encode('utf-8')
    ).decode('ascii')

    result = call(
        [
            '-Action', 'invoke',
            '-Exe', 'CalculatorApp.exe',
            '-ExpectedWindow', snapshot['window'],
            '-ExpectedProcess', snapshot['process'],
            '-ExpectedStart', snapshot['start'],
            '-ControlId', control_id,
            '-Label64', label
        ],
        active
    )

    check(active)

    if result.get('status') == 'unavailable_or_target_changed':

        return (
            'Target/control unavailable or changed; '
            'invocation not confirmed.'
        )

    if (
        result.get('status') != 'invocation_sent'
        or result.get('id') != control_id
    ):

        raise ValueError(
            'Invalid invocation receipt'
        )

    return (
        'Calculator invocation returned. '
        'Check the visible result; arithmetic outcome not verified.'
    )


def safe_label(s):

    return ''.join(
        c if c.isprintable() else '?'
        for c in s
    )


def report(snapshot):

    if snapshot is None:

        return (
            'Foreground target unavailable or changed; '
            'no operation performed.'
        )

    rows = [
        'Read-only controls: ' + snapshot['exe']
    ]

    for r in snapshot['controls']:

        rows.append(
            f"{safe_label(r['name'])} | "
            f"{safe_label(r['id'])} | "
            f"{r['type']} | "
            f"{'enabled' if r['enabled'] else 'disabled'}"
        )

    rows.append(
        'Limited coverage: ' + str(snapshot['limited'])
    )

    rows.append(
        'No text field values, screen capture or application changes.'
    )

    return '\n'.join(rows)