"""Owner-approved choreography of verified Athena actions, without replacing them."""
import hashlib,json,math,tempfile
from pathlib import Path
from desktopCharacterAnimationEdit import checked_revision,revision_plan,prepare_revision,check_record
from desktopCharacterMotion import FPS
from desktopCharacterRig import checked_result,read_report
from desktopCharacterReview import render_pixels,DIMS
from desktopEditing import fingerprint,current,run_stage
from desktopRigging import blender_path

ACTION='AthenaMotion_Choreography'
MAX_FRAMES=601
VIEWS=('front','back','left','right')

def plan_for(revisions,hold):
    if not isinstance(revisions,list) or not 2<=len(revisions)<=8:
        raise ValueError('Select 2-8 verified clips in playback order')
    if type(hold) is not int or not 0<=hold<=24:
        raise ValueError('Neutral pause must be 0-24 frames')
    revisions=[checked_revision(r) for r in revisions]
    end=1+sum(r['frames'][-1]-1 for r in revisions)+hold*(len(revisions)-1)
    if end>MAX_FRAMES: raise ValueError('Sequence exceeds 25 seconds at 24 FPS')
    return dict(revisions=revisions,hold=hold)

def timeline(plan):
    if not isinstance(plan,dict) or set(plan)!={'revisions','hold'}:
        raise ValueError('Invalid choreography plan')
    plan=plan_for(plan['revisions'],plan['hold'])
    clips=[revision_plan(r) for r in plan['revisions']]
    names=sorted({n for p in clips for n in p['tracks']})
    tracks={n:{} for n in names}; segments=[]; start=1
    for i,p in enumerate(clips):
        times=[start+f-1 for f in p['frames']]
        for n in names:
            for f,v in zip(times,p['tracks'].get(n,[[0.,0.,0.]]*5)):
                tracks[n][f]=v
        j=max(range(1,4),key=lambda j:max(math.dist([0,0,0],v[j]) for v in p['tracks'].values()))
        segments.append(dict(name=p['name'],start=start,end=times[-1],preview=times[j]))
        start=times[-1]+plan['hold']
    times=sorted(tracks[names[0]])
    return dict(frames=times,tracks={n:[tracks[n][t] for t in times] for n in names},
                segments=segments,end=times[-1])

def samples(t):
    # Every integer frame and every interval midpoint (including half frames).
    return sorted(set(range(1,t['end']+1))|{(a+b)/2 for a,b in zip(t['frames'],t['frames'][1:])})

def expected(t,n,frame):
    times=t['frames']; values=t['tracks'][n]
    if frame==times[-1]: return values[-1]
    i=next(i for i in range(len(times)-1) if times[i]<=frame<times[i+1])
    x=(frame-times[i])/(times[i+1]-times[i]); u=x*x*(3-2*x)
    return [a+(b-a)*u for a,b in zip(values[i],values[i+1])]

def diagnostics(t):
    # Analytic peak local Euler-coordinate rates for cubic smoothstep segments.
    peak=accel=0.; baseline=0.
    for i,(a,b) in enumerate(zip(t['frames'],t['frames'][1:])):
        sec=(b-a)/FPS
        distance=max(math.degrees(math.dist(v[i],v[i+1])) for v in t['tracks'].values())
        baseline=max(baseline,distance/sec)
        peak=max(peak,1.5*distance/sec); accel=max(accel,6*distance/sec**2)
    return dict(duration_seconds=round((t['end']-1)/FPS,4),
        linear_peak_euler_deg_s=round(baseline,3),
        eased_peak_euler_deg_s=round(peak,3),
        eased_peak_euler_deg_s2=round(accel,3),
        continuous_zero_velocity_at_keys=True,
        limitations='Local Euler-coordinate estimates, not real-world speed, collision detection or visual quality scores.')

def plan_digest(plan):
    return hashlib.sha256(json.dumps(plan,sort_keys=True,separators=(',',':')).encode()).hexdigest()

def prepare(exe,sources,spec,refs,hold,active,runner=run_stage):
    if not isinstance(sources,list) or not 2<=len(sources)<=8 or type(hold) is not int or not 0<=hold<=24:
        raise ValueError('Select 2-8 projects and a 0-24 frame pause')
    prepared=[]; baseline=None
    for source in sources:
        stamp,record=prepare_revision(exe,source,spec,refs,active,runner)
        rig=record['clip']['rig']
        if baseline is None: baseline=rig
        elif rig['manifest']!=baseline['manifest'] or rig['weights']!=baseline['weights']:
            raise ValueError('All clips must use the same character, materials and rig weights')
        prepared.append((stamp,record))
    plan=plan_for([r['revision'] for _,r in prepared],hold)
    current(active)
    return prepared,plan

def report_check(r,baseline,plan):
    t=timeline(plan)
    expected_fields={'rig','action','plan','end','curves','keyframes','samples','metrics','segments','mesh_motion'}
    if not isinstance(r,dict) or set(r)!=expected_fields:
        raise ValueError('Invalid choreography report')
    rig=checked_result(r['rig'],baseline['manifest'])
    if rig['weights']!=baseline['weights']: raise ValueError('Rig weights changed')
    expected_report=dict(action=ACTION,plan=plan_digest(plan),end=t['end'],curves=3*len(t['tracks']),
        keyframes=len(t['frames']),samples=len(samples(t)),metrics=diagnostics(t),segments=t['segments'])
    if any(r[k]!=v for k,v in expected_report.items()): raise ValueError('Unexpected choreography structure')
    motion=r['mesh_motion']
    if set(motion)!=set(baseline['manifest']['parts']) or any(
        type(v) not in (int,float) or not math.isfinite(v) or not 0<=v<=2 for v in motion.values()
    ) or sum(v>=.001 for v in motion.values())<2:
        raise ValueError('Invalid mesh motion')
    return r

def compose(exe,prepared,plan,view,active,runner=run_stage):
    exe=blender_path(exe)
    if view not in VIEWS: raise ValueError('Select fixed full-body camera view')
    if not isinstance(prepared,list) or not 2<=len(prepared)<=8: raise ValueError('Invalid sources')
    baseline=prepared[0][1]['clip']['rig']; m=baseline['manifest']
    revisions=[]
    def check_sources():
        for stamp,record in prepared:
            if fingerprint(stamp[0],active)!=stamp: raise ValueError('Approved source changed')
    for stamp,record in prepared:
        revisions.append(check_record(record,m['spec_hash'],baseline)['revision'])
    if plan!=plan_for(revisions,plan['hold']): raise ValueError('Approved plan differs')
    check_sources(); current(active)
    folder=Path(tempfile.mkdtemp(prefix='Athena-choreography-',dir=Path(prepared[0][0][0]).parent))
    req=folder/'request.json'; report=folder/'report.json'; output=folder/'Athena_Choreography.blend'
    receipt=folder/'Choreography.json'; sheet=folder/'Choreography.png'; created=[]; success=False
    adapter=Path(__file__).resolve().parent/'scripts'/'composeCharacter.py'
    renderer=adapter.with_name('reviewCharacter.py')
    try:
        req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],manifest=m)),encoding='utf-8')
        payload=json.dumps(plan,separators=(',',':'),sort_keys=True)
        source=Path(prepared[0][0][0])
        runner(exe,source,adapter,'compose:'+payload,req,output,report,active)
        first=report_check(read_report(report),baseline,plan); report.unlink()
        stamp=fingerprint(output,active)
        runner(exe,output,adapter,'verify:'+payload,req,output,report,active)
        second=report_check(read_report(report),baseline,plan); report.unlink()
        if first!=second or fingerprint(output,active)!=stamp: raise ValueError('Reopened choreography differs')
        from PIL import Image,ImageDraw
        segments=first['segments']; cols=min(4,len(segments)); rows=(len(segments)+cols-1)//cols
        canvas=Image.new('RGB',(cols*288,rows*420+32),(30,34,41)); draw=ImageDraw.Draw(canvas)
        draw.text((8,8),'Athena choreography | '+view+' | fixed camera',fill='white')
        previews=[]
        for i,s in enumerate(segments):
            current(active)
            if fingerprint(output,active)!=stamp: raise ValueError('Verified output changed')
            png=folder/('Pose'+str(i+1)+'.png'); created.append(png)
            req.write_text(json.dumps(dict(spec_hash=m['spec_hash'],view=view,frame=s['preview'],
                                         fixed_height=m['height'])),encoding='utf-8')
            runner(exe,output,renderer,'choreography-fixed',req,png,report,active)
            r=read_report(report); report.unlink()
            if (r.get('view')!=view or r.get('frame')!=s['preview'] or r.get('fixed_height')!=m['height']
                or r.get('dimensions')!=list(DIMS[view]) or r['scene']['range']!=[1,first['end']]):
                raise ValueError('Wrong choreography render')
            image,box,h=render_pixels(png,view); image.thumbnail((272,382),Image.Resampling.LANCZOS)
            x=(i%cols)*288; y=(i//cols)*420+32
            canvas.paste(image,(x+(288-image.width)//2,y))
            draw.text((x+8,y+390),str(i+1)+'. '+s['name']+' | Frame '+str(s['preview']),fill='white')
            previews.append(dict(path=str(png),sha256=h,bounds=box,frame=s['preview']))
        canvas.save(sheet,format='PNG')
        check_sources()
        if fingerprint(output,active)!=stamp: raise ValueError('Verified output changed')
        result=dict(path=str(output),sha256=stamp[-1],sources=[dict(path=s[0],sha256=s[-1]) for s,_ in prepared],
            plan=plan,segments=segments,metrics=first['metrics'],curves=first['curves'],samples=first['samples'],
            contact_sheet=str(sheet),previews=previews,receipt=str(receipt))
        receipt.write_text(json.dumps(result,indent=2),encoding='utf-8')
        current(active); success=True
        return result
    finally:
        for p in (req,report): p.unlink(missing_ok=True)
        if not success:
            for p in (output,receipt,sheet,*created): p.unlink(missing_ok=True)
            try: folder.rmdir()
            except OSError: pass
