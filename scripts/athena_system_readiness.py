"""Read-only Windows readiness. No game inputs, project opens or data uploads."""
import json, os, shutil, sys, importlib.util
from pathlib import Path

def readiness(root=None):
    root=Path(root or Path(__file__).resolve().parent.parent)
    home=Path(os.environ.get('USERPROFILE',str(Path.home())))
    # Known local folders only; no recursively scanning arbitrary profiles.
    desks=[home/'Desktop']
    if os.environ.get('OneDrive'):desks.append(Path(os.environ['OneDrive'])/'Desktop')
    files={str(i):set() for i in range(1,6)}
    for d in desks:
        try:
            for p in d.iterdir():
                if p.stem in files and p.suffix.lower() in ('.webp','.png','.jpg','.jpeg') and p.is_file():
                    files[p.stem].add(str(p.resolve()))
        except OSError:pass
    blender=bool(shutil.which('blender'))
    if os.name=='nt':
        for key in ('ProgramFiles','ProgramFiles(x86)'):
            if os.environ.get(key):
                folder=Path(os.environ[key])/'Blender Foundation'
                blender=blender or any(p.is_file() for p in folder.glob('Blender */blender.exe'))
    try:adapter=importlib.util.find_spec('vgamepad') is not None
    except (ImportError,ValueError):adapter=False
    return {'windows':os.name=='nt','blenderExecutableDetected':blender,
      'referenceCounts':{k:len(v) for k,v in files.items()},
      'styledProjectPresent':(root/'assets/athena/Athena_Styled.blend').is_file(),
      'desktopModelPresent':any(p.is_file() for p in (root/'assets/athena').glob('Athena_FullSystem.glb')),
      'virtualControllerModulePresent':adapter,'notice':'Presence is not live application, playback, rig, controller, or gameplay verification.'}

if __name__=='__main__':print(json.dumps(readiness(),indent=2))
