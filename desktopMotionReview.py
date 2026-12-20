"""Bounded motion diagnostics and fixed-camera key-pose comparison."""
import copy,json,math,re,tempfile
from pathlib import Path
from desktopCharacterAnimationEdit import (checked_revision,revision_plan,prepare_revision,revise_copy)
from desktopCharacterReview import (VIEWS,DIMS,prepare_review,render_pixels,sha,adapter)
from desktopCharacterMotion import FPS
from desktopEditing import fingerprint,current,run_stage
from desktopCharacterRig import read_report
from desktopRigging import blender_path
from desktopPlanning import image_part,digest,MAX_BYTES

FULL_VIEWS=('front','back','left','right')
TIMING=re.compile(r'TIMING (\d{1,3}(?:,\d{1,3}){4}); (.{1,400})')
STRENGTH=re.compile(r'STRENGTH ([a-z_]+(?:\.[LR])?):([1-3])=(0\.\d{2}|1\.\d{2}); (.{1,400})')

def distances(r):
    p=revision_plan(r)
    return [max(math.degrees(math.dist(v[i],v[i+1])) for v in p['tracks'].values())
            for i in range(4)]

def diagnostics(r):
    f=checked_revision(r)['frames']; gaps=[b-a for a,b in zip(f,f[1:])]
    rates=[d*FPS/g for d,g in zip(distances(r),gaps)]
    return dict(frames=f,duration_seconds=round((f[-1]-1)/FPS,4),
        max_euler_rate_deg_s=round(max(rates),3),
        interval_rates=[round(v,3) for v in rates],
        rate_spread=round(max(rates)-min(rates),3),
        limitations='Max bone Euler-coordinate rate per interval; not physical velocity, collision or aesthetic score.')

def suggested_timing(r):
    r=checked_revision(r); d=distances(r); f=r['frames']
    gaps=[b-a for a,b in zip(f,f[1:])]
    def score(g):
        rates=[x/y for x,y in zip(d,g)]
        return round(max(rates),9),round(sum(v*v for v in rates),9)
    for _ in range(192):
        best=score(gaps); chosen=None
        for a in range(4):
            for b in range(4):
                if a==b or gaps[a]<=4 or gaps[b]>=96: continue
                candidate=list(gaps); candidate[a]-=1; candidate[b]+=1
                q=score(candidate)
                if q<best: best=q; chosen=candidate
        if chosen is None: break
        gaps=chosen
    f=[1]
    for g in gaps: f.append(f[-1]+g)
    return checked_revision(dict(r,frames=f))

def prepare_sequence(exe,source,spec,paths,refpath,rid,view,active):
    stamp,old=prepare_revision(exe,source,spec,paths,active)
    other,m,ref,raw=prepare_review(exe,source,spec,refpath,rid,active)
    if (stamp!=other or view not in FULL_VIEWS or view not in VIEWS[ref['view']]
        or m['actions']!=1 or m['armatures']!=1
        or m['range']!=[1,old['revision']['frames'][-1]]
        or set(m['parts'])!=set(old['clip']['rig']['manifest']['parts'])):
        raise ValueError('Select a matching full-body view of the verified action')
    return stamp,old,m,ref,raw

def make_sheet(rows,path,view,title):
    from PIL import Image,ImageDraw
    w=288; h=420; cols=len(rows)
    sheet=Image.new('RGB',(cols*w, h+42),(30,34,41))
    draw=ImageDraw.Draw(sheet)
    draw.text((9,7),title+' | '+view+' | fixed framing',fill='white')
    for i,row in enumerate(rows):
        with Image.open(row['path']) as im:
            rgb=Image.new('RGB',im.size,(160,160,160))
            rgb.paste(im,mask=im.getchannel('A'))
            rgb.thumbnail((w-12,h-18),Image.Resampling.LANCZOS)
            sheet.paste(rgb,(i*w+(w-rgb.width)//2,31))
        draw.text((i*w+9,h+5),'Key '+str(row['key'])+' | Frame '+str(row['frame'])+
                  ' | '+format((row['frame']-1)/FPS,'.2f')+'s',fill='white')
    sheet.save(path,format='PNG')

def render_sequence(exe,source,prepared,view,active,runner=run_stage):
    exe=blender_path(exe)
    stamp,old,m,ref,raw=prepared
    if fingerprint(source,active)!=stamp or view not in FULL_VIEWS or view not in VIEWS[ref['view']]:
        raise ValueError('Approved source or view changed')
    r=checked_revision(old['revision']); height=old['clip']['rig']['manifest']['height']
    folder=Path(tempfile.mkdtemp(prefix='Athena-motion-review-',dir=Path(stamp[0]).parent))
    req=folder/'request.json'; report=folder/'render.json'; rows=[]; created=[]; success=False
    try:
        for i,frame in enumerate(r['frames'],1):
            current(active)
            output=folder/('Key'+str(i)+'.png'); created.append(output)
            data=dict(spec_hash=m['spec_hash'],scene=m,view=view,frame=frame,fixed_height=height)
            req.write_text(json.dumps(data),encoding='utf-8')
            runner(exe,Path(stamp[0]),adapter(),'fixed',req,output,report,active)
            expected=dict(scene=m,view=view,frame=frame,dimensions=list(DIMS[view]),fixed_height=height)
            if read_report(report)!=expected: raise ValueError('Wrong fixed render metadata')
            report.unlink()
            _,box,h=render_pixels(output,view)
            rows.append(dict(key=i,frame=frame,path=str(output),sha256=h,bounds=box))
            if fingerprint(source,active)!=stamp: raise ValueError('Original project changed')
        sheets={}
        for name,subset,title in (('Sequence',rows,'Five key poses'),
                                  ('Early',rows[:3],'Early sequence'),
                                  ('Late',rows[2:],'Late sequence')):
            path=folder/(name+'.png'); created.append(path)
            make_sheet(subset,path,view,title)
            sheets[name]=dict(path=str(path),sha256=sha(path.read_bytes()))
        receipt=folder/'MotionReview.json'; created.append(receipt)
        result=dict(source_sha256=stamp[-1],reference_sha256=ref['sha256'],
            view=view,height=height,revision=r,rows=rows,sheets=sheets,
            diagnostics=diagnostics(r),receipt=str(receipt))
        receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
        check_sequence(result,prepared,view)
        current(active); success=True
        return result
    finally:
        for p in (req,report): p.unlink(missing_ok=True)
        if not success:
            for p in created: p.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass

def check_sequence(result,prepared,view):
    stamp,old,m,ref,raw=prepared
    if (result['source_sha256']!=stamp[-1] or result['reference_sha256']!=ref['sha256']
        or result['view']!=view or result['revision']!=old['revision']
        or result['height']!=old['clip']['rig']['manifest']['height']
        or result['diagnostics']!=diagnostics(old['revision'])):
        raise ValueError('Sequence identity changed')
    if [(x['key'],x['frame']) for x in result['rows']]!=list(enumerate(old['revision']['frames'],1)):
        raise ValueError('Missing or reordered key poses')
    if set(result['sheets'])!={'Sequence','Early','Late'}: raise ValueError('Missing contact sheet')
    for item in result['rows']+list(result['sheets'].values()):
        p=Path(item['path'])
        if not p.is_file() or p.stat().st_size>4*1024*1024 or sha(p.read_bytes())!=item['sha256']:
            raise ValueError('Sequence image changed')
    return result

def proposal_payload(result,revision):
    r=checked_revision(revision)
    if result['revision']!=r: raise ValueError('Wrong sequence revision')
    a,used=image_part(result['sheets']['Early']['path'],'early-key-poses',MAX_BYTES)
    b,_=image_part(result['sheets']['Late']['path'],'late-key-poses',MAX_BYTES-used)
    if [digest(a),digest(b)]!=[result['sheets'][k]['sha256'] for k in ('Early','Late')]:
        raise ValueError('Contact sheet changed')
    question=('Creative motion planning, not proof of motion quality. E1 shows keys 1-3; E2 shows '
        'keys 3-5 in the SAME fixed view, with actual frame labels. Describe visible pose differences. '
        'Neither sheet proves continuous motion, collisions, or naturalness. For optional corrections, '
        'link observations marked observed from both E1 and E2 in an interpretation or contradiction. '
        'Use exactly TIMING 1,15,30,45,61; explanation for at most one timing proposal, OR '
        'STRENGTH bone:2=0.95; explanation for at most three interior key strengths (indices 1-3 correspond to keys 2-4). '
        'Only timing and strengths of the supplied revision are editable. Use two decimals 0.80-1.20, '
        'first and last neutral, total duration unchanged for timing. Keep all unspecified fields. '
        'Omit uncertain proposals; no code, links, downloads or execution. Current revision: '+
        json.dumps(r,separators=(',',':')))
    return dict(text=question,consent=True,files=[a,b])

def proposal_revision(plan,result,revision):
    if (plan.get('status')!='proposed_only' or plan.get('source_hashes')!=
        [result['sheets'][k]['sha256'] for k in ('Early','Late')]):
        raise ValueError('Unbound visual suggestion')
    r=checked_revision(revision)
    if result['revision']!=r: raise ValueError('Wrong sequence revision')
    out=copy.deepcopy(r); seen=set()
    for s in plan['steps']:
        sources={plan['observations'][n]['source'] for n in s['refs']
                 if plan['observations'][n]['kind']=='observed'}
        if sources!={'E1','E2'}: continue
        text=s['proposal']
        match=TIMING.fullmatch(text)
        if match:
            if seen: raise ValueError('Use one timing proposal OR strength suggestions')
            f=[int(x) for x in match[1].split(',')]
            if f[-1]!=r['frames'][-1]: raise ValueError('AI timing must retain duration')
            out['frames']=f; seen.add('timing')
            continue
        match=STRENGTH.fullmatch(text)
        if match:
            n,i,v=match[1],int(match[2])-1,float(match[3]); k=(n,i)
            if 'timing' in seen or k in seen or len(seen)>=3 or n not in r['strengths']:
                raise ValueError('Unsupported or conflicting pose suggestion')
            out['strengths'][n][i]=v; seen.add(k)
    return checked_revision(out)

def compare_sequences(before,after,path):
    from PIL import Image,ImageDraw
    sheet=Image.new('RGB',(1440,940),(30,34,41))
    for i,r in enumerate((before,after)):
        with Image.open(r['sheets']['Sequence']['path']) as src:
            sheet.paste(src,(0,i*470))
    draw=ImageDraw.Draw(sheet)
    draw.text((1000,7),'BEFORE',fill='white')
    draw.text((1000,477),'AFTER',fill='white')
    sheet.save(path,format='PNG')

def correct_sequence(exe,source,spec,paths,refpath,prepared,before,revision,view,active):
    stamp,old,m,ref,raw=prepared
    check_sequence(before,prepared,view)
    candidate=revise_copy(exe,source,stamp,old,revision,active)
    sheet=Path(candidate['path']).parent/'MotionBeforeAfter.png'
    receipt=sheet.with_name('MotionCorrection.json')
    try:
        new=prepare_sequence(exe,candidate['path'],spec,paths,refpath,ref['id'],view,active)
        if (new[0][-1]!=candidate['sha256'] or new[1]['revision']!=revision
            or new[1]['clip']['rig']['manifest']!=old['clip']['rig']['manifest']):
            raise ValueError('Candidate identity changed')
        after=render_sequence(exe,candidate['path'],new,view,active)
        check_sequence(before,prepared,view); check_sequence(after,new,view)
        compare_sequences(before,after,sheet)
        check_sequence(before,prepared,view); check_sequence(after,new,view)
        if fingerprint(source,active)!=stamp or fingerprint(candidate['path'],active)!=new[0]:
            raise ValueError('Source or revised project changed')
        result=dict(status='awaiting_owner_review',candidate=candidate,before=before,after=after,
            sheet=str(sheet),sheet_sha256=sha(sheet.read_bytes()),receipt=str(receipt))
        current(active)
        receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
        current(active)
        return result,None
    except Exception as e:
        sheet.unlink(missing_ok=True); receipt.unlink(missing_ok=True)
        return dict(status='candidate_only',candidate=candidate),type(e).__name__
