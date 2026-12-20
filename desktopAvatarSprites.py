"""Verified, locally rendered 2D atlas fallback for the extended avatar."""
import hashlib,json,os,re,tempfile
from pathlib import Path
from desktopCharacterAnimationEdit import revision_plan
from desktopCharacterMotion import sample_frames,FPS
from desktopEditing import current

CELL=(192,256)
ATLAS=(768,512)
LABELS=('Idle','Wave','Listen','Talk','Walk','Think')

def sprite_name(label):
    if label not in LABELS:
        raise ValueError('Wrong sprite label')
    return 'Motion_'+label+'.webp'

def frame_times(revision):
    frames=sample_frames(revision_plan(revision))
    ms=[round((f-1)*1000/FPS) for f in frames]
    return frames[:-1],[b-a for a,b in zip(ms,ms[1:])]

def sprite_hash(path):
    p=Path(path)
    if not p.is_file() or p.is_symlink() or not 0<p.stat().st_size<=4*1024*1024:
        raise ValueError('Invalid sprite asset')
    return hashlib.sha256(p.read_bytes()).hexdigest()

def make_sprite(paths,output):
    from PIL import Image

    if len(paths)!=8:
        raise ValueError('Eight poses required')

    atlas=Image.new('RGBA',ATLAS)
    seen=set()

    for i,path in enumerate(paths):
        with Image.open(path) as im:
            if im.format!='PNG' or im.size!=CELL or im.mode!='RGBA':
                raise ValueError('Wrong sprite frame')

            im.load()
            box=im.getchannel('A').getbbox()

            if not box or box[0]<1 or box[1]<1 or box[2]>=CELL[0] or box[3]>=CELL[1]:
                raise ValueError('Empty or clipped sprite frame')

            seen.add(hashlib.sha256(im.tobytes()).hexdigest())
            atlas.paste(im,((i%4)*CELL[0],(i//4)*CELL[1]))

    if len(seen)<3:
        raise ValueError('Insufficient sprite motion')

    atlas.save(output,format='WEBP',lossless=True)

    return sprite_hash(output)

def verify_sprites(folder,sprites,revisions,names):
    from PIL import Image

    if not isinstance(sprites,dict) or set(sprites)!=set(names.values()):
        raise ValueError('Missing sprite states')

    for name,label in names.items():
        row=sprites[label]

        if not isinstance(row,dict) or set(row)!={'sha256','durations'} or row['durations']!=frame_times(revisions[name])[1]:
            raise ValueError('Wrong sprite timing')

        path=Path(folder)/sprite_name(label)

        if sprite_hash(path)!=row['sha256']:
            raise ValueError('Sprite changed')

        with Image.open(path) as im:
            if im.format!='WEBP' or im.size!=ATLAS or im.mode!='RGBA' or im.n_frames!=1:
                raise ValueError('Wrong sprite atlas')

            im.load()
            seen=set()

            for i in range(8):
                x,y=(i%4)*CELL[0],(i//4)*CELL[1]
                cell=im.crop((x,y,x+CELL[0],y+CELL[1]))
                box=cell.getchannel('A').getbbox()

                if not box or box[0]<1 or box[1]<1 or box[2]>=CELL[0] or box[3]>=CELL[1]:
                    raise ValueError('Invalid sprite cell')

                seen.add(hashlib.sha256(cell.tobytes()).hexdigest())

            if len(seen)<3:
                raise ValueError('Static sprite atlas')

    return sprites

def render_sprites(exe,folder,clips,names,runner,active):
    result={}
    adapter=Path(__file__).resolve().parent/'scripts'/'renderAvatarFrames.py'

    for name,label in names.items():
        current(active)

        stamp,record=clips[name]
        r=record['revision']
        frames,durations=frame_times(r)
        m=record['clip']['rig']['manifest']

        with tempfile.TemporaryDirectory(prefix='Athena-sprite-',dir=folder) as tmp:
            p=Path(tmp)
            req=p/'request.json'
            report=p/'report.json'

            req.write_text(
                json.dumps(dict(spec_hash=m['spec_hash'],manifest=m)),
                encoding='utf-8')

            runner(exe,stamp[0],adapter,
                   'sprites:'+json.dumps(r,separators=(',',':')),
                   req,p/'frames',report,active)

            if json.loads(report.read_text(encoding='utf-8'))!=dict(frames=frames,size=list(CELL)):
                raise ValueError('Wrong sprite render report')

            raw=make_sprite(
                [p/'frames'/('%02d.png'%i) for i in range(8)],
                folder/sprite_name(label))

            result[label]=dict(sha256=raw,durations=durations)

    return result

def display_mode(root):
    try:
        p=Path(root)/'display.json'

        if p.is_symlink() or p.stat().st_size>128:
            return 'auto'

        mode=json.loads(p.read_text(encoding='utf-8'))

        return mode if mode in ('auto','lightweight') else 'auto'

    except (OSError,ValueError,TypeError):
        return 'auto'

def set_display_mode(root,mode,active):
    if mode not in ('auto','lightweight'):
        raise ValueError('Wrong visualizer mode')

    current(active)

    root=Path(root)
    root.mkdir(parents=True,exist_ok=True)

    p=None

    try:
        with tempfile.NamedTemporaryFile(
            mode='w',encoding='utf-8',dir=root,delete=False) as f:

            p=Path(f.name)
            json.dump(mode,f)

        current(active)
        os.replace(p,root/'display.json')

    finally:
        if p is not None:
            p.unlink(missing_ok=True)