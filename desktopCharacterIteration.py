"""Owner-approved, reference-bound before/after geometry review."""
import json,re
from pathlib import Path
from desktopEditing import fingerprint,current
from desktopCharacterRefine import FIELDS,checked_plan,prepare_refinement,refine_copy
from desktopCharacterReview import (VIEWS,prepare_review,render_review,sha)
from desktopPlanning import prepare_plan,digest

VISIBLE={
    'front':('shoulder_width','hip_width','face_width','eye_size','nose_size',
             'mouth_width','ear_size','hair_volume','hair_length','sleeve_width','leg_width'),
    'back':('shoulder_width','hip_width','hair_volume','hair_length','sleeve_width','leg_width'),
    'left':('torso_depth','face_depth','nose_size','ear_size','hair_volume','hair_length'),
    'right':('torso_depth','face_depth','nose_size','ear_size','hair_volume','hair_length'),
    'face':('face_width','eye_size','nose_size','mouth_width','ear_size','hair_volume')
}
FACTOR=re.compile(r'FACTOR ([a-z_]+)=(0\.\d{2}|1\.\d{2}); (.{1,400})')

def visible_fields(view,names):
    return tuple(k for k in VISIBLE[view]
                 if (k!='hair_volume' or 'HairCap' in names)
                 and (k!='hair_length' or 'HairBack' in names))

def prepare_iteration(exe,source,spec,paths,refpath,rid,view,active):
    stamp,old=prepare_refinement(exe,source,spec,paths,active)
    other,m,ref,raw=prepare_review(exe,source,spec,refpath,rid,active)
    if (stamp!=other or m['actions']!=0 or m['armatures']!=1
        or set(m['parts'])!=set(old['rig']['manifest']['parts'])
        or view not in VIEWS[ref['view']]):
        raise ValueError('Neutral rig or matched view changed')
    current(active)
    return stamp,old,m,ref,raw,m['range'][0]

def check_review(r,stamp,ref,raw,view,frame):
    expected=dict(source_sha256=stamp[-1],reference_sha256=ref['sha256'],
                  reference_preview_sha256=sha(raw),view=view,frame=frame)
    if any(r.get(k)!=v for k,v in expected.items()):
        raise ValueError('Review identity mismatch')
    for key,h in (('reference',sha(raw)),('preview',r['review_preview_sha256']),
                  ('render',r['render_sha256'])):
        p=Path(r[key])
        if not p.is_file() or p.stat().st_size>4*1024*1024 or sha(p.read_bytes())!=h:
            raise ValueError('Review file changed: '+key)
    return r

def proposal_payload(before,m,old):
    fields=visible_fields(before['view'],old['rig']['manifest']['parts'])
    payload=prepare_plan(before['reference'],before['preview'],
        'Assess the '+before['view']+' view of this neutral stylized character. '
        'Only suggest up to three visible, modest relative geometry adjustments. '
        'For a candidate correction, begin its interpretation detail exactly '
        'FACTOR field=0.95; explanation, using two decimal digits and a factor '
        'from 0.90 to 1.10 excluding 1.00. Allowed fields: '+', '.join(fields)+
        '. Factors are tentative, not image measurements; link actual observations '
        'from both images. If uncertain, omit the factor. No other edit type. '
        'Independent framing, pose and lighting may differ.',m)
    if [digest(x) for x in payload['files']]!=[
        before['reference_preview_sha256'],before['review_preview_sha256']]:
        raise ValueError('Preview bytes changed')
    return payload

def proposal_factors(plan,before,old):
    if (plan.get('status')!='proposed_only' or plan.get('source_hashes')!=[
        before['reference_preview_sha256'],before['review_preview_sha256']]):
        raise ValueError('Proposal is not bound to these images')
    names=old['rig']['manifest']['parts']
    allowed=visible_fields(before['view'],names)
    candidates={}
    for step in plan['steps']:
        match=FACTOR.fullmatch(step['proposal'])
        if not match: continue
        field,value,_=match.groups()
        value=float(value)
        sources={plan['observations'][n]['source'] for n in step['refs']
                 if plan['observations'][n]['kind']=='observed'}
        if field not in allowed or not .90<=value<=1.10 or value==1 or sources!={'E1','E2'}:
            continue
        if field in candidates:
            raise ValueError('Duplicate model factors; use manual review')
        candidates[field]=value
    if len(candidates)>3:
        raise ValueError('Too many model factors; use manual review')
    return {k:candidates.get(k,1.0) for k in FIELDS}

def pair_sheet(before,after,out,fixed=False):
    from PIL import Image,ImageDraw
    sheet=Image.new('RGB',(1200,580),(30,34,41))
    draw=ImageDraw.Draw(sheet)
    for i,(path,label) in enumerate(((before['reference'],'Saved reference'),
        (before['preview'],'Before refinement'),(after['preview'],'After refinement'))):
        with Image.open(path) as im:
            im=im.convert('RGB')
            im.thumbnail((380,512),Image.Resampling.LANCZOS)
            sheet.paste(im,(10+i*400+(380-im.width)//2,38+(512-im.height)//2))
        draw.text((10+i*400,16),label,fill='white')
    draw.text((12,560),'View: '+before['view']+(' | Matched camera' if fixed else ' | Independent framing')+' | Owner visual review required',fill='white')
    with Path(out).open('xb') as f: sheet.save(f,format='PNG')

def apply_iteration(exe,source,spec,refpath,prepared,before,plan,view,active):
    stamp,old,m,ref,raw,frame=prepared
    check_review(before,stamp,ref,raw,view,frame)
    checked_plan(plan,old['rig']['manifest']['parts'])
    if fingerprint(source,active)!=stamp: raise ValueError('Approved original changed')
    candidate=refine_copy(exe,source,stamp,old,plan,active)
    # The verified candidate is retained if the still comparison later fails.
    sheet=Path(candidate['path']).parent/'BeforeAfter.png'
    receipt=sheet.with_name('Iteration.json')
    try:
        other,m2,ref2,raw2=prepare_review(exe,candidate['path'],spec,refpath,ref['id'],active)
        if (other[-1]!=candidate['sha256'] or m2!=m or ref2!=ref or raw2!=raw):
            raise ValueError('Candidate scene or reference changed')
        after=render_review(exe,candidate['path'],other,m2,ref2,raw2,view,frame,active)
        check_review(before,stamp,ref,raw,view,frame)
        check_review(after,other,ref,raw,view,frame)
        if fingerprint(source,active)!=stamp or fingerprint(candidate['path'],active)!=other:
            raise ValueError('Project changed during comparison')
        pair_sheet(before,after,sheet)
        check_review(before,stamp,ref,raw,view,frame)
        check_review(after,other,ref,raw,view,frame)
        result=dict(status='awaiting_owner_review',candidate=candidate,
            before=before,after=after,sheet=str(sheet),sheet_sha256=sha(sheet.read_bytes()),
            receipt=str(receipt),limitations='Independent camera framing; no automatic likeness or acceptance.')
        current(active)
        with receipt.open('x',encoding='utf-8') as f: json.dump(result,f,indent=2)
        current(active)
        return result,None
    except Exception as e:
        sheet.unlink(missing_ok=True); receipt.unlink(missing_ok=True)
        return dict(status='candidate_only',candidate=candidate),type(e).__name__
