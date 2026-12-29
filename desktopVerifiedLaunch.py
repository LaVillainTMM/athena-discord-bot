"""Exact-target, locally approved launch and bounded verification."""

import re
import time
from pathlib import Path

def command(text):
    if not isinstance(text,str):
        return None

    s=re.sub(
        r"^\s*(?:hey\s+)?athena[\s,:-]+",
        "",
        text,
        flags=re.I
    ).strip()

    m=re.fullmatch(
        r"(?:open|start|launch) ([\w .!™®()-]{1,100}?)(?: and verify (?:it is|it's) running)?[.!]?",
        s,
        re.I
    )

    if not m:
        return None

    name=m[1].strip()

    if re.search(
        r"\b(?:and|then|with|from|on|in|using|my|phone|mobile|android|tablet|xbox|file|project|script|installer|settings)\b",
        name,
        re.I
    ):
        return None

    return name or None


def inspection(text):
    s=re.sub(
        r"^\s*(?:hey\s+)?athena[\s,:-]+",
        "",
        str(text),
        flags=re.I
    ).strip()

    m=re.fullmatch(
        r"inspect (?:the )?(?:application |app |window )?controls (?:in|of|for) ([A-Za-z0-9_.-]{1,90}(?:\.exe)?)",
        s,
        re.I
    )

    if not m:
        return None

    name=m[1]

    from desktopWindowControl import exe_name

    name={
        "blender":"blender.exe",
        "calculator":"CalculatorApp.exe"
    }.get(name.lower(),name)

    try:
        return exe_name(name)

    except ValueError:
        return None


def execute(
    result,
    active,
    launch,
    find_windows,
    *,
    seconds=18,
    clock=time.monotonic,
    sleep=time.sleep
):
    if not active():
        raise PermissionError("Canceled")

    kind,value,name=result

    if kind=="error":
        return {"status":"not_found","name":name}

    if kind not in ("exe","app","steam"):
        raise ValueError("Unsupported target")

    target=Path(value).resolve() if kind=="exe" else None

    def matched():
        if target is None:
            return False

        return any(
            Path(p).resolve()==target
            for p in find_windows()
        )

    if matched():
        return {
            "status":"already_running",
            "name":name
        }

    if not active():
        raise PermissionError("Canceled")

    launch(result)

    if target is None:
        return {
            "status":"requested_unverified",
            "name":name
        }

    end=clock()+seconds

    while clock()<end:
        if not active():
            raise PermissionError("Canceled")

        if matched():
            return {
                "status":"window_verified",
                "name":name
            }

        sleep(.5)

    return {
        "status":"requested_unverified",
        "name":name
    }


def visible_executables():
    import win32gui
    import win32process
    import win32api
    import ctypes

    from ctypes import wintypes

    query=ctypes.windll.kernel32.QueryFullProcessImageNameW

    query.argtypes=[
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD)
    ]

    query.restype=wintypes.BOOL

    found=[]

    def visit(hwnd,_):
        if not win32gui.IsWindowVisible(hwnd):
            return True

        handle=None

        try:
            _,pid=win32process.GetWindowThreadProcessId(hwnd)

            handle=win32api.OpenProcess(0x1000,False,pid)

            buf=ctypes.create_unicode_buffer(32768)
            size=wintypes.DWORD(len(buf))

            if query(int(handle),0,buf,ctypes.byref(size)):
                found.append(buf.value)

        except Exception:
            pass

        finally:
            if handle is not None:
                handle.Close()

        return True

    win32gui.EnumWindows(visit,None)

    return found
