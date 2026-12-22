"""Optional real Blender smoke test, synthetic references only. No account or cloud calls."""
import argparse,hashlib,json,subprocess,sys,tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from PIL import Image
import desktopCharacter as character
import desktopFidelityBuild as fidelity
import desktopMesh as mesh
import desktopProduction as production
import desktopCharacterMotion as motion
from desktopRigging import blender_path
from desktopEditing import fingerprint,run_stage

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--blender',required=True)
    exe=blender_path(parser.parse_args().blender)
    active=lambda:True
    # Fail early on incompatible animation APIs before expensive geometry work.
    probe=Path(__file__).with_name('blenderActionProbe.py')
    subprocess.run([str(exe),'--background','--factory-startup','--disable-autoexec',
                    '--python-exit-code','1','--python',str(probe)],check=True,timeout=120)
    def logged_runner(*args):
        return run_stage(*args,diagnostics=True)
    with tempfile.TemporaryDirectory(prefix='Athena-studio-smoke-') as tmp:
        root=Path(tmp); ref=root/'1.png'
        Image.new('RGB',(192,384),'#334455').save(ref)
        original=hashlib.sha256(ref.read_bytes()).hexdigest()
        spec=character.draft(character.inspect_references([(ref,'front')],active)[0])
        shape=mesh.checked_plan(dict(fidelity.initial(spec,studio=True),hair_style='long',hair_flow=-.11,chin_projection=-.02))
        scope='a'*64  # Synthetic local fixture, not a production identity or credential.
        details=dict(groups=['jacket','belt','fringe'],trim='#31495D',metal='#D5AE61',thickness=1.)
        r=fidelity.run(root,exe,spec,scope,[ref],{},True,None,active,lambda:None,
                       notify=lambda s:print(s,flush=True),studio=True,initial_shape=shape,initial_detail=details)
        if r['status']!='candidate_ready' or r['calls']!=0 or r['limit']!=0:
            raise RuntimeError('Local-only production handoff failed')
        folder=Path(r['checkpoint']).parent
        state=production.load(folder,spec,scope,active)
        if production.report(folder,state,spec)['status']!='appearance_ready' or state['plan']['shape']!=shape or state['plan']['detail']!=details:
            raise RuntimeError('Studio checkpoint not ready')
        rig=production.record_path(folder,state['done']['detail'],active)
        stamp,base=motion.prepare_motion(exe,rig,spec,active,runner=logged_runner)
        m=base['manifest'] if 'manifest' in base else base['rig']['manifest']
        vertices=sum(row['vertices'] for row in m['parts'].values())
        if vertices<50000 or len(m['bones'])!=22 or not {'DetailJacket','DetailBelt','DetailHair.1'}<=set(m['parts']): raise RuntimeError('Unexpected studio geometry or skeleton')
        result=motion.motion_copy(exe,rig,stamp,base,'idle',active,runner=logged_runner)
        if not Path(result['path']).is_file(): raise RuntimeError('Idle clip missing')
        # Build and validate advanced face keys in a disposable in-memory scene, no file overwrite.
        repo=Path(__file__).resolve().parents[1]
        expr=("import sys,bpy; sys.path.insert(0,"+repr(str(repo))+"); sys.path.insert(0,"+
              repr(str(repo/'scripts'))+"); from faceRig import build_face; "
              "r=build_face(bpy.context.scene,advanced=True); print('Verified advanced face parts:',len(r))")
        subprocess.run([str(exe),'--background','--disable-autoexec',str(rig),
                        '--python-exit-code','1','--python-expr',expr],check=True,timeout=180)
        if fingerprint(rig,active)!=stamp or hashlib.sha256(ref.read_bytes()).hexdigest()!=original:
            raise RuntimeError('Original reference or verified rig changed')
        print('SUCCESS: Studio real Blender smoke test |',vertices,'vertices,',len(m['bones']),'bones, fitted clothing and hair, idle clip, facial keys and local review.',flush=True)
if __name__=='__main__':main()
