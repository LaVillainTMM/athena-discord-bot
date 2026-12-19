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
    threading.Thread(target=watch,daemon=True).start()
    try:
        report=practice(target_path(sys.argv[1]),lambda:not stop.is_set(),
                        foreground_target,xinput_reader(),VirtualPad,confirm_key)
    except Player2Error as e:
        report={'status':'failed','reason':str(e)[:300]}
    except Exception as e:
        report={'status':'failed','reason':'Controller adapter error: '+type(e).__name__}
    print(json.dumps(report),flush=True)