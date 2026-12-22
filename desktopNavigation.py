"""Verified foreground navigation. Only select a tab or expand/collapse a combo."""
import base64,re
from desktopWindowControl import bridge,exe_name,check,IDENTITY

ID=re.compile(r'[A-Za-z0-9_.:][A-Za-z0-9_.:-]{0,99}')
STATES={'ControlType.TabItem':{'selected','unselected'},'ControlType.ComboBox':{'expanded','collapsed'}}
NEXT={'unselected':'selected','expanded':'collapsed','collapsed':'expanded'}
def call_bridge(args,active):
    return bridge(args,active,'navigationBridge.ps1')
def snapshot(result,exe):
    if result.get('status')=='unavailable_or_target_changed': return None
    if (result.get('status')!='inspected' or not isinstance(result.get('exe'),str)
        or result['exe'].lower()!=exe.lower() or any(not isinstance(result.get(k),str) or not IDENTITY.fullmatch(result[k]) for k in ('window','process','start'))
        or type(result.get('limited')) is not bool or not isinstance(result.get('controls'),list) or len(result['controls'])>40):
        raise ValueError('Invalid navigation snapshot')
    for r in result['controls']:
        if (not isinstance(r,dict) or set(r)!={'name','id','type','state','bounds'} or r['type'] not in STATES
            or r['state'] not in STATES[r['type']] or not isinstance(r['name'],str) or not 1<=len(r['name'])<=100 or not r['name'].isprintable()
            or not isinstance(r['id'],str) or not ID.fullmatch(r['id']) or not isinstance(r['bounds'],list) or len(r['bounds'])!=4
            or any(type(v) is not int or not 0<=v<=32768 for v in r['bounds']) or min(r['bounds'][2:])<1):
            raise ValueError('Invalid navigation control')
    return result
def inspect(exe,active,call=call_bridge):
    exe=exe_name(exe);check(active)
    result=call(['-Action','inspect','-Exe',exe],active);check(active)
    return snapshot(result,exe)
def options(s):
    if not s or s['limited']: return []
    rows=s['controls']
    return [r for r in rows if r['state'] in NEXT and sum(x['id']==r['id'] for x in rows)==1]
def navigate(s,row,active,call=call_bridge):
    check(active);exe=exe_name(s['exe']);snapshot(s,exe)
    if row not in options(s): raise PermissionError('Control not eligible')
    args=['-Action','navigate','-Exe',exe,'-ExpectedWindow',s['window'],'-ExpectedProcess',s['process'],
        '-ExpectedStart',s['start'],'-ControlId',row['id'],'-Label64',base64.b64encode(row['name'].encode()).decode(),
        '-ControlTypeName',row['type'],'-ExpectedState',row['state']]
    result=call(args,active);check(active)
    if result.get('status')=='unavailable_or_target_changed':
        return 'Target changed or control unavailable; no navigation confirmed.'
    if result.get('id')!=row['id']: raise ValueError('Invalid navigation receipt')
    if result.get('status')=='verified' and result.get('state')==NEXT[row['state']]:
        return 'Verified '+row['name']+' | '+result['state']
    if result.get('status')=='uncertain':
        return 'Navigation attempted, but final state not verified. Inspect again before any repeat.'
    raise ValueError('Invalid navigation receipt')
