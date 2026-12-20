"""Bounded multi-view appearance review, geometry correction and re-evaluation."""
import json,math,re,statistics
from pathlib import Path
from desktopCharacter import inspect_references
from desktopMesh import bind_references
from desktopCharacterRefine import FIELDS,DETAIL_FIELDS,checked_plan,prepare_refinement,refine_copy
from desktopCharacterReview import VIEWS,DIMS,checked_camera,prepare_review,render_review,sha
from desktopCharacterIteration import VISIBLE,check_review,pair_sheet
from desktopEditing import current,fingerprint
from desktopPlanning import prepare_plan,digest
from desktopCharacterMotion import CLIPS,motion_copy
from desktopCharacterAnimationEdit import original_revision,prepare_revision,revise_copy

ALL_FIELDS=FIELDS+DETAIL_FIELDS
MAX_CYCLES=2
MAX_EDITS=5
DETAIL_VISIBLE={
    'front':('eye_width','eye_height','nose_width','mouth_height','brow_width','brow_height','jaw_width','cheek_width'),
    'face':('eye_width','eye_height','nose_width','mouth_height','brow_width','brow_height','jaw_width','cheek_width'),
    'left':('nose_depth',),'right':('nose_depth',),'back':()
}
FACTOR=re.compile(r'FACTOR ([a-z_]+)=(0\.\d{2}|1\.\d{2}); (.{1,400})')
FACE=('Head','Nose','Mouth','Ear.','Eye.','Iris.','Pupil.','Brow.','HairCap','DetailHair.','DetailEarring.')

def allowed(view,names):
    return tuple(k for k in VISIBLE[view]+DETAIL_VISIBLE[view]
                 if (k!='hair_volume' or 'HairCap' in names)
                 and (k!='hair_length' or 'HairBack' in names))

def camera_for(bounds,view):
    boxes=[b for n,b in bounds.items() if view!='face' or n.startswith(FACE)]
    if not boxes: raise ValueError('No geometry for camera')
    low=[min(b[0][i] for b in boxes) for i in range(3)]
    high=[max(b[1][i] for b in boxes) for i in range(3)]
    span=[b-a for a,b in zip(low,high)]
    w,h=DIMS[view]
    horizontal=span[1 if view in ('left','right') else 0]
    return checked_camera(dict(center=[(a+b)/2 for a,b in zip(low,high)],
                               scale=max(.1,max(span[2],horizontal*h/w)*1.35)))

def view_map(spec,paths,side_views,active):
    rows,_=inspect_references([(p,'other') for p in paths],active)
    by_hash={r['sha256']:str(p) for r,p in zip(rows,paths)}
    if set(by_hash)!={r['sha256'] for r in spec['references']}:
        raise ValueError('Select all exact saved reference images')
    side_ids={r['id'] for r in spec['references'] if r['view']=='side'}
    if set(side_views)!=side_ids or any(v not in ('left','right') for v in side_views.values()):
        raise ValueError('Choose the camera side for each side reference')
    out=[dict(id=r['id'],path=by_hash[r['sha256']],view=side_views.get(r['id'],r['view']))
         for r in spec['references'] if r['view'] in VIEWS]
    if not out: raise ValueError('At least one front, back, side or face reference needed')
    return out

def capture(exe,source,spec,paths,views,active,baseline=None,added=False):
    current(active)
    stamp,old=prepare_refinement(exe,source,spec,paths,active)
    if baseline is not None and len(views)!=len(baseline['rows']):
        raise ValueError('Matched reference set changed')
    fixed={r['id']:r for r in baseline['rows']} if baseline else {}
    rows=[]
    for v in views:
        current(active)
        other,scene,ref,raw=prepare_review(exe,source,spec,v['path'],v['id'],active)
        if (other!=stamp or scene['actions']!=0 or scene['armatures']!=1
            or set(scene['parts'])!=set(old['rig']['manifest']['parts'])
            or v['view'] not in VIEWS.get(ref['view'],())):
            raise ValueError('Neutral rig or reference mismatch')
        cam=fixed[v['id']]['camera'] if baseline else camera_for(old['bounds'],v['view'])
        frame=scene['range'][0]
        if baseline and (fixed[v['id']]['view']!=v['view'] or fixed[v['id']]['frame']!=frame
                         or fixed[v['id']]['ref']!=ref or
                         ({k:x for k,x in fixed[v['id']]['scene'].items() if not added or k not in ('parts','materials')}!=
                          {k:x for k,x in scene.items() if not added or k not in ('parts','materials')})):
            raise ValueError('Baseline comparison scope changed')
        r=render_review(exe,source,stamp,scene,ref,raw,v['view'],frame,active,camera=cam)
        check_review(r,stamp,ref,raw,v['view'],frame)
        if r.get('camera')!=cam: raise ValueError('Matched camera changed')
        rows.append(dict(v,scene=scene,ref=ref,camera=cam,frame=frame,review=r))
    if fingerprint(source,active)!=stamp: raise ValueError('Project changed during review')
    return dict(stamp=stamp,old=old,rows=rows)

def check_batch(batch,active):
    stamp=batch['stamp']
    if fingerprint(stamp[0],active)!=stamp: raise ValueError('Reviewed project changed')
    for row in batch['rows']:
        r=row['review']; p=Path(r['reference'])
        if not p.is_file() or p.stat().st_size>4*1024*1024: raise ValueError('Reference preview missing')
        raw=p.read_bytes()
        if sha(raw)!=row['scene']['references'][row['id']+'_'+row['ref']['view']]:
            raise ValueError('Reference preview changed')
        check_review(r,stamp,row['ref'],raw,row['view'],row['frame'])
        if r.get('camera')!=row['camera']: raise ValueError('Review camera changed')
    current(active)

def payload(row,names):
    r=row['review']; fields=allowed(row['view'],names)
    p=prepare_plan(r['reference'],r['preview'],
        'Review '+row['view']+' view. Report visible facial shape, hair, clothing, color and accessories; '
        'distinguish missing or obscured features. Suggest at most four tentative relative geometry '
        'factors from 0.90 to 1.10 excluding 1.00, only if supported by observed evidence in both images. '
        'Start interpretation exactly FACTOR field=0.95; explanation. Allowed fields: '+', '.join(fields)+
        '. Omit uncertain or unsupported factors. These are not measured ratios. Do not propose code, '
        'new topology, asset downloads or a likeness score.',row['scene'])
    if [digest(x) for x in p['files']]!=[r['reference_preview_sha256'],r['review_preview_sha256']]:
        raise ValueError('Image changed before analysis')
    return p

def factors(plan,row,names):
    r=row['review']
    if (plan.get('status')!='proposed_only' or plan.get('source_hashes')!=
        [r['reference_preview_sha256'],r['review_preview_sha256']]):
        raise ValueError('Unbound appearance proposal')
    results={}; held=set()
    for step in plan['steps']:
        match=FACTOR.fullmatch(step['proposal'])
        if not match: continue
        field,value,_=match.groups(); value=float(value)
        sources={plan['observations'][n]['source'] for n in step['refs']
                 if plan['observations'][n]['kind']=='observed'}
        if field not in allowed(row['view'],names) or not .90<=value<=1.10 or value==1 or sources!={'E1','E2'}:
            continue
        if field in results: held.add(field)
        results[field]=value
    if len(results)>4: return {}
    return {k:v for k,v in results.items() if k not in held}

def merge(proposals):
    values={}
    for rid,p in proposals.items():
        for field,value in p.items():
            if field not in ALL_FIELDS or type(value) not in (int,float) or not .90<=value<=1.10 or value==1:
                raise ValueError('Invalid proposed geometry factor')
            values.setdefault(field,[]).append((rid,value))
    ranked=[]; held={}
    for k,rows in values.items():
        numbers=[v for _,v in rows]
        if min(numbers)<1<max(numbers) or max(numbers)-min(numbers)>.04000001:
            held[k]=rows
        else:
            value=round(statistics.median(numbers),2)
            if value!=1: ranked.append((k,value,len(rows)))
    ranked.sort(key=lambda x:(-x[2],-abs(x[1]-1),x[0]))
    selected={k:v for k,v,_ in ranked[:MAX_EDITS]}
    return dict(plan={k:selected.get(k,1.0) for k in ALL_FIELDS},
                held=held,deferred=[k for k,_,_ in ranked[MAX_EDITS:]],support=values)

def analyse(batch,fetch,active):
    check_batch(batch,active)
    names=batch['old']['rig']['manifest']['parts']
    proposals={}; reports={}; errors={}
    for row in batch['rows']:
        current(active)
        try:
            plan=fetch(payload(row,names))
            proposals[row['id']]=factors(plan,row,names)
            reports[row['id']]=plan
        except PermissionError: raise
        except Exception as e:
            errors[row['id']]=type(e).__name__
    check_batch(batch,active)
    result=merge(proposals)
    # An incomplete scan can be reviewed manually, but must not recommend edits
    # based only on the views that happened to succeed.
    if errors: result['plan']={k:1.0 for k in ALL_FIELDS}
    return dict(result,reports=reports,errors=errors)

def exact_plan(plan,names):
    p=checked_plan(plan,names)
    if set(p)!=set(ALL_FIELDS) or sum(v!=1 for v in p.values())>MAX_EDITS or any(not .90<=v<=1.10 for v in p.values()):
        raise ValueError('Use all fields, at most five changes, each 0.90 to 1.10')
    return p

def check_originals(batch,spec,paths,active):
    refs,_=bind_references(spec,paths,active)
    if batch['old']['rig']['manifest']['references']!={r['id']:r['preview_hash'] for r in refs}:
        raise ValueError('Original reference previews changed')

def apply(exe,source,spec,paths,views,before,plan,active):
    check_batch(before,active)
    check_originals(before,spec,paths,active)
    p=exact_plan(plan,before['old']['rig']['manifest']['parts'])
    candidate=refine_copy(exe,source,before['stamp'],before['old'],p,active)
    try:
        after=capture(exe,candidate['path'],spec,paths,views,active,baseline=before)
        check_batch(before,active); check_batch(after,active)
        if after['stamp'][-1]!=candidate['sha256']: raise ValueError('Candidate changed')
        folder=Path(candidate['path']).parent
        sheets=[]
        for b,a in zip(before['rows'],after['rows']):
            if (a['id'],a['view'],a['camera'])!=(b['id'],b['view'],b['camera']):
                raise ValueError('Comparison order or camera changed')
            out=folder/('Compare-'+b['id']+'.png')
            pair_sheet(b['review'],a['review'],out,fixed=True)
            sheets.append(dict(id=b['id'],view=b['view'],path=str(out),sha256=sha(out.read_bytes())))
        result=dict(status='awaiting_owner_review',candidate=candidate,sheets=sheets,
                    before=before,after=after,plan=p)
        check_batch(before,active); check_batch(after,active)
        return result
    except PermissionError: raise
    except Exception as e:
        return dict(status='candidate_only',candidate=candidate,error=type(e).__name__)

def finish(result,analysis,decision,active,before_analysis=None):
    if decision not in ('accepted','rejected','continue','deferred') or result['status']!='awaiting_owner_review':
        raise ValueError('Review required')
    check_batch(result['before'],active); check_batch(result['after'],active)
    for row in result['sheets']:
        path=Path(row['path'])
        if not path.is_file() or path.stat().st_size>8*1024*1024 or sha(path.read_bytes())!=row['sha256']:
            raise ValueError('Comparison changed')
    path=Path(result['candidate']['path']).parent/'AppearanceReview.json'
    # Keep local evidence receipts rather than embedding all mesh data.
    data=dict(version=1,decision=decision,plan=result['plan'],candidate=result['candidate'],
        before=[r['review'] for r in result['before']['rows']],
        after=[r['review'] for r in result['after']['rows']],sheets=result['sheets'],
        initial_analysis=before_analysis,residual_analysis=analysis,
        limitations='Matched local cameras, not registered reference photos. AI suggestions are provisional; no automatic likeness or acceptance.')
    current(active)
    with path.open('x',encoding='utf-8') as f: json.dump(data,f,indent=2)
    return str(path)

def rebuild_clips(exe,spec,paths,source_batch,accepted,existing,active):
    """Recreate verified template revisions on accepted geometry; originals remain."""
    check_batch(source_batch,active); check_batch(accepted,active)
    check_originals(accepted,spec,paths,active)
    if existing and set(existing)!=set(CLIPS): raise ValueError('Select all six previous animations')
    revisions={n:original_revision(n) for n in CLIPS}
    original=source_batch['old']['rig']
    stamps=[]
    for n,path in existing.items():
        stamp,r=prepare_revision(exe,path,spec,paths,active)
        if (r['revision']['name']!=n or r['clip']['rig']['manifest']!=original['manifest']
            or r['clip']['rig']['weights']!=original['weights']):
            raise ValueError('Existing clip does not match the original neutral rig')
        revisions[n]=r['revision']; stamps.append(stamp)
    baseline=accepted['old']['rig']; stamp=accepted['stamp']
    outputs={}
    for n,r in revisions.items():
        current(active)
        clip=motion_copy(exe,stamp[0],stamp,baseline,n,active)
        if r!=original_revision(n):
            approved,old=prepare_revision(exe,clip['path'],spec,paths,active)
            clip=revise_copy(exe,clip['path'],approved,old,r,active)
        outputs[n]=clip['path']
    for s in stamps:
        if fingerprint(s[0],active)!=s: raise ValueError('Original animation changed')
    check_batch(accepted,active)
    return outputs
