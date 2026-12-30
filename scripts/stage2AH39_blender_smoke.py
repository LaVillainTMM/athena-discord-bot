"""Test copy-only animated project continuation on a synthetic Blender scene."""
import argparse,sys,tempfile,subprocess,json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopExistingRig import prepare,continue_copy
from desktopEditing import fingerprint,run_stage
from desktopRigging import blender_path

def main():
    p=argparse.ArgumentParser();p.add_argument('--blender',required=True)
    exe=blender_path(p.parse_args().blender)
    with tempfile.TemporaryDirectory(prefix='Athena-animated-smoke-') as tmp:
        parent=Path(tmp);source=parent/'original.blend'
        subprocess.run([str(exe),'--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',str(Path(__file__).with_name('stage2AH39_fixture.py')),'--',str(source)],check=True,timeout=120)
        active=lambda:True
        def runner(*a):return run_stage(*a,diagnostics=True)
        stamp,manifest=prepare(exe,source,active,lambda:None,runner)
        assert manifest['animated'] and manifest['originalAnimationDigest']
        result=continue_copy(exe,source,stamp,manifest,parent,active,lambda:None,runner)
        assert stamp==fingerprint(source,active)
        assert len(result['clips'])==4
        receipt=json.loads(Path(result['receipt']).read_text(encoding='utf8'))
        assert receipt['source_sha256']==stamp[-1]
        assert receipt['result']['manifest']['originalAnimationDigest']==manifest['originalAnimationDigest']
        print('SUCCESS: Synthetic existing action and NLA preservation, four appended actions, reopened mesh motion and unchanged source SHA-256.')
        print(json.dumps({k:v['peak_relative_mesh_motion'] for k,v in result['clips'].items()},indent=2))
if __name__=='__main__':main()
