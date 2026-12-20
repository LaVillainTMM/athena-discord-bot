"""Bounded, opt-in construction of new skinned detail meshes on a neutral rig."""
import json,math,re,tempfile
from pathlib import Path
from desktopEditing import current,fingerprint,run_stage,linear_color

# Each group is indivisible. Unknown parts cannot enter the verified pipeline.
GROUPS={
    'jacket':{'DetailJacket':('detail_trim','spine')},
    'collar':{'DetailCollar':('detail_trim','neck')},
    'belt':{'DetailBelt':('detail_trim','pelvis'),'DetailBuckle':('detail_metal','pelvis')},
    'cuffs':{'DetailCuff.'+s:('detail_trim','forearm.'+s) for s in ('L','R')},
    'boots':{'DetailBoot.'+s:('detail_trim','shin.'+s) for s in ('L','R')},
    'fringe':{'DetailHair.'+str(i):('hair','head') for i in range(1,6)},
    'earrings':{'DetailEarring.'+s:('detail_metal','head') for s in ('L','R')}
}
PARTS={k:v for group in GROUPS.values() for k,v in group.items()}
LABELS={'jacket':'Open-front fitted jacket shell','collar':'Raised collar','belt':'Waist belt and buckle','cuffs':'Forearm bands',
        'boots':'Boot upper trim','fringe':'Layered hair locks','earrings':'Hoop earrings'}

def detail_roles(names):
    found=set(names)&set(PARTS)
    for group in GROUPS.values():
        if found.intersection(group) and not set(group)<=found:
            raise ValueError('Incomplete detail group')
    if found.intersection(GROUPS['fringe']) and 'HairCap' not in names:
        raise ValueError('Hair locks require existing hair')
    return {n:PARTS[n][0] for n in found}

def detail_targets(name):
    return ('spine','chest') if name=='DetailJacket' else (PARTS[name][1],)

def checked_plan(p,names):
    if (not isinstance(p,dict) or set(p)!={'groups','trim','metal','thickness'} or
        not isinstance(p['groups'],list) or not p['groups'] or
        any(not isinstance(k,str) or k not in GROUPS for k in p['groups']) or
        len(set(p['groups']))!=len(p['groups'])):
        raise ValueError('Select one or more known detail groups')
    if set(names)&set(PARTS):
        raise ValueError('Select the neutral rig BEFORE detailing; keep the original for further proportion edits')
    if 'fringe' in p['groups'] and 'HairCap' not in names:
        raise ValueError('Hair locks require existing hair')
    for c in ('trim','metal'):
        if not isinstance(p[c],str) or not re.fullmatch(r'#[a-fA-F0-9]{6}',p[c]):
            raise ValueError('Use hex colors such as #263746')
    t=p['thickness']
    if type(t) not in (int,float) or not math.isfinite(t) or not .85<=t<=1.2:
        raise ValueError('Thickness factor must be 0.85 to 1.20')
    return dict(groups=[k for k in GROUPS if k in p['groups']],
                trim=p['trim'].upper(),metal=p['metal'].upper(),thickness=float(t))

def chosen(p):
    return {n:info for k in p['groups'] for n,info in GROUPS[k].items()}

def suggested(spec,names):
    f=spec['fields']
    text=' '.join(f.get(k,'') for k in ('outfit','accessories','hair')).lower()
    terms={'jacket':r'\b(jacket|coat)\b','collar':r'\bcollar\b','belt':r'\bbelt\b','cuffs':r'\bcuffs?\b',
        'boots':r'\bboots?\b','fringe':r'\b(fringe|bangs)\b','earrings':r'\bearrings?\b'}
    # These are editable suggestions, not a visual diagnosis.
    return dict(groups=[k for k in GROUPS if re.search(terms[k],text) and
        (k!='fringe' or 'HairCap' in names)],trim='#31495D',metal='#D5AE61',thickness=1.0)

def verify_added(old,new,p):
    from desktopCharacterRefine import checked_record
    a=old['rig']['manifest']; b=new['rig']['manifest']
    checked_record(old,a['spec_hash']); checked_record(new,a['spec_hash'])
    p=checked_plan(p,a['parts']); want=chosen(p)
    if (set(b['parts'])!=set(a['parts'])|set(want)
        or any(a[k]!=b[k] for k in ('spec_hash','references','height','bones'))):
        raise ValueError('Character identity or skeleton changed')
    if any(a['parts'][n]!=b['parts'][n] or old['protected'][n]!=new['protected'][n] or
           old['bounds'][n]!=new['bounds'][n] or old['rig']['weights'][n]!=new['rig']['weights'][n]
           for n in a['parts']):
        raise ValueError('Original geometry, material, or weights changed')
    return sorted(want)

def checked_report(report,old,p):
    if not isinstance(report,dict) or set(report)!={'record','details'}:
        raise ValueError('Invalid detail report')
    names=verify_added(old,report['record'],p)
    if set(report['details'])!=set(names):
        raise ValueError('Missing detail verification')
    colors={'detail_trim':linear_color(p['trim']),'detail_metal':linear_color(p['metal'])}
    for n,r in report['details'].items():
        if (set(r)!={'rgba','closed','motion'} or r['closed'] is not True or
            type(r['motion']) not in (int,float) or not .001<=r['motion']<=2):
            raise ValueError('Detail topology or movement failed: '+n)
        c=r['rgba']
        if not isinstance(c,list) or len(c)!=4 or any(type(x) not in (int,float) or
            not math.isfinite(x) or not 0<=x<=1 for x in c):
            raise ValueError('Invalid detail color')
        role=PARTS[n][0]
        if role in colors and any(abs(x-y)>1e-5 for x,y in zip(c,colors[role])):
            raise ValueError('Approved detail color changed')
    return report

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'detailCharacter.py'

def detail_copy(exe,source,approved,old,plan,active,runner=run_stage):
    from desktopCharacterRig import read_report
    from desktopWorkflows import selected
    from desktopRigging import blender_path
    exe=blender_path(exe); source=selected(source,False)
    p=checked_plan(plan,old['rig']['manifest']['parts'])
    if fingerprint(source,active)!=approved: raise ValueError('Approved source changed')
    folder=Path(tempfile.mkdtemp(prefix='Athena-detailed-',dir=source.parent))
    req=folder/'request.json'; first=folder/'apply.json'; second=folder/'verify.json'
    out=folder/'Athena_Detailed.blend'; success=False
    try:
        req.write_text(json.dumps(dict(spec_hash=old['rig']['manifest']['spec_hash'],
            manifest=old['rig']['manifest'])),encoding='utf-8')
        key=json.dumps(p,separators=(',',':'))
        runner(exe,source,adapter(),'detail:'+key,req,out,first,active)
        a=checked_report(read_report(first),old,p); stamp=fingerprint(out,active)
        runner(exe,out,adapter(),'verify-detail:'+key,req,out,second,active)
        b=checked_report(read_report(second),old,p)
        if a!=b or fingerprint(out,active)!=stamp or fingerprint(source,active)!=approved:
            raise ValueError('Reopened detail project or original changed')
        current(active); success=True
        return dict(path=str(out),sha256=stamp[-1],source_sha256=approved[-1],
                    added=sorted(a['details']),details=a['details'])
    finally:
        for x in (req,first,second): x.unlink(missing_ok=True)
        if not success:
            out.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass

def apply(exe,source,spec,paths,views,before,plan,active):
    import desktopAppearance as a
    a.check_batch(before,active); a.check_originals(before,spec,paths,active)
    p=checked_plan(plan,before['old']['rig']['manifest']['parts'])
    candidate=detail_copy(exe,source,before['stamp'],before['old'],p,active)
    try:
        after=a.capture(exe,candidate['path'],spec,paths,views,active,baseline=before,added=True)
        verify_added(before['old'],after['old'],p)
        a.check_batch(before,active); a.check_batch(after,active)
        if after['stamp'][-1]!=candidate['sha256']: raise ValueError('Candidate changed')
        sheets=[]
        for b,c in zip(before['rows'],after['rows']):
            if (b['id'],b['view'],b['camera'])!=(c['id'],c['view'],c['camera']):
                raise ValueError('Comparison scope changed')
            out=Path(candidate['path']).parent/('Compare-'+b['id']+'.png')
            a.pair_sheet(b['review'],c['review'],out,fixed=True)
            sheets.append(dict(id=b['id'],view=b['view'],path=str(out),sha256=a.sha(out.read_bytes())))
        return dict(status='awaiting_owner_review',candidate=candidate,before=before,
                    after=after,plan=p,sheets=sheets)
    except PermissionError: raise
    except Exception as e:
        return dict(status='candidate_only',candidate=candidate,error=type(e).__name__)

def visible(view,names):
    fields=[k for k in GROUPS if (view!='face' or k in ('fringe','earrings')) and (view!='back' or k!='fringe')]
    return [k for k in fields if k!='fringe' or 'HairCap' in names]

def suggestions(plan,row,names):
    r=row['review']
    if (plan.get('status')!='proposed_only' or plan.get('source_hashes')!=
        [r['reference_preview_sha256'],r['review_preview_sha256']]):
        raise ValueError('Unbound detail proposal')
    out={}
    for s in plan['steps']:
        match=re.fullmatch(r'DETAIL ([a-z]+); (.{1,400})',s['proposal'])
        if not match: continue
        key,why=match.groups()
        evidence={plan['observations'][n]['source'] for n in s['refs']
                  if plan['observations'][n]['kind']=='observed'}
        if key in visible(row['view'],names) and evidence=={'E1','E2'}:
            out[key]=why
    return out

def analyse(batch,fetch,active):
    from desktopAppearance import check_batch
    from desktopPlanning import prepare_plan,digest
    check_batch(batch,active)
    names=batch['old']['rig']['manifest']['parts']; support={}; errors={}
    for row in batch['rows']:
        current(active)
        try:
            r=row['review']; fields=visible(row['view'],names)
            if not fields: continue
            payload=prepare_plan(r['reference'],r['preview'],
                'In the '+row['view']+' view, suggest only visible missing components supported '
                'by actual observations of both E1 and E2. Allowed built-in groups: '+
                ', '.join(k+' ('+LABELS[k]+')' for k in fields)+
                '. Start each interpretation exactly DETAIL group; reason. Omit uncertain, existing, '
                'hidden or unsupported components. No new code, colors, quality scores or downloads.',row['scene'])
            if [digest(x) for x in payload['files']]!=[r['reference_preview_sha256'],r['review_preview_sha256']]:
                raise ValueError('Changed review preview')
            for k,v in suggestions(fetch(payload),row,names).items():
                support.setdefault(k,[]).append(dict(reference=row['id'],reason=v))
        except PermissionError: raise
        except Exception as e: errors[row['id']]=type(e).__name__
    check_batch(batch,active)
    return dict(groups=[k for k in GROUPS if k in support] if not errors else [],
                support=support,errors=errors)
