from pathlib import Path
import os
import itertools

FORMATS = {
    '.blend','.blend1','.png','.jpg','.jpeg',
    '.webp','.fbx','.obj','.glb','.gltf'
}


def safe_file(path,suffixes):
    p = Path(path)

    if (
        not p.is_file()
        or p.is_symlink()
        or p.suffix.lower() not in suffixes
        or getattr(p.lstat(),'st_file_attributes',0) & 0x400
    ):
        raise ValueError('Select a regular local file')

    return p.resolve(strict=True)


def project_inventory(project,reference):
    p = safe_file(project,{'.blend'})
    r = safe_file(reference,{'.png','.jpg','.jpeg','.webp'})

    if (
        p.stat().st_size > 512*1024*1024
        or r.stat().st_size > 30*1024*1024
    ):
        raise ValueError('File exceeds inspection limit')

    names = []

    with os.scandir(p.parent) as entries:
        for e in itertools.islice(entries,300):
            if (
                not e.is_symlink()
                and e.is_file(follow_symlinks=False)
                and not getattr(e.stat(follow_symlinks=False),'st_file_attributes',0) & 0x400
                and Path(e.name).suffix.lower() in FORMATS
            ):
                names.append(e.name)

                if len(names)>=100:
                    break

    return {
        'project':p.name,
        'reference':r.name,
        'files':sorted(names),
        'scope':'selected directory only; at most 300 entries scanned'
    }


def animation_request(text):
    import re

    s = re.sub(
        r'^(?:hey\s+)?athena[ ,]+',
        '',
        text.lower().strip()
    )

    return s in ('inspect animation', 'plan animation') or (
        'blender' in s
        and 'animation' in s
        and bool(re.match(
            r'^(?:(?:can|could|would) you |please )?(?:finish|complete|inspect|continue)\b',
            s
        ))
    )


def asset_query(text):
    import re

    m = re.fullmatch(
        r'(?:(?:hey\s+)?athena[ ,]+)?research asset(?:s)?(?:\s*:\s*|\s+)(.{1,200})',
        text.strip(),
        re.I
    )

    return m.group(1).strip() if m else None
