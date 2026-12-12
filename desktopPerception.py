import ntpath
import sys
import time

SESSION_SECONDS = 900


def foreground_app():
    if sys.platform != 'win32':
        return None
    import ctypes as c
    from ctypes import wintypes as w

    u = c.WinDLL('user32', use_last_error=True)
    k = c.WinDLL('kernel32', use_last_error=True)
    u.GetForegroundWindow.argtypes = []
    u.GetForegroundWindow.restype = w.HWND
    u.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
    u.GetWindowThreadProcessId.restype = w.DWORD
    k.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
    k.OpenProcess.restype = w.HANDLE
    k.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD)]
    k.QueryFullProcessImageNameW.restype = w.BOOL
    k.CloseHandle.argtypes = [w.HANDLE]
    k.CloseHandle.restype = w.BOOL

    hwnd = u.GetForegroundWindow()
    if not hwnd:
        return None
    pid = w.DWORD()
    if not u.GetWindowThreadProcessId(hwnd, c.byref(pid)) or not pid.value:
        return None
    handle = k.OpenProcess(0x1000, False, pid.value)
    if not handle:
        return None
    try:
        buf = c.create_unicode_buffer(32768)
        size = w.DWORD(len(buf))
        if not k.QueryFullProcessImageNameW(handle, 0, buf, c.byref(size)):
            return None
        current = w.DWORD()
        if (u.GetForegroundWindow() != hwnd or
            not u.GetWindowThreadProcessId(hwnd, c.byref(current)) or
            current.value != pid.value):
            return None
        return ntpath.basename(buf.value)
    finally:
        k.CloseHandle(handle)


class PerceptionSession:
    def __init__(self, reader=foreground_app, clock=time.monotonic):
        self.reader = reader
        self.clock = clock
        self.stop()

    def start(self):
        self.stop()
        self.deadline = self.clock() + SESSION_SECONDS
        self.active = True

    def stop(self):
        self.active = False
        self.deadline = 0
        self.latest = None
        self.changes = 0

    def poll(self, visible):
        if not self.active:
            return None
        if not visible or self.clock() >= self.deadline:
            self.stop()
            return None
        try:
            app = self.reader()
            if (not isinstance(app, str) or not app or len(app) > 260 or
                ntpath.basename(app) != app or not app.lower().endswith('.exe') or
                any(not ch.isprintable() for ch in app)):
                app = None
        except Exception:
            self.stop()
            return None
        if self.clock() >= self.deadline:
            self.stop()
            return None
        if app is not None and app != self.latest:
            self.changes += 1
        self.latest = app
        return app
