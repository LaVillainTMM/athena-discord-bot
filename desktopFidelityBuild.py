"""Two bounded reconstruction rounds, with matched cameras and immutable checkpoints."""
import re,tempfile
from pathlib import Path
import desktopAppearance as appearance
import desktopDetail as detail
import desktopMesh as mesh
import desktopProduction as production
import desktopReferenceBuild as reference
from desktopCharacterRig import spec_hash
from desktopEditing import current
from desktopFidelityFields import FIELDS
from desktopStudioFields import defaults as studio_defaults
from desktopAtelier import defaults as atelier_defaults,reference_sheet
from desktopWorkflows import selected

MAX_REBUILDS=2

def initial(spec,studio=False,atelier=False):
    if atelier and not studio: raise ValueError('Atelier requires studio mode')
    return mesh.checked_plan(dict(reference.initial(spec),**{k:v[2] for k,v in FIELDS.items()},**(studio_defaults() if studio else {}),**(atelier_defaults() if atelier else {})))

def next_plan(design,shape,old_detail,spec):
    """Carry forward accepted geometry/detail; only new, supported changes.
    Conflicts or absent evidence never remove existing fitted components.
    """
    if design['errors']: return shape,old_detail
    candidate=mesh.checked_plan(design['shape'])
    if set(candidate)!=set(shape) or any(k not in candidate for k in FIELDS): raise ValueError('Incomplete fidelity design')
    proposed=design['detail']
    groups=set((old_detail or {}).get('groups',()))|set((proposed or {}).get('groups',()))
    # A new bald proposal conflicts with previously constructed locks: hold it.
    if candidate['hair_style']=='none' and 'fringe' in groups:
        if old_detail and 'fringe' in old_detail['groups']:
            candidate=mesh.checked_plan(dict(candidate,hair_style=shape['hair_style']))
        else: groups.remove('fringe')
    if not groups: return candidate,None
    d=detail.suggested(spec,mesh.part_roles(candidate))
    d.update(old_detail or {})
    d['groups']=[g for g in detail.GROUPS if g in groups]
    # Keep previous colors unless an unconflicted absolute proposal exists.
    for k in ('trim','metal'):
        votes=design['support'].get(k,[])
        if votes and k not in design['held'] and len({v for _,v in votes})==1:
            d[k]=votes[0][1]
    return candidate,detail.checked_plan(d,mesh.part_roles(candidate))

def combine(batches,spec,active):
    if not batches: raise ValueError('Missing matched reference renders')
    first=batches[0]
    if any(b['stamp']!=first['stamp'] or b['old']!=first['old'] or len(b['rows'])!=1 for b in batches):
        raise ValueError('Inconsistent character review')
    rows=[b['rows'][0] for b in batches]
    ids=[r['id'] for r in spec['references'] if r['view'] in ('front','side','back','face')]
    if [r['id'] for r in rows]!=ids: raise ValueError('Incomplete or reordered reference views')
    batch=dict(stamp=first['stamp'],old=first['old'],rows=rows)
    appearance.check_batch(batch,active)
    return batch

def run(parent,exe,spec,scope,paths,sides,advanced,fetch,active,authorize,notify=lambda _:None,studio=False,initial_shape=None,initial_detail=None,atelier=False):
    current(active);authorize()
    if fetch is None and not studio: raise ValueError('Legacy fidelity construction requires visual analysis')
    if type(studio) is not bool or fetch is not None and not callable(fetch): raise ValueError('Invalid sculpt review mode')
    if not isinstance(scope,str) or not re.fullmatch(r'[a-f0-9]{64}',scope):
        raise PermissionError('No authenticated scope')
    parent=selected(parent,True).resolve(strict=True)
    if atelier and len(spec['references'])!=5:
        raise ValueError('Five saved references required')
    shape=initial(spec,studio,atelier)
    if initial_shape is not None:
        proposed=mesh.checked_plan(initial_shape)
        if set(proposed)!=set(shape): raise ValueError('Wrong initial sculpt schema')
        shape=proposed
    if initial_detail is not None:
        if not studio: raise ValueError('Initial fitted components require Studio mode')
        initial_detail=detail.checked_plan(initial_detail,mesh.part_roles(shape))
    production.plan_for(spec,'new',shape,initial_detail,sides,advanced)
    refs,images=mesh.bind_references(spec,paths,active)
    views=appearance.view_map(spec,paths,sides,active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-fidelity-',dir=parent))
    notify('Fidelity workspace: '+str(folder))
    coverage=reference_sheet(folder,refs,images) if atelier else None
    if coverage: notify('Assigned reference views missing: '+str(coverage['missing']))
    calls=0; limit=(MAX_REBUILDS+1)*len(views) if fetch is not None else 0

    def guard():
        current(active);authorize();current(active)

    def bounded_fetch(payload):
        nonlocal calls
        guard()
        if calls>=limit: raise PermissionError('Approved visual request limit reached')
        calls+=1
        return fetch(payload)

    def build(shape,d,baseline):
        guard()
        plan=production.plan_for(spec,'new',shape,d,sides,advanced)
        root=production.create(folder,exe,spec,scope,plan,None,active)
        notify('Production checkpoint: '+str(root/production.CHECKPOINT))
        sink=[]
        production.run(root,exe,spec,scope,paths,active,authorize,
                       notify=notify,review_baseline=baseline,review_sink=sink)
        state=production.load(root,spec,scope,active)
        if production.report(root,state,spec)['status']!='appearance_ready':
            raise ValueError('Character is not ready for appearance review')
        source=production.record_path(root,state['done']['detail' if d else 'neutral'],active)
        batch=combine(sink,spec,active)
        if Path(batch['stamp'][0])!=source: raise ValueError('Wrong reviewed candidate')
        appearance.check_originals(batch,spec,paths,active)
        return root,source,batch

    d=initial_detail
    notify('Constructing detailed baseline and verified rig')
    root,source,baseline=build(shape,d,None)
    base=source; batch=baseline
    starting_shape=shape
    history=[]; seen={(str(shape),str(d))}
    sheets=[]; last=None; status='candidate_ready'; reason='Review completed'
    for round_no in range(MAX_REBUILDS+1):
        guard()
        if fetch is None:
            last=dict(shape=shape,detail=d,changes={},groups={},support={},held={},reports={},errors={})
            history.append(dict(pass_number=1,checkpoint=str(root/production.CHECKPOINT),
                                candidate=str(source),sha256=batch['stamp'][-1],shape=shape,detail=d,design=last))
            reference.write_receipt(folder,'FidelityPass-1.json',history[-1])
            reason='Local sculpt only; owner appearance review required, no AI comparison requested';break
        notify('Fidelity visual analysis pass '+str(round_no+1))
        design=reference.scan(batch,shape,spec,bounded_fetch,active,fidelity=True,studio=studio) if studio else reference.scan(batch,shape,spec,bounded_fetch,active,fidelity=True)
        guard();appearance.check_originals(batch,spec,paths,active)
        last=design
        history.append(dict(pass_number=round_no+1,checkpoint=str(root/production.CHECKPOINT),
                            candidate=str(source),sha256=batch['stamp'][-1],shape=shape,
                            detail=d,design=design))
        receipt=reference.write_receipt(folder,'FidelityPass-'+str(round_no+1)+'.json',history[-1])
        if design['errors']:
            status='candidate_only';reason='Incomplete visual analysis; no further change applied';break
        new_shape,new_detail=next_plan(design,shape,d,spec)
        if new_shape==shape and new_detail==d:
            reason='No further supported changes';break
        if round_no>=MAX_REBUILDS:
            reason='Two reconstruction rounds reached; remaining suggestions not applied';break
        if (str(new_shape),str(new_detail)) in seen:
            reason='Repeated proposal held to avoid oscillation';break
        seen.add((str(new_shape),str(new_detail)))
        guard();notify('Constructing separate candidate '+str(round_no+1))
        shape,d=new_shape,new_detail
        root,source,batch=build(shape,d,baseline)
        guard();appearance.check_batch(baseline,active);appearance.check_batch(batch,active)
        sheets=[]
        for b,a in zip(baseline['rows'],batch['rows']):
            guard()
            if (b['id'],b['view'],b['camera'])!=(a['id'],a['view'],a['camera']):
                raise ValueError('Matched camera changed')
            out=folder/('FidelityCompare-'+str(round_no+1)+'-'+b['id']+'.png')
            appearance.pair_sheet(b['review'],a['review'],out,fixed=True)
            sheets.append(dict(id=b['id'],path=str(out),sha256=appearance.sha(out.read_bytes())))
        appearance.check_batch(batch,active)
    guard();appearance.check_originals(batch,spec,paths,active)
    if not sheets:
        sheets=[dict(id=r['id'],path=r['review']['sheet'],
                     sha256=production.digest_file(r['review']['sheet'],active,8*1024*1024)) for r in batch['rows']]
    review=reference.write_receipt(folder,'FidelityReview.json',dict(version=1,scope=scope,
        spec_hash=spec_hash(spec),status=status,decision='pending_owner_review',reason=reason,
        baseline=str(base),candidate=str(source),checkpoint=str(root/production.CHECKPOINT),
        rounds=len(history)-1,passes=[str(folder/('FidelityPass-'+str(i+1)+'.json')) for i in range(len(history))],
        sheets=sheets,requests=calls,limit=limit,remaining=last,
        limitations=('Anatomically contoured editable segmented sculpt with synthetic vertex colors; no exact likeness or texture extraction.' if studio else 'Stylized segmented reconstruction with synthetic vertex colors; no exact likeness or texture extraction.')))
    # Existing desktop production handoff consumes this same shape of result.
    return dict(status=status,reason=reason,folder=str(folder),baseline=str(base),
        baseline_sheets=[r['review']['sheet'] for r in baseline['rows']],design_receipt=str(folder/'FidelityPass-1.json'),
        candidate=str(source),checkpoint=str(root/production.CHECKPOINT),review_receipt=review,
        design=dict(changes={k:v for k,v in shape.items() if v!=starting_shape[k]},
                    groups=(d or {}).get('groups',[]),held=last['held']),residual=last,
        sheets=sheets,calls=calls,limit=limit,coverage=coverage)
