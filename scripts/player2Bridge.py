# Isolated optional controller adapter. EOF cancels the child session.
import json
import os
import sys
import threading
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopPlayer2 import (practice, foreground_target, xinput_reader,
                            VirtualPad, confirm_key, Player2Error, target_path)

stop=threading.Event()


def watch():
    try:
        os.read(0,1)
    finally:
        stop.set()


if __name__=='__main__':
    try:
        adaptive=None
        if len(sys.argv)==3 and sys.argv[2]=='adaptive':
            from desktopGameAI import validate, LIMIT, prepare_capture, adaptive_drill
            raw=sys.stdin.buffer.readline(LIMIT+1)
            if len(raw)>LIMIT or not raw.endswith(b'\n'):
                raise Player2Error('Invalid adaptive profile')
            profile=validate(json.loads(raw))
            prepare_capture()
            adaptive=lambda *args:adaptive_drill(profile,*args)
        elif len(sys.argv)!=2:
            raise Player2Error('Invalid controller mode')
        threading.Thread(target=watch,daemon=True).start()
        report=practice(target_path(sys.argv[1]),lambda:not stop.is_set(),
                        foreground_target,xinput_reader(),VirtualPad,confirm_key,
                        adaptive=adaptive)
    except Player2Error as e:
        report={'status':'failed','reason':str(e)[:300]}
    except Exception as e:
        report={'status':'failed','reason':'Controller adapter error: '+type(e).__name__}
    print(json.dumps(report),flush=True)