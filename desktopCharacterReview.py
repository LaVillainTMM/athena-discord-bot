"""Local matched-view previews; no source edits or automatic cloud uploads."""
import base64,hashlib,json,io,math,tempfile
from pathlib import Path
from desktopCharacter import validate,inspect_references
from desktopCharacterRig import spec_hash,expected_parts,read_report
from desktopEditing import fingerprint,current,run_stage
from desktopRigging import blender_path
from desktopWorkflows import selected

VIEWS={'front':('front',),'side':('left','right'),'back':('back',),'face':('face',)}
DIMS={'front':(384,512),'back':(384,512),'left':(384,512),'right':(384,512),'face':(384,384)}

def sha(raw): return hashlib.sha256(raw).hexdigest()

def reference(spec,path,rid,active):
    validate(spec)
    saved=next((r for r in spec['references'] if r['id']==rid),None)
    if saved is None or saved['view'] not in VIEWS:
        raise ValueError('Choose a saved front, side, back or face reference')
    rows,previews=inspect_references([(path,saved['view'])],active)
    if any(rows[0][k]!=saved[k] for k in ('sha256','width','height')):
        raise ValueError('Original reference bytes do not match')
    raw=base64.b64decode(previews[0]['data'],validate=True)
    return saved,raw

def checked_scene(m,spec,ref,raw):
    if not isinstance(m,dict) or set(m)!={'spec_hash','parts','references','range','actions','armatures','materials'} or m['spec_hash']!=spec_hash(spec):
        raise ValueError('Wrong character project')
    expected_parts(m['parts'])
    if any(type(v) is not int or not 8<=v<=10000 for v in m['parts'].values()):
        raise ValueError('Unsupported mesh size')
    refs=m['references']
    if set(refs)!={r['id']+'_'+r['view'] for r in spec['references']} or refs[ref['id']+'_'+ref['view']]!=sha(raw):
        raise ValueError('Packed reference gallery differs from the selected preview')
    if any(not isinstance(h,str) or len(h)!=64 or any(c not in '0123456789abcdef' for c in h) for h in refs.values()):
        raise ValueError('Invalid reference hash')
    ends=m['range']
    if not isinstance(ends,list) or len(ends)!=2 or any(type(n) is not int for n in ends) or not -1000<=ends[0]<=ends[1]<=100000:
        raise ValueError('Unsupported timeline')
    if m['armatures'] not in (0,1) or type(m['actions']) is not int or not 0<=m['actions']<=1 or type(m['materials']) is not int or not 1<=m['materials']<=64:
        raise ValueError('Unsupported project structure')
    return m

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'reviewCharacter.py'

def prepare_review(exe,source,spec,path,rid,active,runner=run_stage):
    exe=blender_path(exe); source=selected(source,False)
    ref,raw=reference(spec,path,rid,active)
    stamp=fingerprint(source,active)
    with tempfile.TemporaryDirectory(prefix='Athena-review-inspect-') as t:
        p=Path(t); req=p/'request.json'; report=p/'report.json'
        req.write_text(json.dumps({'spec_hash':spec_hash(spec)}),encoding='utf-8')
        runner(exe,source,adapter(),'inspect',req,p/'unused.png',report,active)
        m=checked_scene(read_report(report),spec,ref,raw)
    if fingerprint(source,active)!=stamp: raise ValueError('Project changed')
    current(active)
    return stamp,m,ref,raw

def checked_camera(camera):
    if not isinstance(camera,dict) or set(camera)!={'center','scale'}:
        raise ValueError('Wrong matched camera fields')
    c=camera['center']; s=camera['scale']
    if (not isinstance(c,list) or len(c)!=3
        or any(type(v) not in (int,float) or not math.isfinite(v) or abs(v)>5 for v in c)
        or type(s) not in (int,float) or not math.isfinite(s) or not .1<=s<=6):
        raise ValueError('Invalid matched camera')
    return dict(center=[float(v) for v in c],scale=float(s))

def render_request(m,ref,raw,view,frame):
    if view not in VIEWS.get(ref['view'],()) or type(frame) is not int or not m['range'][0]<=frame<=m['range'][1]:
        raise ValueError('View or frame does not match the approved scope')
    if m['references'].get(ref['id']+'_'+ref['view'])!=sha(raw):
        raise ValueError('Reference preview changed')
    return dict(spec_hash=m['spec_hash'],scene=m,view=view,frame=frame)

def render_pixels(path,view):
    from PIL import Image
    raw=Path(path).read_bytes()
    if not 1<=len(raw)<=4*1024*1024: raise ValueError('Render size limit')
    with Image.open(io.BytesIO(raw)) as im:
        if im.format!='PNG' or im.mode!='RGBA' or im.size!=DIMS[view] or getattr(im,'n_frames',1)!=1:
            raise ValueError('Unexpected rendered image')
        im.load()
        rgba=im.copy()
    alpha=rgba.getchannel('A')
    box=alpha.point(lambda x:255 if x>=128 else 0).getbbox()
    w,h=rgba.size
    if not box or (box[2]-box[0])*(box[3]-box[1])<w*h*.04:
        raise ValueError('Blank or tiny character render')
    if view!='face' and (box[0]<3 or box[1]<3 or box[2]>w-3 or box[3]>h-3):
        raise ValueError('Character clipped by full-body camera')
    background=Image.new('RGB',rgba.size,(160,160,160))
    background.paste(rgba,mask=alpha)
    return background,list(box),sha(raw)

def create_sheet(refpath,currentpath,out,view,frame):
    from PIL import Image,ImageDraw
    sheet=Image.new('RGB',(816,580),(30,34,41))
    draw=ImageDraw.Draw(sheet)
    for index,(path,title) in enumerate(((refpath,'Saved reference'),(currentpath,'Blender preview'))):
        with Image.open(path) as im:
            im=im.convert('RGB')
            scale=min(384/im.width,512/im.height)
            im=im.resize((max(1,round(im.width*scale)),max(1,round(im.height*scale))),Image.Resampling.LANCZOS)
            x=12+index*408+(384-im.width)//2; y=38+(512-im.height)//2
            sheet.paste(im,(x,y))
        draw.text((12+index*408,16),title,fill='white')
    draw.text((12,560),'View: '+view+' | Frame: '+str(frame)+' | No likeness score',fill='white')
    sheet.save(out,format='PNG')

def render_review(exe,source,approved,m,ref,raw,view,frame,active,runner=run_stage,camera=None):
    exe=blender_path(exe); source=selected(source,False)
    req=render_request(m,ref,raw,view,frame)
    if camera is not None: req['camera']=checked_camera(camera)
    if fingerprint(source,active)!=approved: raise ValueError('Approved project changed')
    folder=Path(tempfile.mkdtemp(prefix='Athena-visual-review-',dir=source.parent))
    request=folder/'request.json'; report=folder/'render.json'
    render=folder/'Render.png'; original=folder/'Reference.jpg'
    preview=folder/'RenderReview.jpg'; sheet=folder/'Comparison.png'
    receipt=folder/'Review.json'; success=False
    try:
        request.write_text(json.dumps(req),encoding='utf-8')
        runner(exe,source,adapter(),'matched' if camera is not None else 'render',request,render,report,active)
        r=read_report(report)
        expected=dict(scene=m,view=view,frame=frame,dimensions=list(DIMS[view]))
        if camera is not None: expected['camera']=req['camera']
        if r!=expected:
            raise ValueError('Render metadata mismatch')
        image,box,digest=render_pixels(render,view)
        original.write_bytes(raw)
        image.save(preview,format='JPEG',quality=92)
        create_sheet(original,preview,sheet,view,frame)
        if fingerprint(source,active)!=approved: raise ValueError('Original project changed')
        current(active)
        result=dict(view=view,frame=frame,source_sha256=approved[-1],
            reference_sha256=ref['sha256'],reference_preview_sha256=sha(raw),
            render_sha256=digest,review_preview_sha256=sha(preview.read_bytes()),
            bounds=box,dimensions=list(DIMS[view]),
            limitations='Still preview; no automatic likeness, motion-quality or hidden-geometry score.',
            reference=str(original),preview=str(preview),render=str(render),sheet=str(sheet),
            receipt=str(receipt))
        if camera is not None: result['camera']=req['camera']
        receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
        current(active); success=True
        return result
    finally:
        for p in (request,report): p.unlink(missing_ok=True)
        if not success:
            for p in (render,original,preview,sheet,receipt): p.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass

def comparison_payload(result,m):
    from desktopPlanning import prepare_plan,digest
    payload=prepare_plan(result['reference'],result['preview'],
        'Compare this '+result['view']+' still at frame '+str(result['frame'])+
        ' to the saved character reference. Both are normalized previews. '
        'Lighting, scale, cropping and viewpoint may differ; no exact likeness score.',
        m)
    if [digest(p) for p in payload['files']]!=[result['reference_preview_sha256'],result['review_preview_sha256']]:
        raise ValueError('Review images changed since rendering')
    return payload
