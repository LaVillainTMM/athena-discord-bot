"""Bounded local-controller practice. Existing optional adapter only."""
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

BUTTONS={'A':0x1000,'B':0x2000,'X':0x4000,'Y':0x8000,
         'LEFT':0x0004,'RIGHT':0x0008,'DOWN':0x0002}
DRILL=('LEFT','RIGHT','DOWN','X','Y','B')


class Player2Error(RuntimeError):
    pass


def player2_command(key):
    if key in ('join game','join the game','play as player 2',
               'join the game and play me as player 2',
               'join the game and play me as player two',
               'join as player 2','player 2 practice',
               'calibrate player 2'):
        return 'practice'
    return None


def check(active):
    if not active():
        raise Player2Error('Session canceled')


def target_path(path):
    p=Path(path)
    if not p.is_absolute() or p.suffix.lower()!='.exe' or not p.is_file():
        raise Player2Error('Select the running local game executable')
    if str(p).startswith(('\\\\','//')):
        raise Player2Error('Network executable not supported')
    return os.path.normcase(str(p.resolve(strict=True)))


def foreground_target():
    if sys.platform!='win32':
        raise Player2Error('Windows required')
    import ctypes as c
    from ctypes import wintypes as w
    u=c.WinDLL('user32',use_last_error=True)
    k=c.WinDLL('kernel32',use_last_error=True)
    u.GetForegroundWindow.restype=w.HWND
    u.GetWindowThreadProcessId.argtypes=[w.HWND,c.POINTER(w.DWORD)]
    u.GetWindowThreadProcessId.restype=w.DWORD
    k.OpenProcess.argtypes=[w.DWORD,w.BOOL,w.DWORD]
    k.OpenProcess.restype=w.HANDLE
    k.QueryFullProcessImageNameW.argtypes=[w.HANDLE,w.DWORD,w.LPWSTR,c.POINTER(w.DWORD)]
    k.QueryFullProcessImageNameW.restype=w.BOOL
    k.GetProcessTimes.argtypes=[w.HANDLE]+[c.POINTER(w.FILETIME)]*4
    k.GetProcessTimes.restype=w.BOOL
    k.CloseHandle.argtypes=[w.HANDLE]
    k.CloseHandle.restype=w.BOOL
    hwnd=u.GetForegroundWindow()
    if not hwnd:
        return None
    pid=w.DWORD()
    if not u.GetWindowThreadProcessId(hwnd,c.byref(pid)) or not pid.value:
        return None
    h=k.OpenProcess(0x1000,False,pid.value)
    if not h:
        return None
    try:
        buf=c.create_unicode_buffer(32768)
        size=w.DWORD(len(buf))
        if not k.QueryFullProcessImageNameW(h,0,buf,c.byref(size)):
            return None
        times=[w.FILETIME() for _ in range(4)]
        if not k.GetProcessTimes(h,*[c.byref(t) for t in times]):
            return None
        again=w.DWORD()
        if (u.GetForegroundWindow()!=hwnd or
            not u.GetWindowThreadProcessId(hwnd,c.byref(again)) or
            again.value!=pid.value):
            return None
        creation=(times[0].dwHighDateTime<<32)|times[0].dwLowDateTime
        return (os.path.normcase(os.path.realpath(buf.value)),int(hwnd),
                pid.value,creation)
    finally:
        k.CloseHandle(h)


def xinput_reader(detailed=False):
    if sys.platform!='win32':
        raise Player2Error('Windows XInput required')
    import ctypes as c
    class Pad(c.Structure):
        _fields_=[('buttons',c.c_uint16),('lt',c.c_uint8),('rt',c.c_uint8),
                  ('lx',c.c_int16),('ly',c.c_int16),
                  ('rx',c.c_int16),('ry',c.c_int16)]
    class State(c.Structure):
        _fields_=[('packet',c.c_uint32),('pad',Pad)]
    dll=c.WinDLL(str(Path(os.environ['SystemRoot'])/'System32'/'xinput1_4.dll'))
    get=dll.XInputGetState
    get.argtypes=[c.c_uint32,c.POINTER(State)]
    get.restype=c.c_uint32

    def read():
        result={}
        for i in range(4):
            state=State()
            code=get(i,c.byref(state))
            if code==0:
                result[i+1]=(state.pad.buttons,state.pad.lx,state.pad.ly,
                             state.pad.rx,state.pad.ry,state.pad.lt,state.pad.rt) if detailed else state.pad.buttons
            elif code!=1167:
                raise Player2Error('XInput state unavailable')
        return result
    return read


def confirm_key():
    import ctypes
    get=ctypes.windll.user32.GetAsyncKeyState
    get.argtypes=[ctypes.c_int]
    get.restype=ctypes.c_short
    return all(get(k)&0x8000 for k in (0x11,0x12,0x10,0x78))


class VirtualPad:
    def __init__(self):
        if sys.platform!='win32':
            raise Player2Error('Windows adapter required')
        import importlib.util
        if importlib.util.find_spec('vgamepad') is None:
            raise Player2Error('Existing vgamepad adapter not installed; no installation attempted')
        import vgamepad as vg
        self.vg=vg
        self.pad=vg.VX360Gamepad()

    def press(self,button):
        self.pad.reset()
        self.pad.press_button(button=self.vg.XUSB_BUTTON(BUTTONS[button]))
        self.pad.update()

    def apply_state(self,state):
        mask,lx,ly,rx,ry,lt,rt=state
        if (rx,ry) not in ((0,0),(-24000,0),(24000,0),(0,24000),(0,-24000)):
            raise Player2Error('Unapproved right-stick input')
        self.pad.reset()
        for bit in (1,2,4,8,0x100,0x200,0x1000,0x2000,0x4000,0x8000):
            if mask&bit:
                self.pad.press_button(button=self.vg.XUSB_BUTTON(bit))
        self.pad.left_joystick(x_value=lx,y_value=ly)
        if rx or ry: self.pad.right_joystick(x_value=rx,y_value=ry)
        self.pad.left_trigger(value=lt)
        self.pad.right_trigger(value=rt)
        self.pad.update()

    def neutral(self):
        self.pad.reset()
        self.pad.update()

    def close(self):
        try:
            self.neutral()
        finally:
            self.pad=None

def next_slot(before):
    before=set(before)
    if not 1<=len(before)<=3 or before!=set(range(1,len(before)+1)):
        raise Player2Error('Require 1-3 existing controllers in contiguous XInput slots starting at 1')
    return len(before)+1


def next_managed_slot(before):
    slots=set(before)
    if 1 not in slots or len(slots)>3 or any(type(v) is not int or v not in (1,2,3,4) for v in slots):
        raise Player2Error('Require a human controller in slot 1 and a free slot 2-4')
    return next(i for i in (2,3,4) if i not in slots)


def practice(game,active,foreground,read,make,confirm,
             clock=time.monotonic,sleep=time.sleep,adaptive=None):
    def pause():
        sleep(.04)

    until=clock()+12
    target=None
    while clock()<until:
        check(active)
        now=foreground()
        if now and now[0]==game:
            target=now
            break
        pause()
    if target is None:
        raise Player2Error('Approved game did not become foreground')

    def focus():
        check(active)
        if foreground()!=target:
            raise Player2Error('Game focus or process identity changed')

    focus()
    before=set(read())
    expected=next_slot(before)
    focus()
    pad=make()
    new=None
    result=None
    try:
        pad.neutral()
        until=clock()+5
        while clock()<until:
            focus()
            state=read()
            keys=set(state)
            if not before<=keys or len(keys-before)>1:
                raise Player2Error('Controller topology changed unexpectedly')
            if len(keys-before)==1:
                new=next(iter(keys-before))
                if new!=expected:
                    raise Player2Error('Virtual controller is not in the next available slot')
                if state[new]!=0:
                    raise Player2Error('New controller was not neutral')
                break
            pause()
        if new is None:
            raise Player2Error('No unique new XInput slot detected')

        def guard():
            focus()
            state=read()
            if set(state)!=before|{new}:
                raise Player2Error('Controller topology changed')
            return state[new]

        def neutral_check():
            until=clock()+.5
            while clock()<until:
                if guard()==0:
                    return
                pause()
            raise Player2Error('Neutral state not observed')

        def pulse(button):
            neutral_check()
            guard()
            seen=False
            try:
                pad.press(button)
                until=clock()+.24
                while clock()<until:
                    mask=guard()
                    if mask==BUTTONS[button]:
                        seen=True
                    elif mask!=0:
                        raise Player2Error('Unexpected controller state')
                    pause()
            finally:
                pad.neutral()
            if not seen:
                raise Player2Error('Expected button not observed in new slot')
            neutral_check()

        # The only action before explicit in-game Player 2 confirmation.
        pulse('A')
        until=clock()+25
        released=False
        confirmed=False
        while clock()<until:
            guard()
            pressed=confirm()
            if not pressed:
                released=True
            elif released:
                confirmed=True
                break
            pause()
        if not confirmed:
            raise Player2Error('Player 2 mapping was not confirmed')

        if adaptive is None:
            for button in DRILL:
                pulse(button)
                until=clock()+.22
                while clock()<until:
                    guard()
                    pause()
            result={'status':'completed','slot':new,'verified_pulses':1+len(DRILL)}
        else:
            decisions=adaptive(target,guard,pulse,clock,sleep)
            result={'status':'completed','slot':new,
                    'verified_pulses':1+len(decisions),'decisions':decisions}
    finally:
        pad.close()
        # The virtual slot should disappear; no other controller is touched.
        until=clock()+1.5
        while clock()<until and set(read())!=before:
            pause()
        if set(read())!=before:
            raise Player2Error('Controller release not confirmed; check Windows controller list')
    return result


def run_player2(game,active,profile=None):
    game=target_path(game)
    check(active)
    script=Path(__file__).resolve().parent/'scripts'/'player2Bridge.py'
    interpreter=Path(sys.executable)
    if interpreter.name.lower()=='pythonw.exe':
        interpreter=interpreter.with_name('python.exe')
    if not interpreter.is_file():
        raise Player2Error('Console Python interpreter unavailable')
    args=[str(interpreter),str(script),game]
    payload=None
    if profile is not None:
        from desktopGameAI import validate, LIMIT
        payload=json.dumps(validate(profile),separators=(',',':')).encode()+b'\n'
        if len(payload)>LIMIT:
            raise Player2Error('Game profile too large')
        args.append('adaptive')
    with tempfile.TemporaryFile() as output:
        p=subprocess.Popen(args,
            stdin=subprocess.PIPE,stdout=output,stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        try:
            if payload is not None:
                check(active)
                p.stdin.write(payload)
                p.stdin.flush()
            until=time.monotonic()+60
            while p.poll() is None:
                check(active)
                if time.monotonic()>=until:
                    raise Player2Error('Controller session timed out')
                time.sleep(.05)
            check(active)
            output.seek(0)
            raw=output.read(4097)
            if p.returncode!=0 or len(raw)>4096:
                raise Player2Error('Controller adapter failed')
            result=json.loads(raw.decode('utf-8'))
            if not isinstance(result,dict) or result.get('status') not in ('completed','failed'):
                raise Player2Error('Invalid controller result')
            if profile is not None and result['status']=='completed':
                from desktopGameAI import reviewed
                rows=result.get('decisions')
                if not isinstance(rows,list) or len(rows)>4 or result.get('verified_pulses')!=1+len(rows):
                    raise Player2Error('Invalid adaptive receipt')
                reviewed(profile,rows,['skip']*len(rows))
            return result
        finally:
            p.stdin.close()
            if p.poll() is None:
                try:
                    p.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait(timeout=5)
