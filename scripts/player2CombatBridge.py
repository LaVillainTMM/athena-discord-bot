"""Isolated local-versus adapter; EOF or emergency chord stops input."""
import json,os,sys,threading
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopCombat import LIMIT,validate,match_session,emergency_key
from desktopGameAI import prepare_capture
from desktopPlayer2 import Player2Error,target_path,foreground_target,xinput_reader,VirtualPad,confirm_key

stop=threading.Event()
def watch():
    try: os.read(0,1)
    finally: stop.set()

if __name__=='__main__':
    try:
        if len(sys.argv)!=2: raise Player2Error('Select a game executable')
        raw=sys.stdin.buffer.readline(LIMIT+1)
        if len(raw)>LIMIT or not raw.endswith(b'\n'): raise Player2Error('Invalid combat request')
        r=json.loads(raw)
        if set(r)!={'profile','seconds'}: raise Player2Error('Invalid combat request fields')
        profile=validate(r['profile']); prepare_capture()
        threading.Thread(target=watch,daemon=True).start()
        result=match_session(target_path(sys.argv[1]),profile,r['seconds'],lambda:not stop.is_set(),
            foreground_target,xinput_reader(detailed=True),VirtualPad,confirm_key,emergency_key)
    except Player2Error as e: result=dict(status='failed',reason=str(e)[:300])
    except Exception as e: result=dict(status='failed',reason='Combat adapter error: '+type(e).__name__)
    print(json.dumps(result),flush=True)
