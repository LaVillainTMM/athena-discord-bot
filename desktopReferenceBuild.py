"""Reference-guided construction of a new stylized character, never executable model output."""
import json,re,statistics,tempfile
from pathlib import Path
import desktopAppearance as appearance
import desktopDetail as detail
import desktopMesh as mesh
import desktopProduction as production
from desktopCharacterRig import prepare_rig,rig_copy,spec_hash
from desktopEditing import current
from desktopPlanning import prepare_plan,digest
from desktopWorkflows import selected
from desktopFidelityFields import FIELDS as FIDELITY, VISIBLE as FIDELITY_VISIBLE

from desktopStudioFields import FIELDS as STUDIO, VISIBLE as STUDIO_VISIBLE

NUMERIC=mesh.MEASURES|mesh.FEATURES|FIDELITY|STUDIO
COLORS=set(mesh.COLORS)|{'trim','metal'}
FACE=('jaw_width','cheek_width','eye_width','eye_height','eye_spacing',
      'nose_width','mouth_width','brow_width','skin','eyes','hair','hair_style','hair_volume')
BODY=('heads','shoulders','hips','legs','waist_width','arm_width','leg_width','top','bottom','shoes','trim','metal')
VISIBLE={
    'front':FACE+BODY+('hair_length',),
    'face':FACE+('metal',),
    'back':BODY+('hair','hair_style','hair_length','hair_volume'),
    'left':('depth','nose_depth','hair_length','hair_volume','hair_style','hair','skin','top','bottom','shoes','trim','metal'),
    'right':('depth','nose_depth','hair_length','hair_volume','hair_style','hair','skin','top','bottom','shoes','trim','metal')
}
SET=re.compile(r'BUILD ([a-z_]+)=([#A-Za-z0-9.\-]+); (.{1,350})')
ADD=re.compile(r'DETAIL ([a-z]+); (.{1,350})')
MAX_PER_VIEW=8

def initial(spec):
    return mesh.checked_plan(dict(mesh.suggested_plan(spec),**{k:v[2] for k,v in mesh.FEATURES.items()}))

def value(field,raw):
    if field in NUMERIC:
        if field=='height' or not re.fullmatch(r'-?\d{1,2}(?:\.\d{1,3})?',raw): raise ValueError('Not a supported visual estimate')
        n=float(raw); low,high,_=NUMERIC[field]
        if not low<=n<=high: raise ValueError('Outside construction range')
        return n
    if field in COLORS and re.fullmatch(r'#[0-9a-fA-F]{6}',raw): return raw.upper()
    if field=='hair_style' and raw in mesh.STYLES: return raw
    raise ValueError('Not a supported construction value')

def group_fields(view,names):
    # Unlike the preexisting detail review, proposals may add hair to a bald baseline.
    return [k for k,parts in detail.GROUPS.items()
            if not set(parts)&set(names) and (view!='face' or k in ('fringe','earrings'))
            and (view!='back' or k!='fringe')]

def allowed_fields(view,fidelity=False,studio=False):
    base=VISIBLE[view]
    extra=FIDELITY_VISIBLE[view] if fidelity else ()
    if studio:
        # Front shows many controls; keep the compact endpoint vocabulary within 1000 characters.
        if view=='front':
            extra=tuple(k for k in extra if not k.endswith(('_variation','_roughness')) and k not in ('ear_size','foot_length'))
        extra+=STUDIO_VISIBLE[view]
    return base+extra

def proposals(plan,row,names,fidelity=False,studio=False):
    r=row['review']; fields=allowed_fields(row['view'],fidelity,studio)
    if plan.get('status')!='proposed_only' or plan.get('source_hashes')!=[r['reference_preview_sha256'],r['review_preview_sha256']]:
        raise ValueError('Unbound visual proposal')
    choices={}; duplicates=set(); groups=set()
    for step in plan['steps']:
        observed={plan['observations'][n]['source'] for n in step['refs'] if plan['observations'][n]['kind']=='observed'}
        if observed!={'E1','E2'} or step.get('kind')!='interpretations': continue
        match=SET.fullmatch(step['proposal'])
        if match:
            field,raw,_=match.groups()
            if field not in fields: continue
            try: v=value(field,raw)
            except ValueError: continue
            if field in choices: duplicates.add(field)
            choices[field]=v
        else:
            match=ADD.fullmatch(step['proposal'])
            if match and match[1] in group_fields(row['view'],names): groups.add(match[1])
    if len(choices)+len(groups)>MAX_PER_VIEW: raise ValueError('Too many proposed construction edits')
    return dict(values={k:v for k,v in choices.items() if k not in duplicates},groups=sorted(groups),held=sorted(duplicates))

def merge(ideas,baseline,spec):
    baseline=mesh.checked_plan(baseline)
    suggested={}; support={}; groups={}; held={}
    for rid,row in ideas.items():
        for k,v in row['values'].items(): support.setdefault(k,[]).append((rid,v))
        for k in row['groups']: groups.setdefault(k,[]).append(rid)
        for k in row['held']: held.setdefault(k,[]).append(rid)
    for k,rows in support.items():
        if k in held: continue
        vals=[v for _,v in rows]
        if k in NUMERIC:
            # Hold disagreement larger than a quarter of the supported range.
            lo,hi,_=NUMERIC[k]
            if max(vals)-min(vals)>(hi-lo)*.25:
                held[k]=rows;continue
            suggested[k]=round(statistics.median(vals),3)
        elif len(set(vals))==1: suggested[k]=vals[0]
        else: held[k]=rows
    shape=dict(baseline,**{k:v for k,v in suggested.items() if k in baseline})
    if shape['hair_style']=='none':
        for k in ('hair_volume','hair_length','hair_wave','hair_variation','hair_roughness','hair_flow','hair_ridge'):
            if k in suggested and k in baseline: held[k]=support[k];shape[k]=baseline[k]
        if 'fringe' in groups: held['fringe']=groups.pop('fringe')
    elif shape['hair_style']!='long' and 'hair_length' in suggested:
        held['hair_length']=support['hair_length'];shape['hair_length']=baseline['hair_length']
    try: shape=mesh.checked_plan(shape)
    except ValueError:
        # Combination may conflict with a valid torso despite individually valid estimates.
        for k in ('heads','legs'):
            if k in suggested and k in baseline: held[k]=support[k];shape[k]=baseline[k]
        shape=mesh.checked_plan(shape)
    d=None
    if groups:
        d=detail.suggested(spec,mesh.part_roles(shape))
        d.update(groups=[k for k in detail.GROUPS if k in groups])
        for k in ('trim','metal'):
            if k in suggested: d[k]=suggested[k]
        d=detail.checked_plan(d,mesh.part_roles(shape))
    return dict(shape=shape,detail=d,support=support,groups=groups,held=held,
                changes={k:v for k,v in shape.items() if v!=baseline[k]})

def fidelity_goal(view,names,studio=False):
    # Group identical ranges to stay inside the existing 1000-character goal contract.
    bins={}
    for k in allowed_fields(view,True,studio):
        kind=('%g-%g'%NUMERIC[k][:2] if k in NUMERIC else '#RRGGBB' if k in COLORS else 'short/long/none')
        bins.setdefault(kind,[]).append(k)
    vocabulary='; '.join(','.join(keys)+':'+kind for kind,keys in bins.items())
    if studio:
        return ('Compare '+view+' E1 reference/E2 render; max 8 edits observed in both. '
                'BUILD field=value; reason or DETAIL group; reason. Omit uncertain. Heads=head count. '
                'Allowed: '+vocabulary+'. DETAIL: '+','.join(group_fields(view,names))+'. No code.')
    return ('Compare '+view+' E1 reference/E2 render. Max 8 edits, observed in both. '
            'Use BUILD field=value; reason or DETAIL group; reason. Omit uncertain. '
            'Variation = synthetic color; roughness = finish; heads = head count; geometry ratios/multipliers. '
            'Allowed: '+vocabulary+'. DETAIL: '+','.join(group_fields(view,names))+'. No code.')

def scan(batch,shape,spec,fetch,active,fidelity=False,studio=False):
    appearance.check_batch(batch,active)
    names=batch['old']['rig']['manifest']['parts']
    rows={}; reports={}; errors={}
    for row in batch['rows']:
        current(active)
        try:
            fields=allowed_fields(row['view'],fidelity,studio)
            # Compact bounded vocabulary; values never enter Blender as code.
            vocabulary=', '.join(k+':'+str(NUMERIC[k][0])+'-'+str(NUMERIC[k][1])
                if k in NUMERIC else k+(':#RRGGBB' if k in COLORS else ':short/long/none') for k in fields)
            payload=prepare_plan(row['review']['reference'],row['review']['preview'],
                fidelity_goal(row['view'],names,studio=studio) if fidelity else
                'Propose at most eight supported absolute construction values for the '+row['view']+' view. '
                'Heads=head count; shoulders,hips,legs,depth are fractions of height; other numeric fields are neutral mesh multipliers. Omit uncertain/hidden features. '
                'Use BUILD field=value; reason or DETAIL group; reason. Allowed BUILD: '+vocabulary+
                '. Allowed DETAIL: '+','.join(group_fields(row['view'],names))+
                '. Compare E1 and E2; no code or new asset requests.',row['scene'])
            if [digest(x) for x in payload['files']]!=[row['review']['reference_preview_sha256'],row['review']['review_preview_sha256']]:
                raise ValueError('Preview changed')
            result=fetch(payload)
            rows[row['id']]=proposals(result,row,names,fidelity=fidelity,studio=studio);reports[row['id']]=result
        except PermissionError: raise
        except Exception as e: errors[row['id']]=type(e).__name__
    appearance.check_batch(batch,active)
    result=merge(rows,shape,spec)
    if errors:
        result.update(shape=shape,detail=None,changes={})
    return dict(result,reports=reports,errors=errors)

def write_receipt(folder,name,data):
    path=folder/name
    with path.open('x',encoding='utf-8') as f: json.dump(data,f,indent=2)
    return str(path)

def run(parent,exe,spec,scope,paths,sides,advanced,fetch,active,authorize,notify=lambda _:None):
    """Construct baseline and at most one AI-guided production candidate; pause before animation."""
    current(active);authorize()
    if not isinstance(scope,str) or not re.fullmatch(r'[a-f0-9]{64}',scope):
        raise PermissionError('No authenticated scope')
    parent=selected(parent,True).resolve(strict=True)
    shape=initial(spec)
    # Verify exact original references and camera choices before creating any files.
    production.plan_for(spec,'new',shape,None,sides,advanced)
    refs,images=mesh.bind_references(spec,paths,active)
    views=appearance.view_map(spec,paths,sides,active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-reference-build-',dir=parent))
    notify('Reference workspace: '+str(folder))
    def guard():
        current(active);authorize();current(active)
    guard();notify('Constructing baseline character')
    block=mesh.build_character(exe,folder,spec,shape,refs,images,active)
    guard();notify('Rigging and verifying baseline')
    stamp,manifest=prepare_rig(exe,block['path'],spec,active)
    rig=rig_copy(exe,block['path'],stamp,manifest,active)
    guard();notify('Rendering matched reference views')
    before=appearance.capture(exe,rig['path'],spec,paths,views,active)
    calls=0;limit=2*len(views)
    def bounded_fetch(payload):
        nonlocal calls
        guard()
        if calls>=limit: raise PermissionError('Approved visual request limit reached')
        calls+=1
        return fetch(payload)
    guard();notify('Analyzing reference geometry, palette and fitted detail')
    design=scan(before,shape,spec,bounded_fetch,active)
    guard();appearance.check_originals(before,spec,paths,active)
    base=dict(version=1,spec_hash=spec_hash(spec),baseline=rig['path'],baseline_sha256=before['stamp'][-1],
              references=[r['review'] for r in before['rows']],design=design,requests=calls,limit=limit)
    receipt=write_receipt(folder,'ReferenceDesign.json',base)
    result=dict(folder=str(folder),baseline=rig['path'],baseline_sheets=[r['review']['sheet'] for r in before['rows']],
                design_receipt=receipt,design=design,calls=calls,limit=limit)
    if design['errors'] or not (design['changes'] or design['detail']):
        return dict(result,status='baseline_only',reason='Incomplete visual analysis' if design['errors'] else 'No supported changes')
    guard();notify('Constructing reference-guided production candidate')
    plan=production.plan_for(spec,'new',design['shape'],design['detail'],sides,advanced)
    candidate=production.create(folder,exe,spec,scope,plan,None,active)
    notify('Candidate production checkpoint: '+str(candidate/production.CHECKPOINT))
    production.run(candidate,exe,spec,scope,paths,active,authorize,notify=notify)
    state=production.load(candidate,spec,scope,active)
    if production.report(candidate,state,spec)['status']!='appearance_ready': raise ValueError('Candidate not ready for review')
    key='detail' if plan['detail'] else 'neutral'
    source=production.record_path(candidate,state['done'][key],active)
    guard()
    result.update(candidate=str(source),checkpoint=str(candidate/production.CHECKPOINT))
    try:
        notify('Rendering final character with the original cameras')
        appearance.check_batch(before,active);appearance.check_originals(before,spec,paths,active)
        after=appearance.capture(exe,source,spec,paths,views,active,baseline=before,added=True)
        sheets=[]
        for b,a in zip(before['rows'],after['rows']):
            guard()
            if (b['id'],b['view'],b['camera'])!=(a['id'],a['view'],a['camera']): raise ValueError('Changed review scope')
            out=folder/('DesignCompare-'+b['id']+'.png')
            appearance.pair_sheet(b['review'],a['review'],out,fixed=True)
            sheets.append(dict(id=b['id'],path=str(out),sha256=appearance.sha(out.read_bytes())))
        appearance.check_batch(before,active);appearance.check_batch(after,active)
        guard();notify('Evaluating remaining visible differences')
        residual=scan(after,design['shape'],spec,bounded_fetch,active)
        guard();appearance.check_originals(after,spec,paths,active)
        receipt=write_receipt(folder,'ReferenceReview.json',dict(version=1,decision='pending_owner_review',
            candidate=str(source),candidate_sha256=after['stamp'][-1],checkpoint=result['checkpoint'],
            sheets=sheets,initial=receipt,residual=residual,requests=calls,limit=limit,
            limitations='Stylized bounded mesh construction. Estimates are not measurements or a likeness score.'))
        return dict(result,status='candidate_ready' if not residual['errors'] else 'candidate_only',
            sheets=sheets,review_receipt=receipt,residual=residual,calls=calls)
    except PermissionError: raise
    except Exception as e:
        return dict(result,status='candidate_only',reason=type(e).__name__,calls=calls)
