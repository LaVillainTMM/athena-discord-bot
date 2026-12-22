"""Stage 2AH23: read-only guided calibration and recognition diagnostics.

Only reduced local game-client features are returned. No screenshots, input,
virtual controller creation, or cloud calls. Existing profiles are unchanged
until the owner approves a validated replacement.
"""
import copy
import time

import desktopCombat as combat
from desktopGameAI import capture_client, same_aspect
from desktopPlayer2 import Player2Error, check

SAMPLE_COUNTS=(2,3)
AUDIT_COUNT=12
REASONS=('capture_unavailable','slow_capture','aspect_mismatch','halt',
         'hud_unrecognized','hud_ambiguous','cue_unrecognized','cue_ambiguous','recognized')


def checked_regions(regions):
    if not isinstance(regions,dict) or set(regions)!={'hud','cue'}:
        raise ValueError('HUD and cue regions required')
    for box in regions.values():
        combat.region(box)
    return regions


def validate_samples(result,count):
    if (type(count) is not int or count not in SAMPLE_COUNTS or
        not isinstance(result,dict) or set(result)!={'status','samples'} or
        result['status']!='sampled' or not isinstance(result['samples'],list) or
        len(result['samples'])!=count):
        raise ValueError('Incomplete live samples')
    rows=[combat.checked_feature(row) for row in result['samples']]
    if len({(r['hud'],r['cue']) for r in rows})!=count:
        raise ValueError('Capture distinct poses or scenes, not duplicate frames')
    if any(not same_aspect(r['size'],rows[0]['size']) for r in rows):
        raise ValueError('Keep the game aspect ratio unchanged')
    return result


def build_profile(samples,mappings,regions,mode,slot):
    checked_regions(regions);combat.local_identity(mode,slot)
    if not isinstance(samples,dict) or not isinstance(mappings,dict):
        raise ValueError('Missing live calibration data')
    states=combat.local_states([s for s in samples if s!='halt'])
    if set(samples)!=set(states) or set(mappings)!=set(states[:-1]):
        raise ValueError('Capture all live states and halt')
    rows={}
    for state in states:
        result=samples[state]
        if not isinstance(result,dict) or not isinstance(result.get('samples'),list):
            raise ValueError('Missing live samples')
        examples=validate_samples(result,len(result['samples']))['samples']
        actions=[] if state=='halt' else combat.checked_actions(mappings[state])
        rows[state]=dict(examples=examples,actions=actions,ratings=[[0,0] for _ in actions])
    p=dict(version=3,mode=mode,slot=slot,regions=regions,states=rows)
    # Existing cross-state held-out validation and strict profile schema.
    return combat.validate(copy.deepcopy(p))


def guarded_target(snapshot,active,foreground,read,clock,sleep):
    # Imported locally to avoid a circular module import.
    from desktopGaming import validate_snapshot
    validate_snapshot(snapshot)
    target=tuple(snapshot['target'])
    deadline=clock()+12
    while clock()<deadline:
        check(active)
        current=foreground()
        if current==target:
            break
        if current and current[0]==target[0]:
            raise Player2Error('Approved game process/window changed; inspect again')
        sleep(.05)
    else:
        raise Player2Error('Switch back to the approved game within 12 seconds')
    def guard():
        check(active)
        if foreground()!=target or set(read())!=set(snapshot['slots']):
            raise Player2Error('Game focus or controller inventory changed; no calibration saved')
    guard()
    return target,guard


def sample_session(snapshot,regions,count,active,foreground,read,confirm,
                   clock=time.monotonic,sleep=time.sleep,capture=None):
    checked_regions(regions)
    if type(count) is not int or count not in SAMPLE_COUNTS:
        raise ValueError('Choose two or three samples')
    target,guard=guarded_target(snapshot,active,foreground,read,clock,sleep)
    cap=capture or (lambda t:capture_client(t,lambda im:combat.features(im,regions)))
    rows=[]
    for _ in range(count):
        # A held key from the previous capture never constitutes another capture.
        deadline=clock()+25; released=False
        while clock()<deadline:
            guard()
            pressed=confirm()
            if not pressed:
                released=True
            elif released:
                break
            sleep(.025)
        else:
            raise Player2Error('Capture confirmation expired; no calibration saved')
        started=clock()
        frame=cap(target)
        guard()
        if frame is None or clock()-started>.65:
            raise Player2Error('Blank, unavailable or slow game frame; repeat calibration')
        rows.append(combat.checked_feature(frame))
    guard()
    return validate_samples(dict(status='sampled',samples=rows),count)


def diagnostic(frame,p,elapsed):
    """Explain the same conservative classifier, not an AI confidence score."""
    ms=min(120000,max(0,round(elapsed*1000)))
    row=dict(label=None,reason='capture_unavailable',latency_ms=ms,
             live_hud=None,halt_hud=None,cue_best=None,cue_margin=None)
    if elapsed>.65:
        row['reason']='slow_capture';return row
    if frame is None:
        return row
    combat.checked_feature(frame)
    states=combat.profile_states(p);groups=p['states']
    if not same_aspect(frame['size'],groups[states[0]]['examples'][0]['size']):
        row['reason']='aspect_mismatch';return row
    def best(field,labels):
        return min(combat.score(frame[field],f[field])
                   for state in labels for f in groups[state]['examples'])
    live,halt=best('hud',states[:-1]),best('hud',('halt',))
    ranked=sorted((best('cue',(state,)),state) for state in states)
    distance,label=ranked[0]; margin=ranked[1][0]-distance
    # Distances are normalized RGB errors in units of 1/10000, not probabilities.
    row.update(live_hud=round(live*10000),halt_hud=round(halt*10000),
               cue_best=round(distance*10000),cue_margin=round(margin*10000))
    if halt<=.10 and live-halt>=.025:
        row.update(label='halt',reason='halt')
    elif live>.10:
        row['reason']='hud_unrecognized'
    elif halt-live<.025:
        row['reason']='hud_ambiguous'
    elif distance>.10:
        row['reason']='cue_unrecognized'
    elif margin<.025:
        row['reason']='cue_ambiguous'
    else:
        row.update(label=label,reason='halt' if label=='halt' else 'recognized')
    return row


def validate_audit(result,p):
    if (not isinstance(result,dict) or set(result)!={'status','rows'} or
        result['status']!='audited' or not isinstance(result['rows'],list) or
        len(result['rows'])!=AUDIT_COUNT):
        raise ValueError('Invalid recognition audit')
    fields={'label','reason','latency_ms','live_hud','halt_hud','cue_best','cue_margin'}
    labels=combat.profile_states(p)
    for row in result['rows']:
        if (not isinstance(row,dict) or set(row)!=fields or row['reason'] not in REASONS or
            (row['label'] is not None and row['label'] not in labels) or
            type(row['latency_ms']) is not int or not 0<=row['latency_ms']<=120000):
            raise ValueError('Invalid diagnostic row')
        unavailable=row['reason'] in REASONS[:3]
        for key in ('live_hud','halt_hud','cue_best','cue_margin'):
            v=row[key]
            if (unavailable and v is not None) or (not unavailable and
                    (type(v) is not int or not 0<=v<=10000)):
                raise ValueError('Invalid diagnostic distance')
        if ((row['reason']=='halt')!=(row['label']=='halt') or
            (row['reason']=='recognized')!=(row['label'] in labels[:-1])):
            raise ValueError('Invalid diagnostic label')
    return result


def audit_session(snapshot,p,active,foreground,read,clock=time.monotonic,sleep=time.sleep,capture=None):
    combat.validate(p)
    target,guard=guarded_target(snapshot,active,foreground,read,clock,sleep)
    cap=capture or (lambda t:capture_client(t,lambda im:combat.features(im,p['regions'])))
    rows=[]
    for _ in range(AUDIT_COUNT):
        guard();started=clock();frame=cap(target);guard()
        rows.append(diagnostic(frame,p,clock()-started))
        sleep(.20)
    guard()
    return validate_audit(dict(status='audited',rows=rows),p)


def audit_summary(result,p):
    validate_audit(result,p)
    lines=['Read-only recognition audit (12 samples; no controller input).',
           'HUD live/halt error; cue closest error / gap to runner-up; lower error is better.']
    for i,r in enumerate(result['rows'],1):
        def fmt(key):
            return 'n/a' if r[key] is None else f"{r[key]/100:.2f}%"
        lines.append(f"{i}: {r['label'] or 'unknown'} | {r['reason']} | "
                     f"{r['latency_ms']} ms | HUD {fmt('live_hud')}/{fmt('halt_hud')} | "
                     f"cue {fmt('cue_best')}/{fmt('cue_margin')}")
    reasons={r['reason'] for r in result['rows']}
    if reasons&{'hud_unrecognized','hud_ambiguous'}:
        lines.append('Review the match-only HUD crop and live/halt examples.')
    if reasons&{'cue_unrecognized','cue_ambiguous'}:
        lines.append('Review the assigned-player cue crop and visually distinct state examples.')
    if reasons&{'capture_unavailable','slow_capture','aspect_mismatch'}:
        lines.append('Check visible primary-display game client, aspect ratio and capture latency.')
    lines.append('Distances are not confidence probabilities. Verify each label against the game; no gameplay outcome inferred.')
    return '\n'.join(lines)
