"""Bounded source-repair candidates, with exact approved diffs and no execution."""
import difflib,hashlib,io,json,os,re,shutil,subprocess,tempfile,tokenize,warnings
from pathlib import Path,PurePosixPath
from desktopWorkflows import selected
from desktopRepair import parse_json,check

SUFFIXES={'.py','.pyw','.json','.js','.mjs','.cjs'}
MAX_FILE=65536
MAX_TOTAL=131072
MAX_FILES=6
MAX_EDITS=12
SENSITIVE=re.compile(r'(^|[-_.])(secret|secrets|credential|credentials|password|passwords|token|tokens|private|key|keys)([-_.]|$)',re.I)
SKIP={'.git','node_modules','venv','.venv','__pycache__','build','dist'}
COMMANDS={'repair application source':'repair','prepare source repair':'repair',
          'repair project source':'repair','create source repair candidate':'repair'}

def command(key): return COMMANDS.get(key)
def digest(raw): return hashlib.sha256(raw).hexdigest()

def relname(value):
    if not isinstance(value,str) or not 1<=len(value)<=240 or not value.isprintable() or '\\' in value or ':' in value:
        raise ValueError('Invalid relative source path')
    path=PurePosixPath(value)
    if path.is_absolute() or path.as_posix()!=value or any(part in ('','.','..') or part.startswith('.') or
        part.lower() in SKIP or part.endswith((' ','.')) or SENSITIVE.search(part) for part in path.parts) or path.suffix.lower() not in SUFFIXES:
        raise ValueError('Only selected regular non-secret-named source files')
    # No Windows device names or characters invalid in Windows paths.
    if any(re.search(r'[<>:"|?*]',x) or re.fullmatch(r'(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])',x.split('.')[0],re.I) for x in path.parts):
        raise ValueError('Unsupported source path')
    return value

def read(root,rel,active):
    check(active);root=selected(root,True).resolve(strict=True);relname(rel)
    p=selected(root/rel,False).resolve(strict=True)
    if p.parent!=root and root not in p.parents: raise ValueError('Source outside chosen project')
    before=p.stat()
    if not 0<before.st_size<=MAX_FILE: raise ValueError('Source size limit')
    with p.open('rb') as f: raw=f.read(MAX_FILE+1)
    after=p.stat()
    if len(raw)>MAX_FILE or (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
        raise ValueError('Source changed during inspection')
    text=raw.decode('utf-8-sig')
    if '\x00' in text or '\r' in text.replace('\r\n','') or ('\r\n' in text and '\n' in text.replace('\r\n','')):
        raise ValueError('Use UTF-8 source with consistent LF or CRLF line endings')
    check(active)
    return dict(sha256=digest(raw),text=text.replace('\r\n','\n'),bom=raw.startswith(b'\xef\xbb\xbf'),crlf='\r\n' in text)

def syntax(rel,text,active):
    check(active);suffix=PurePosixPath(rel).suffix.lower()
    if suffix in ('.py','.pyw'):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('ignore',SyntaxWarning)
                raw=text.encode('utf-8')
                encoding,_=tokenize.detect_encoding(io.BytesIO(raw).readline)
                if encoding not in ('utf-8','utf-8-sig'): raise ValueError('Non UTF-8 encoding declaration')
                compile(raw,'selected.py','exec',dont_inherit=True)
            result='Python syntax passed (not executed)'
        except SyntaxError as e: result='Python syntax error at line '+str(e.lineno or 0)
        except (ValueError,UnicodeError,RecursionError): result='Python syntax rejected'
    elif suffix=='.json':
        try: parse_json(text.encode('utf-8'));result='JSON syntax passed (strict parse)'
        except json.JSONDecodeError as e: result='JSON syntax error at line '+str(e.lineno)
        except (ValueError,UnicodeError,RecursionError): result='JSON syntax rejected'
    else:
        node=shutil.which('node')
        if not node: raise RuntimeError('Existing Node.js required for JavaScript syntax checks; no install attempted')
        language='commonjs' if suffix=='.cjs' else 'module'
        env=dict(os.environ);env.pop('NODE_OPTIONS',None);env.pop('NODE_PATH',None)
        # stdin + --check parse only; no project code, package scripts, imports
        # or dependency installation are executed.
        p=subprocess.run([node,'--check','--input-type='+language],input=text.encode('utf-8'),
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env=env,timeout=8,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        result='JavaScript syntax passed ('+language+' parser, not executed)' if p.returncode==0 else 'JavaScript syntax error ('+language+' parser)'
    check(active);return result

def inventory(root,paths,active):
    root=selected(root,True).resolve(strict=True)
    if not isinstance(paths,(tuple,list)) or not 1<=len(paths)<=MAX_FILES: raise ValueError('Select one to six source files')
    rows={};names=set();total=0
    for path in paths:
        p=selected(path,False).resolve(strict=True)
        if p.parent!=root and root not in p.parents: raise ValueError('All selected files must belong to the selected project')
        rel=relname(p.relative_to(root).as_posix())
        if rel.casefold() in names: raise ValueError('Duplicate file selection')
        names.add(rel.casefold());row=read(root,rel,active)
        total+=len(row['text'].encode('utf-8'))
        if total>MAX_TOTAL: raise ValueError('Combined source size limit')
        row['diagnostic']=syntax(rel,row['text'],active);rows[rel]=row
    return dict(root=str(root),files=rows)

def encode(row,text):
    raw=text.replace('\n','\r\n').encode('utf-8') if row['crlf'] else text.encode('utf-8')
    if row['bom']: raw=b'\xef\xbb\xbf'+raw
    if not 0<len(raw)<=MAX_FILE: raise ValueError('Candidate size limit')
    return raw

def replacements(raw,inv):
    if not isinstance(raw,list) or not 1<=len(raw)<=MAX_EDITS: raise ValueError('Use one to twelve exact replacements')
    final={k:v['text'] for k,v in inv['files'].items()}
    out=[]
    for e in raw:
        if not isinstance(e,dict) or set(e)!={'file','old','new'} or e['file'] not in final:
            raise ValueError('Edit an exact selected relative source file')
        rel=e['file'];old=e['old'];new=e['new']
        if (not isinstance(old,str) or not 1<=len(old)<=12000 or not isinstance(new,str) or len(new)>16000 or old==new or
            any('\x00' in v or '\r' in v for v in (old,new))):
            raise ValueError('Use nonempty unique old text and a different replacement, with LF line endings')
        text=final[rel];at=text.find(old)
        if at<0 or text.find(old,at+1)>=0: raise ValueError('Old text does not match exactly once in '+rel)
        final[rel]=text[:at]+new+text[at+len(old):]
        encode(inv['files'][rel],final[rel]);out.append(dict(file=rel,old=old,new=new))
    if all(v==inv['files'][k]['text'] for k,v in final.items()): raise ValueError('Plan makes no net changes')
    if sum(len(encode(inv['files'][k],v)) for k,v in final.items())>MAX_TOTAL: raise ValueError('Combined candidate size limit')
    return out,final

def parse(text,inv):
    if not isinstance(text,str) or not 1<=len(text)<=100000: raise ValueError('Invalid repair plan')
    return replacements(json.loads(text),inv)[0]

def prepare(inv,steps,active):
    steps,final=replacements(steps,inv)
    rows={};diff=[]
    for rel,after in final.items():
        check(active);row=inv['files'][rel];before=row['text']
        if before==after: continue
        diagnostic=syntax(rel,after,active)
        rows[rel]=dict(before=row['sha256'],after=digest(encode(row,after)),diagnostic=diagnostic)
        for line in difflib.unified_diff(before.splitlines(keepends=True),after.splitlines(keepends=True),
                     fromfile='a/'+rel,tofile='b/'+rel):
            diff.append(line if line.endswith('\n') else line+'\n\\ No newline at end of file\n')
    text=''.join(diff)
    if len(text)>100000: raise ValueError('Diff too large to review')
    # Canonical plan digest includes exact source hashes, replacement text, and candidate hashes.
    stamp=digest(json.dumps(dict(steps=steps,rows=rows),sort_keys=True,separators=(',',':')).encode())
    return dict(steps=steps,rows=rows,diff=text,stamp=stamp,valid=all('syntax passed' in r['diagnostic'] for r in rows.values()))

def report(p):
    return '\n'.join(rel+' | '+r['diagnostic']+'\n  Before '+r['before']+'\n  After  '+r['after'] for rel,r in p['rows'].items())

def publish(inv,approved,parent,active,authorize):
    check(active);authorize()
    fresh=inventory(inv['root'],[str(Path(inv['root'])/rel) for rel in inv['files']],active)
    if fresh!=inv: raise ValueError('Selected source changed; inspect again')
    p=prepare(fresh,approved['steps'],active)
    if p!=approved or not p['valid']: raise ValueError('Approved candidate changed or syntax validation failed')
    parent=selected(parent,True).resolve(strict=True);root=Path(inv['root'])
    if parent==root or root in parent.parents: raise ValueError('Choose a new output workspace outside the selected project')
    _,final=replacements(p['steps'],fresh)
    authorize();check(active)
    workspace=Path(tempfile.mkdtemp(prefix='Athena-source-repair-',dir=parent))
    # Write exclusively inside the newly created workspace. Never overwrite a
    # source or run a test suite from an untrusted application.
    created=[]
    def write(path,raw):
        check(active)
        path.parent.mkdir(parents=True,exist_ok=True)
        selected(path.parent,True)
        with path.open('xb') as f:
            created.append(path);f.write(raw);f.flush();os.fsync(f.fileno())
    try:
        for rel,row in p['rows'].items():
            raw=encode(fresh['files'][rel],final[rel]);dest=workspace/'candidate'/rel
            write(dest,raw)
            if digest(dest.read_bytes())!=row['after'] or 'syntax passed' not in syntax(rel,final[rel],active):
                raise ValueError('Candidate verification failed')
        for rel,row in fresh['files'].items():
            if read(root,rel,active)['sha256']!=row['sha256']: raise ValueError('Original source changed during copy')
        authorize();check(active)
        receipt=dict(version=1,status='syntax_verified',project=str(root),files=p['rows'],
                     selected={k:v['sha256'] for k,v in fresh['files'].items()},plan_hash=p['stamp'],
                     limits='Selected changed files only; originals untouched by Athena; no application execution or functional tests.')
        write(workspace/'Review.diff',p['diff'].encode('utf-8'))
        write(workspace/'RepairReceipt.json',json.dumps(receipt,indent=2).encode('utf-8'))
        check(active)
        return dict(workspace=str(workspace),receipt=receipt)
    except BaseException:
        # Preserve any unknown/new external files. Remove only files created by
        # this attempt, never recurse through a symlink/reparse point.
        for path in reversed(created):
            try:
                selected(path,False);path.unlink()
            except (OSError,ValueError): pass
        for directory in sorted({p.parent for p in created},key=lambda p:len(p.parts),reverse=True):
            while directory!=workspace and workspace in directory.parents:
                try: selected(directory,True);directory.rmdir()
                except (OSError,ValueError): break
                directory=directory.parent
        try: selected(workspace,True);workspace.rmdir()
        except (OSError,ValueError): pass
        raise
