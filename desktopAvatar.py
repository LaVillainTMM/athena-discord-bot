"""Reference-bound avatar export and atomic local visualizer activation."""
import hashlib,json,math,os,re,shutil,struct,tempfile
from pathlib import Path
from desktopCharacterAnimationEdit import (checked_revision,prepare_revision,revision_plan)
from desktopCharacterMotion import FPS,sample_frames,expected_sample
from desktopCharacterRig import PARENTS,parents_for,read_report,spec_hash,expected_parts
from desktopCharacterReview import prepare_review,render_pixels,adapter as review_adapter
from desktopCharacter import inspect_references
from desktopEditing import fingerprint,current,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

from desktopAvatarSprites import sprite_name,verify_sprites,render_sprites
from desktopFaceRig import FACE_PARTS,verify_face,face_parts
FACE_BLEND="Athena_FacialRig.blend"
CLIP_NAMES={'idle':'Idle','greeting':'Wave','attentive':'Listen','speaking':'Talk'}
EXTENDED_CLIPS=dict(CLIP_NAMES,walking='Walk',thinking='Think')

def clip_names(values):
    if isinstance(values,dict) and set(values)==set(CLIP_NAMES): return CLIP_NAMES
    if isinstance(values,dict) and set(values)==set(EXTENDED_CLIPS): return EXTENDED_CLIPS
    raise ValueError('Select the four original clips or all six extended clips')
MAX_GL=48*1024*1024
GL='Athena_FullSystem.glb'; PREVIEW='Athena_Preview.webp'; META='Avatar.json'

def checked_revisions(revisions):
    names=clip_names(revisions)
    out={n:checked_revision(revisions[n]) for n in names}
    if any(v['name']!=n for n,v in out.items()):
        raise ValueError('Wrong clip selected')
    return out

def sha(raw): return hashlib.sha256(raw).hexdigest()

def bounded(path,limit):
    p=Path(path)
    if not p.is_file() or p.is_symlink() or not 0<p.stat().st_size<=limit:
        raise ValueError('Invalid local avatar asset')
    with p.open('rb') as f: b=f.read(limit+1)
    if len(b)>limit: raise ValueError('Asset too large')
    return b

def glb_data(raw):
    if len(raw)<28 or struct.unpack_from('<4sII',raw)!=(b'glTF',2,len(raw)):
        raise ValueError('Wrong GLB container')
    size,kind=struct.unpack_from('<I4s',raw,12)
    if kind!=b'JSON' or size>4*1024*1024 or size%4 or 20+size+8>len(raw):
        raise ValueError('Wrong GLB JSON chunk')
    doc=json.loads(raw[20:20+size])
    n,kind=struct.unpack_from('<I4s',raw,20+size)
    if kind!=b'BIN\x00' or n%4 or 28+size+n!=len(raw):
        raise ValueError('Wrong GLB binary chunk')
    data=raw[28+size:]
    buffers=doc.get('buffers',[])
    if (doc.get('asset',{}).get('version')!='2.0' or len(buffers)!=1
        or 'uri' in buffers[0] or type(buffers[0].get('byteLength')) is not int
        or not 0<=len(data)-buffers[0]['byteLength']<=3
        or doc.get('images') or doc.get('extensionsRequired')):
        raise ValueError('External or unsupported GLB resources')
    return doc,data

def floats(doc,data,index,kind):
    if type(index) is not int or not 0<=index<len(doc['accessors']):
        raise ValueError('Invalid accessor')
    a=doc['accessors'][index]; dims={'SCALAR':1,'VEC4':4}[kind]
    if (a.get('type')!=kind or a.get('componentType')!=5126 or 'sparse' in a
        or type(a.get('count')) is not int or not 1<=a['count']<=2048):
        raise ValueError('Unsupported animation accessor')
    v=doc['bufferViews'][a['bufferView']]
    start=v.get('byteOffset',0)+a.get('byteOffset',0)
    stride=v.get('byteStride',dims*4)
    end=start+(a['count']-1)*stride+dims*4
    if (v.get('buffer')!=0 or stride<dims*4 or start<0 or
        end>min(len(data),v.get('byteOffset',0)+v['byteLength'])):
        raise ValueError('Animation accessor exceeds binary data')
    rows=[struct.unpack_from('<'+'f'*dims,data,start+i*stride) for i in range(a['count'])]
    if not all(math.isfinite(x) for row in rows for x in row):
        raise ValueError('Nonfinite animation')
    return rows

def angle(q,r):
    return 2*math.acos(min(1,abs(sum(a*b for a,b in zip(q,r)))))

def euler_angle(v):
    x,y,z=(a*.5 for a in v)
    w=math.cos(x)*math.cos(y)*math.cos(z)+math.sin(x)*math.sin(y)*math.sin(z)
    return 2*math.acos(min(1,abs(w)))

def verify_glb(raw,revisions,parts,facial=False,advanced=False,expected_bones=None):
    if not 0<len(raw)<=MAX_GL: raise ValueError('GLB size limit')
    revisions=checked_revisions(revisions); expected_parts(parts)
    doc,data=glb_data(raw)
    if facial or advanced:
        verify_face(doc,data,advanced)
    elif any(p.get('targets') for m in doc.get('meshes',[]) for p in m.get('primitives',[])):
        raise ValueError('Unexpected morph targets in basic avatar')
    nodes=doc.get('nodes',[]); meshes=doc.get('meshes',[]); skins=doc.get('skins',[])
    if not 1<=len(nodes)<=160 or len(meshes)!=len(parts) or not 1<=len(skins)<=len(parts):
        raise ValueError('Wrong avatar geometry')
    names=[n.get('name') for n in nodes]
    if len(set(names))!=len(names) or not set(PARENTS)<=set(names):
        raise ValueError('Wrong skeleton nodes')
    mesh_nodes=[n for n in nodes if 'mesh' in n]
    if {n.get('name') for n in mesh_nodes}!=set(parts) or any('skin' not in n for n in mesh_nodes):
        raise ValueError('Wrong skinned mesh nodes')
    joints=set(names[i] for i in skins[0]['joints'])
    parents_for(joints)

    if expected_bones is not None and joints!=set(expected_bones):
        raise ValueError('Exported skeleton changed')

    for s in skins:
        if {names[i] for i in s['joints']}!=joints:
            raise ValueError('Wrong skin joints')
    names_map=clip_names(revisions)
    animations=doc.get('animations',[])
    if len(animations)!=len(names_map) or {a.get('name') for a in animations}!=set(names_map.values()):
        raise ValueError('Wrong exported animation names')
    result={}
    for name,label in names_map.items():
        p=revision_plan(revisions[name])
        a=next(x for x in animations if x['name']==label)
        channels={}
        for ch in a['channels']:
            target=ch['target']
            n=names[target['node']]
            if target['path']!='rotation' or n not in p['tracks']: continue
            if n in channels: raise ValueError('Duplicate bone rotation channel')
            s=a['samplers'][ch['sampler']]
            if s.get('interpolation','LINEAR')!='LINEAR':
                raise ValueError('Wrong interpolation')
            times=[row[0] for row in floats(doc,data,s['input'],'SCALAR')]
            q=floats(doc,data,s['output'],'VEC4')
            duration=(p['frames'][-1]-1)/FPS
            if (len(times)!=len(q) or abs(times[0])>.0001 or abs(times[-1]-duration)>.0001
                or any(b<=a for a,b in zip(times,times[1:]))
                or any(abs(sum(x*x for x in v)-1)>.001 for v in q)):
                raise ValueError('Wrong animation time or quaternion')
            for frame in sample_frames(p):
                t=(frame-1)/FPS
                idx=min(range(len(times)),key=lambda i:abs(times[i]-t))
                if abs(times[idx]-t)>.0002 or abs(angle(q[0],q[idx])-euler_angle(expected_sample(p,n,frame)))>.006:
                    raise ValueError('Exported rotation sample mismatch: '+n)
            channels[n]=len(times)
        if set(channels)!=set(p['tracks']):
            raise ValueError('Missing animated bones')
        result[label]=dict(
            duration=round((p['frames'][-1]-1)/FPS,6),
            animated_bones=len(channels),
            sampled_frames=len(sample_frames(p)))
    return result

def prepare_avatar(exe,sources,spec,paths,active):
    names=clip_names(sources)
    prepared={}; baseline=None
    for name in names:
        stamp,record=prepare_revision(exe,sources[name],spec,paths,active)
        rig=record['clip']['rig']
        if record['revision']['name']!=name:
            raise ValueError('Wrong animation: '+name)
        if baseline is None: baseline=rig
        elif rig['manifest']!=baseline['manifest'] or rig['weights']!=baseline['weights']:
            raise ValueError('Select animations of the identical refined character')
        prepared[name]=(stamp,record)
    rows,_=inspect_references([(p,'other') for p in paths],active)
    front=next((r for r in spec['references'] if r['view']=='front'),None)
    if front is None:
        raise ValueError('A saved front reference is needed for the desktop preview')
    refpath=next(p for p,r in zip(paths,rows) if r['sha256']==front['sha256'])
    review=prepare_review(exe,sources['idle'],spec,refpath,front['id'],active)
    if review[0]!=prepared['idle'][0]:
        raise ValueError('Idle source changed')
    return prepared,review

def check_sources(prepared,active):
    for stamp,record in prepared.values():
        if fingerprint(stamp[0],active)!=stamp:
            raise ValueError('Approved animation source changed')

def make_preview(render,path):
    from PIL import Image
    render_pixels(render,'front')
    with Image.open(render) as im:
        box=im.getchannel('A').getbbox()
        im=im.crop(box)
        im.thumbnail((360,512),Image.Resampling.LANCZOS)
        im.save(path,format='WEBP',lossless=True)

def package_info(folder):
    from PIL import Image
    folder=Path(folder)
    r=json.loads(bounded(folder/META,65536))
    fields={'version','spec_hash','revisions','parts','sources','glb_sha256','preview_sha256','clips'}
    version=r.get('version')
    extras={1:set(),2:{'sprites'},3:{'sprites','face'},4:{'sprites','face'}}
    if type(version) is not int or version not in extras or set(r)!=fields|extras[version]:
        raise ValueError('Wrong avatar receipt')
    names=clip_names(r['revisions'])
    if (version in (2,3,4))!=(names==EXTENDED_CLIPS): raise ValueError('Wrong avatar package version')
    if version in (3,4) and r['face']!={n:list(keys) for n,keys in face_parts(version==4).items()}:
        raise ValueError('Wrong facial rig receipt')
    if not re.fullmatch('[a-f0-9]{64}',r['spec_hash']):
        raise ValueError('Wrong avatar specification hash')
    if set(r['sources'])!=set(names) or any(not re.fullmatch('[a-f0-9]{64}',v) for v in r['sources'].values()):
        raise ValueError('Wrong source hashes')
    raw=bounded(folder/GL,MAX_GL)
    if sha(raw)!=r['glb_sha256'] or verify_glb(raw,r['revisions'],r['parts'],version in (3,4),version==4)!=r['clips']:
        raise ValueError('Invalid avatar GLB')
    raw=bounded(folder/PREVIEW,4*1024*1024)
    if sha(raw)!=r['preview_sha256']:
        raise ValueError('Invalid avatar preview')
    with Image.open(folder/PREVIEW) as im:
        if im.format!='WEBP' or im.mode!='RGBA' or not 1<=im.width<=360 or not 1<=im.height<=512 or im.n_frames!=1:
            raise ValueError('Wrong avatar preview format')
        im.load()
    if version in (2,3,4): verify_sprites(folder,r['sprites'],r['revisions'],names)
    return r

def export_avatar(exe,prepared,active,runner=run_stage,facial=False,advanced=False):
    facial=facial or advanced
    exe=blender_path(exe); clips,review=prepared
    check_sources(clips,active)
    stamp,old=clips['idle']; m=old['clip']['rig']['manifest']
    revisions=checked_revisions({n:r['revision'] for n,(_,r) in clips.items()})
    names=clip_names(revisions)
    if facial and names!=EXTENDED_CLIPS: raise ValueError('Face rig requires all six clips')
    folder=Path(tempfile.mkdtemp(prefix='Athena-avatar-',dir=Path(stamp[0]).parent))
    req=folder/'request.json'; report=folder/'report.json'; render=folder/'Preview.png'
    success=False
    try:
        req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],manifest=m)),encoding='utf-8')
        adapter=Path(__file__).resolve().parent/'scripts'/'exportDesktopAvatar.py'
        runner(exe,stamp[0],adapter,('advanced-face-export:' if advanced else 'face-export:' if facial else 'export:')+json.dumps(revisions,separators=(',',':')),req,folder/GL,report,active)
        expected=dict(revisions=revisions,clips=list(names.values()))
        if facial: expected['face']={n:list(keys) for n,keys in face_parts(advanced).items()}
        if read_report(report)!=expected:
            raise ValueError('Wrong export report')
        report.unlink()
        raw=bounded(folder/GL,MAX_GL); parts=sorted(m['parts'])
        result=verify_glb(raw,revisions,parts,facial,advanced,expected_bones=m['bones'])
        if facial:
            face_file=folder/FACE_BLEND
            face_stamp=fingerprint(face_file,active)
            runner(exe,face_file,adapter,('verify-advanced-face:' if advanced else 'verify-face:')+json.dumps(revisions,separators=(',',':')),
                   req,folder/'unused.glb',report,active)
            if read_report(report)!=expected or fingerprint(face_file,active)!=face_stamp:
                raise ValueError('Reopened facial rig changed')
            report.unlink()
        other,scene,ref,preview=review
        if other!=stamp: raise ValueError('Preview source changed')
        height=m['height']; frame=1
        req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],scene=scene,view='front',
            frame=frame,fixed_height=height)),encoding='utf-8')
        runner(exe,stamp[0],review_adapter(),'fixed',req,render,report,active)
        if read_report(report)!=dict(scene=scene,view='front',frame=1,dimensions=[384,512],fixed_height=height):
            raise ValueError('Wrong preview render report')
        make_preview(render,folder/PREVIEW)
        check_sources(clips,active)
        receipt=dict(version=1,spec_hash=m['spec_hash'],revisions=revisions,
            parts=parts,sources={n:s[-1] for n,(s,_) in clips.items()},
            glb_sha256=sha(raw),
            preview_sha256=sha(bounded(folder/PREVIEW,4*1024*1024)),clips=result)
        if names==EXTENDED_CLIPS:
            receipt['version']=2
            receipt['sprites']=render_sprites(exe,folder,clips,names,runner,active)
            check_sources(clips,active)
        if facial:
            receipt['version']=4 if advanced else 3
            receipt['face']=expected['face']
        (folder/META).write_text(json.dumps(receipt,indent=2),encoding='utf-8')
        if package_info(folder)!=receipt:
            raise ValueError('Reopened avatar package differs')
        current(active); success=True
        return dict(folder=str(folder),receipt=receipt)
    finally:
        for p in (req,report,render): p.unlink(missing_ok=True)
        if not success:
            for name in (GL,PREVIEW,META,FACE_BLEND,*map(sprite_name,names.values())): (folder/name).unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass

def avatar_root():
    return Path(os.environ['LOCALAPPDATA'])/'Athena'/'avatars'

def checked_pointer(root,p):
    root=Path(root).resolve()
    if (not isinstance(p,dict) or set(p)!={'folder','sha256'}
        or not re.fullmatch(r'Athena-avatar-[a-z0-9_]{8}',p['folder'])):
        raise ValueError('Invalid avatar pointer')
    folder=(root/p['folder']).resolve()
    if folder.parent!=root or package_info(folder)['glb_sha256']!=p['sha256']:
        raise ValueError('Invalid avatar pointer target')
    return folder/GL

def read_pointer(root):
    p=json.loads(bounded(Path(root)/'current.json',4096))
    if set(p)=={'folder','sha256'}:
        checked_pointer(root,p)
    elif set(p)=={'folder','sha256','scope','previous'} and re.fullmatch('[a-f0-9]{64}',p['scope']):
        checked_pointer(root,{k:p[k] for k in ('folder','sha256')})
        # An invalid previous package must not prevent the current avatar from loading.
        if p['previous'] is not None and (not isinstance(p['previous'],dict)
            or set(p['previous'])!={'folder','sha256'}):
            raise ValueError('Invalid rollback pointer')
    else: raise ValueError('Invalid avatar pointer')
    return p

def rollback_target(root,scope):
    p=read_pointer(root)
    if p.get('scope')!=scope or not p.get('previous'):
        raise ValueError('No previous avatar for this verified owner and device')
    return p,checked_pointer(root,p['previous'])

def rollback_avatar(root,scope,approved,active):
    p,target=rollback_target(root,scope)
    if p!=approved: raise ValueError('Avatar selection changed')
    current(active)
    root=Path(root); pointer=None
    try:
        with tempfile.NamedTemporaryFile(mode='w',encoding='utf-8',dir=root,delete=False) as f:
            pointer=Path(f.name)
            json.dump(dict(p['previous'],scope=scope,previous={k:p[k] for k in ('folder','sha256')}),f)
            f.flush(); os.fsync(f.fileno())
        if read_pointer(root)!=approved: raise ValueError('Avatar selection changed')
        current(active); os.replace(pointer,root/'current.json')
        return str(target)
    finally:
        if pointer is not None: pointer.unlink(missing_ok=True)

def install_avatar(package,root,active,scope=None):
    source=Path(package['folder']); receipt=package_info(source)
    if receipt!=package['receipt']:
        raise ValueError('Approved avatar changed')
    current(active)
    root=Path(root); root.mkdir(parents=True,exist_ok=True)
    previous=None
    if scope is not None:
        if not re.fullmatch('[a-f0-9]{64}',scope): raise ValueError('Invalid owner scope')
        try:
            old=read_pointer(root)
            candidate={k:old[k] for k in ('folder','sha256')}
            if (old.get('scope')==scope or ('scope' not in old and
                package_info(checked_pointer(root,candidate).parent)['spec_hash']==receipt['spec_hash'])):
                previous=candidate
        except (OSError,ValueError,TypeError,KeyError):
            pass
    folder=Path(tempfile.mkdtemp(prefix='Athena-avatar-',dir=root))
    files=(GL,PREVIEW,META,*map(sprite_name,receipt.get('sprites',{})))
    pointer=None; success=False
    try:
        for name in files:
            current(active); shutil.copyfile(source/name,folder/name)
        if package_info(folder)!=receipt:
            raise ValueError('Copied avatar differs')
        with tempfile.NamedTemporaryFile(mode='w',encoding='utf-8',dir=root,delete=False) as f:
            pointer=Path(f.name)
            data=dict(folder=folder.name,sha256=receipt['glb_sha256'])
            if scope is not None: data.update(scope=scope,previous=previous)
            json.dump(data,f)
            f.flush(); os.fsync(f.fileno())
        current(active)
        os.replace(pointer,root/'current.json')
        success=True
        return str(folder/GL)
    finally:
        if pointer is not None: pointer.unlink(missing_ok=True)
        if not success:
            for name in files: (folder/name).unlink(missing_ok=True)
            folder.rmdir()

def active_avatar(root):
    try:
        p=read_pointer(root)
        return Path(root).resolve()/p['folder']/GL
    except Exception:
        return None

def deactivate_avatar(root,active):
    current(active)
    (Path(root)/'current.json').unlink(missing_ok=True)