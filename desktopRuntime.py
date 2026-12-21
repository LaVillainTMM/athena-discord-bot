"""Narrow launcher and session cancellation. No arbitrary command execution."""
import os,re,subprocess
from pathlib import Path

def remote_launch_enabled(enabled,started,current,session,oauth,device,registered):
    return enabled is True and started==current and bool(session and device) and session==oauth and device==registered

def launch_discovered(result):
    kind,value,name=result
    if kind=='steam' and isinstance(value,str) and re.fullmatch(r'[0-9]{1,12}',value):
        os.startfile('steam://rungameid/'+value)
    elif kind=='exe' and Path(value).is_absolute() and Path(value).name.lower()=='blender.exe' and Path(value).is_file():
        subprocess.Popen([value])
    elif kind=='app' and isinstance(value,str) and 0<len(value)<=512 and not any(c in value for c in '\r\n"'):
        subprocess.Popen([str(Path(os.environ['SystemRoot'])/'explorer.exe'),'shell:AppsFolder\\'+value])
    else:
        raise ValueError('Unsupported or unavailable installed application')
