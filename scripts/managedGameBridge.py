"""Isolated local game worker; parent EOF or emergency chord stops input."""
import json,os,sys,threading
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import desktopGaming as gaming
from desktopCombat import emergency_key
from desktopGameAI import prepare_capture
from desktopPlayer2 import Player2Error,foreground_target,xinput_reader,VirtualPad,confirm_key
stop=threading.Event()
def watch():
    try: os.read(0,1)
    finally: stop.set()
def main():
    try:
        raw=sys.stdin.buffer.readline(gaming.LIMIT+1)
        if len(raw)>gaming.LIMIT or not raw.endswith(b'\n'): raise Player2Error('Invalid game request')
        r=json.loads(raw)
        prepare_capture()
        threading.Thread(target=watch,daemon=True).start()
        if set(r)=={'snapshot','profile','operation'} and r['operation']=='probe':
            result=gaming.probe_session(r['snapshot'],r['profile'],lambda:not stop.is_set() and not emergency_key(),
                foreground_target,xinput_reader(detailed=True))
        elif set(r)=={'snapshot','regions','count','operation'} and r['operation']=='samples':
            result=gaming.live.sample_session(r['snapshot'],r['regions'],r['count'],
                lambda:not stop.is_set() and not emergency_key(),
                foreground_target,xinput_reader(detailed=True),confirm_key)
        elif set(r)=={'snapshot','profile','operation'} and r['operation']=='audit':
            result=gaming.live.audit_session(r['snapshot'],r['profile'],
                lambda:not stop.is_set() and not emergency_key(),
                foreground_target,xinput_reader(detailed=True))
        elif set(r)=={'snapshot','profile','learning','seconds'}:
            result=gaming.session(r['snapshot'],r['profile'],r['learning'],r['seconds'],lambda:not stop.is_set(),
                foreground_target,xinput_reader(detailed=True),VirtualPad,confirm_key,emergency_key)
        else: raise Player2Error('Invalid game request fields')
    except Player2Error as e: result=dict(status='failed',reason=str(e)[:300])
    except Exception as e: result=dict(status='failed',reason='Managed game adapter error: '+type(e).__name__)
    print(json.dumps(result),flush=True)
if __name__=='__main__': main()
