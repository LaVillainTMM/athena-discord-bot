"""Isolated read-only foreground preview worker."""
import json
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from desktopAppPreview import capture
from desktopGameAI import prepare_capture

def main():
    raw=sys.stdin.buffer.read(8193)
    if len(raw)>8192: raise ValueError('Preview request size limit')
    target=json.loads(raw)
    prepare_capture()
    result=capture(target,lambda:True)
    sys.stdout.buffer.write(result)
    sys.stdout.buffer.flush()

if __name__=='__main__':
    try: main()
    except Exception: sys.exit(1)
