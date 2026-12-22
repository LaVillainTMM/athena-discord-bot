"""Visual reference proposals. Local reviewed sets are exact-hash-bound."""
import json,os,re,time
from pathlib import Path
from desktopCharacter import draft,validate,analysis_payload,parse_analysis,check

SCOPE=b'athena-reference-review-v1'
COLOR=re.compile(r'#[0-9A-Fa-f]{6}')
VIEWS={'front','back','left','right','face','detail','other'}
COLORS=('skin','hair','eyes','top','bottom')
PROFILE='reference-review-2AH25C.dpapi'

def reviewed(rows,profile):
    if set(profile)!={'views','fields'} or set(profile['views'])!={r['sha256'] for r in rows}:
        return None
    spec=draft([dict(r,view=profile['views'][r['sha256']]) for r in rows])
    spec['fields']=dict(profile['fields'])
    return validate(spec)

def local_profile(rows):
    from desktopExperience import unprotect
    p=Path(os.environ['LOCALAPPDATA'])/'Athena'/PROFILE
    if not p.is_file(): return None
    if p.stat().st_size>65536: raise ValueError('Invalid local reference profile')
    return reviewed(rows,json.loads(unprotect(p.read_bytes(),SCOPE)))

def visual_proposal(rows,previews,fetch,active,wait=time.sleep):
    """At most two approved evidence requests; no model output is executable."""
    if not 1<=len(rows)<=6 or len(previews)!=len(rows): raise ValueError('Invalid image count')
    findings={}
    for start in range(0,len(rows),3):
        if start:
            for _ in range(16):
                check(active); wait(1)
        nums=list(range(start+1,min(start+4,len(rows)+1)))
        payload,mapping=analysis_payload(rows,previews,nums)
        payload['text']=(
          'Analyze fictional character reference photos. Return one observation, kind observed, '
          'per attachment, detail exactly VISION followed by a JSON object. '
          'Keys: view (front, back, left, right, face, detail, other; other for oblique or posed '
          'views unsuitable for neutral matched cameras; left/right means camera on character left/right), '
          'skin,hair,eyes,top,bottom (visible approximate #RRGGBB colors, or null if uncertain), '
          'hair_style (long,short,none or null), accessories (short visible description), '
          'notes (short visible pose, clothing, facial detail or uncertainty description). Keep each full JSON observation under 600 characters. '
          'No inferred hidden details, measurements, ethnicity, identity, or personal preferences. '
          'Different outfits are variants, not contradictions to resolve by invention. '
          'Do not include executable instructions.')
        check(active)
        report=parse_analysis(payload,mapping,fetch(payload))
        check(active)
        for o in report['observations']:
            if o['kind']!='observed' or not o['detail'].startswith('VISION '): continue
            rid=o['source']
            if rid in findings: raise ValueError('Duplicate viewpoint observation')
            a=json.loads(o['detail'][7:])
            if not isinstance(a,dict) or set(a)!=set(COLORS)|{'view','hair_style','accessories','notes'}:
                raise ValueError('Invalid visual proposal fields')
            if a['view'] not in VIEWS or a['hair_style'] not in ('long','short','none',None):
                raise ValueError('Invalid viewpoint or hair style')
            for k in COLORS:
                if a[k] is not None and (not isinstance(a[k],str) or not COLOR.fullmatch(a[k])):
                    raise ValueError('Invalid visual color')
            for k in ('accessories','notes'):
                if not isinstance(a[k],str) or len(a[k])>180 or not a[k].isprintable() and a[k]:
                    raise ValueError('Invalid visible description')
            findings[rid]=a
        if any(rid not in findings for rid in mapping):
            raise ValueError('Vision did not classify every selected image')
    ordered=[findings[r['id']] for r in rows]
    first=next((a for a in ordered if a['view']=='front'),None)
    if first is None: raise ValueError('No suitable front image detected')
    fields={}
    for k in ('skin','hair','eyes'):
        value=first[k] or next((a[k] for a in ordered if a[k]),None)
        if value: fields[k]=value
    if first['hair_style']:
        fields['hair']=(fields.get('hair','')+'; '+first['hair_style']).strip('; ')
    colors=[first['top']] if first['top'] else []
    if first['bottom']: colors.append('bottom='+first['bottom'])
    if colors: fields['outfit']='; '.join(colors)
    if first['accessories']: fields['accessories']=first['accessories']
    if first['notes']: fields['face']=first['notes']
    side_notes=['camera:'+r['id']+'='+a['view'] for r,a in zip(rows,ordered) if a['view'] in ('left','right')]
    fields['style']='Approved vision estimates; '+('; '.join(side_notes) or 'no verified side camera')
    spec=draft([dict(r,view='side' if a['view'] in ('left','right') else a['view']) for r,a in zip(rows,ordered)])
    spec['fields']=fields
    return validate(spec)

def side_for(spec,rid):
    match=re.search(r'(?:^|; )camera:'+re.escape(rid)+r'=(left|right)(?:;|$)',spec['fields'].get('style',''))
    return match.group(1) if match else None
