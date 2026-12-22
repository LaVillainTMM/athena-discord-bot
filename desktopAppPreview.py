"""One approved foreground-client thumbnail; no persistence or upload."""
import io
import json
import os
import subprocess
import sys
import time
from pathlib import Path

from desktopAppRecipe import checked_target
from desktopGameAI import capture_client
from desktopPlayer2 import foreground_target
from desktopWindowControl import check

# Windows FILETIME counts 100 ns since 1601; .NET DateTime.Ticks since 0001.
TICK_OFFSET=504911232000000000
MAX_BYTES=2000000
MAX_SIZE=(960,540)


def matches_target(observed,target):
    checked_target(target)
    if observed is None or not isinstance(observed,(list,tuple)) or len(observed)!=4:
        return False
    path,hwnd,pid,created=observed
    return (isinstance(path,str) and all(type(v) is int and v>0 for v in (hwnd,pid,created))
            and os.path.normcase(os.path.realpath(path))==os.path.normcase(os.path.realpath(target['path']))
            and hwnd==int(target['window']) and pid==int(target['process'])
            and created+TICK_OFFSET==int(target['start']))


def thumbnail(image):
    from PIL import Image
    im=image.convert('RGB')
    try:
        im.thumbnail(MAX_SIZE,Image.Resampling.LANCZOS)
        out=io.BytesIO();im.save(out,format='PNG')
        raw=out.getvalue()
    finally: im.close()
    if not 0<len(raw)<=MAX_BYTES: raise ValueError('Preview size limit')
    return raw


def checked_png(raw):
    from PIL import Image
    if not isinstance(raw,bytes) or not 0<len(raw)<=MAX_BYTES:
        raise ValueError('Invalid preview bytes')
    with Image.open(io.BytesIO(raw),formats=['PNG']) as im:
        if (im.format!='PNG' or im.mode!='RGB' or getattr(im,'n_frames',1)!=1
            or not 1<=im.width<=MAX_SIZE[0] or not 1<=im.height<=MAX_SIZE[1]):
            raise ValueError('Invalid preview dimensions')
        im.verify()
    return raw


def capture(target,active,foreground=foreground_target,grab=capture_client,
            clock=time.monotonic,sleep=time.sleep):
    checked_target(target);deadline=clock()+12
    while clock()<deadline:
        check(active);observed=foreground()
        if matches_target(observed,target): break
        # Exact executable with a different process/window is not silently adopted.
        if observed and os.path.normcase(observed[0])==os.path.normcase(target['path']):
            raise ValueError('Approved application identity changed')
        sleep(.05)
    else: raise ValueError('Approved application did not become foreground')
    check(active)
    if foreground()!=observed: raise ValueError('Foreground changed before preview')
    raw=grab(observed,thumbnail)
    check(active)
    if foreground()!=observed: raise ValueError('Foreground changed during preview')
    return checked_png(raw)


def run(target,active):
    checked_target(target);check(active)
    if sys.platform!='win32': raise OSError('Windows application preview required')
    interpreter=Path(sys.executable)
    if interpreter.name.lower()=='pythonw.exe': interpreter=interpreter.with_name('python.exe')
    script=Path(__file__).resolve().parent/'scripts'/'appPreviewBridge.py'
    payload=json.dumps(target,separators=(',',':')).encode()
    process=subprocess.Popen([str(interpreter),str(script)],stdin=subprocess.PIPE,
         stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
    deadline=time.monotonic()+20
    try:
        data=payload
        while True:
            check(active)
            if time.monotonic()>=deadline: raise TimeoutError('Application preview deadline')
            try:
                raw,_=process.communicate(input=data,timeout=.2)
                break
            except subprocess.TimeoutExpired:
                data=None
        check(active)
        if process.returncode!=0: raise ValueError('Preview unavailable; check exact window, identity and display')
        return checked_png(raw)
    finally:
        if process.poll() is None:
            process.kill();process.communicate(timeout=5)
