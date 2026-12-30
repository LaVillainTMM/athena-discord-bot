"""Resolve saved original reference hashes in one explicitly selected local folder."""
import hashlib
from pathlib import Path
from desktopCharacter import MAX_FILE,REFERENCE_FORMATS,validate
from desktopEditing import current
from desktopWorkflows import selected

def resolve_folder(folder,spec,active):
    validate(spec)
    folder=selected(folder,True)
    wanted={r['sha256'] for r in spec['references']}
    found={};scanned=0;total=0
    for entry in folder.iterdir():
        current(active);scanned+=1
        if scanned>256:raise ValueError('Folder scan limit; select a smaller reference folder')
        if entry.suffix.lower() not in REFERENCE_FORMATS:continue
        try:
            file=selected(entry,False)
            if file.stat().st_size>MAX_FILE:continue
            with file.open('rb') as f:raw=f.read(MAX_FILE+1)
        except (ValueError,OSError):continue
        total+=len(raw)
        if total>128*1024*1024:raise ValueError('Folder byte limit; select a smaller reference folder')
        if not 0<len(raw)<=MAX_FILE:continue
        key=hashlib.sha256(raw).hexdigest()
        if key in wanted:
            if key in found:raise ValueError('Duplicate matching reference bytes; select originals manually')
            found[key]=str(file)
    if set(found)!=wanted:raise ValueError('Not all saved original reference hashes found in selected folder')
    return tuple(found[r['sha256']] for r in spec['references'])
