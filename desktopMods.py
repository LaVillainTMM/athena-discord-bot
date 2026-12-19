import hashlib
import json
import os
import re
import stat
import zipfile

from pathlib import Path, PureWindowsPath

from desktopWorkflows import (
    selected,
    reparse,
    member_key,
    zip_index
)

from desktopRepair import parse_json

MAX_ARCHIVE = 512 * 1024**2
MAX_TOTAL = 512 * 1024**2
MAX_FILE = 128 * 1024**2
MAX_ROWS = 256
MAX_TREE = 1024
MAX_MANIFEST = 262144

MANIFEST = 'athena-mod-manifest.json'

DATA = {
    '.fbmod', '.fbarchive', '.pak', '.ucas', '.utoc',
    '.dds', '.png', '.jpg', '.jpeg', '.txt', '.md',
    '.json', '.ini', '.cfg', '.xml', '.csv',
    '.wav', '.ogg', '.uasset', '.uexp', '.ubulk',
    '.bundle'
}


def mod_command(key):

    return {
        'stage mod pack': 'stage',
        'install staged mod': 'install',
        'rollback staged mod': 'rollback'
    }.get(key)


def check(active):

    if not active():
        raise PermissionError('Canceled')


def hexhash(value):

    return (
        isinstance(value, str)
        and bool(re.fullmatch(r'[a-f0-9]{64}', value))
    )


def hash_file(path, limit, active):

    p = selected(path, False)

    if p.stat().st_size > limit:
        raise ValueError('File exceeds limit')

    h = hashlib.sha256()
    size = 0

    with p.open('rb') as f:

        while True:

            check(active)

            chunk = f.read(1024 * 1024)

            if not chunk:
                break

            size += len(chunk)

            if size > limit:
                raise ValueError('File exceeds limit')

            h.update(chunk)

    check(active)

    return h.hexdigest(), size


# ============================================================
# SAFE ARCHIVE PATH VALIDATION
# ============================================================

def path_parts(name):

    if (
        not isinstance(name, str)
        or not 1 <= len(name) <= 180
        or '\\' in name
        or any(
            not re.fullmatch(r'[a-zA-Z0-9_. -]{1,90}', p)
            or p.startswith(('.', ' '))
            or ' .' in p
            for p in name.split('/')
        )
    ):
        raise ValueError('Unsupported portable member name')

    member_key(name)

    parts = name.split('/')

    if (
        len(parts) > 8
        or parts[0].casefold() == MANIFEST
    ):
        raise ValueError('Unsupported or reserved member name')

    return parts


def register(tree, name, is_file):

    parts = path_parts(name)

    if (
        is_file
        and PureWindowsPath(name).suffix.lower() not in DATA
    ):
        raise ValueError('Unsupported non-data member')

    for i in range(1, len(parts) + 1):

        rel = '/'.join(parts[:i])
        key = rel.casefold()

        node = (
            rel,
            is_file and i == len(parts)
        )

        old = tree.get(key)

        if old is not None and (
            old != node or node[1]
        ):
            raise ValueError('Duplicate or conflicting member path')

        tree[key] = node

    if len(tree) > MAX_TREE:
        raise ValueError('Tree limit')


# ============================================================
# ZIP ARCHIVE INSPECTION
# ============================================================

def archive_rows(path, active):

    count = zip_index(path)

    if count > MAX_ROWS:
        raise ValueError('Too many archive entries')

    rows = []
    tree = {}
    total = 0

    with zipfile.ZipFile(path) as z:

        items = z.infolist()

        if len(items) != count:
            raise ValueError('Index mismatch')

        for row in items:

            check(active)

            name = row.orig_filename
            directory = row.is_dir()

            rel = name[:-1] if directory else name

            mode = stat.S_IFMT(
                row.external_attr >> 16
            )

            if (
                mode not in (
                    0,
                    stat.S_IFDIR if directory else stat.S_IFREG
                )
                or row.external_attr & 0x400
                or row.flag_bits & 1
                or row.compress_type not in (
                    zipfile.ZIP_STORED,
                    zipfile.ZIP_DEFLATED
                )
            ):
                raise ValueError(
                    'Unsupported link, encryption or ZIP format'
                )

            register(tree, rel, not directory)

            if directory:

                if row.file_size != 0:
                    raise ValueError('Invalid directory')

                continue

            total += row.file_size

            if (
                row.file_size > MAX_FILE
                or total > MAX_TOTAL
                or row.file_size > 200 * max(1, row.compress_size)
            ):
                raise ValueError(
                    'Archive expanded-size or compression limit'
                )

            rows.append(
                dict(
                    path=rel,
                    size=row.file_size,
                    crc=row.CRC
                )
            )

    if not rows:
        raise ValueError('No eligible files')

    return rows


def new_folder(root, name):

    dest = root / name

    if dest.exists() or dest.is_symlink():
        raise FileExistsError('Destination already exists')

    return dest


# ============================================================
# STAGING PLAN GENERATION
# ============================================================

def stage_plan(archive, folder, game, active):

    if (
        not isinstance(game, str)
        or not 1 <= len(game) <= 100
        or not game.isprintable()
    ):
        raise ValueError('Invalid game label')

    p = selected(archive, False)

    if p.suffix.lower() != '.zip':
        raise ValueError('ZIP required')

    root = selected(folder, True)

    sha, size = hash_file(
        p,
        MAX_ARCHIVE,
        active
    )

    rows = archive_rows(p, active)

    if hash_file(
        p,
        MAX_ARCHIVE,
        active
    ) != (sha, size):

        raise ValueError('Archive changed during planning')

    dest = new_folder(
        root,
        'Athena-stage-' + sha[:16]
    )

    return dict(
        archive=str(p),
        folder=str(root),
        destination=str(dest),
        game=game,
        sha=sha,
        rows=rows
    )


def output_path(root, rel):

    parts = path_parts(rel)
    parent = root

    for part in parts[:-1]:

        parent = parent / part

        parent.mkdir(exist_ok=True)

        selected(parent, True)

    return parent / parts[-1]


def copy_stream(reader, dest, size, active):

    digest = hashlib.sha256()
    total = 0

    check(active)

    with dest.open('xb') as f:

        while True:

            check(active)

            chunk = reader.read(1024 * 1024)

            if not chunk:
                break

            total += len(chunk)

            if total > size:

                raise ValueError(
                    'File exceeded approved size'
                )

            f.write(chunk)
            digest.update(chunk)

        if total != size:
            raise ValueError('File size mismatch')

        f.flush()
        os.fsync(f.fileno())

    return digest.hexdigest()


# ============================================================
# MOD MANIFEST VALIDATION
# ============================================================

def validate_manifest(m):

    if (
        not isinstance(m, dict)
        or set(m) != {
            'version', 'game', 'archive_sha', 'files'
        }
        or m['version'] != 1
        or not isinstance(m['game'], str)
        or not 1 <= len(m['game']) <= 100
        or not m['game'].isprintable()
        or not hexhash(m['archive_sha'])
        or not isinstance(m['files'], list)
        or not 1 <= len(m['files']) <= MAX_ROWS
    ):

        raise ValueError('Invalid stage manifest')

    tree = {}
    total = 0

    for row in m['files']:

        if (
            not isinstance(row, dict)
            or set(row) != {'path', 'size', 'sha'}
            or type(row['size']) is not int
            or not 0 <= row['size'] <= MAX_FILE
            or not hexhash(row['sha'])
        ):

            raise ValueError('Invalid staged file record')

        register(tree, row['path'], True)

        total += row['size']

    if total > MAX_TOTAL:
        raise ValueError('Manifest exceeds total limit')

    return tree


def verify_tree(root, m, has_manifest, active):

    root = selected(root, True)

    tree = validate_manifest(m)

    expected = {
        r['path']: r
        for r in m['files']
    }

    seen = set()
    stack = [root]
    count = 0

    while stack:

        check(active)

        parent = selected(
            stack.pop(),
            True
        )

        with os.scandir(parent) as entries:

            for e in entries:

                check(active)

                count += 1

                if count > MAX_TREE + 1:

                    raise ValueError(
                        'Unexpected tree size'
                    )

                p = Path(e.path)

                rel = p.relative_to(root).as_posix()

                if reparse(p):
                    raise ValueError('Unexpected reparse point')

                if (
                    has_manifest
                    and rel == MANIFEST
                    and e.is_file(follow_symlinks=False)
                ):
                    continue

                node = tree.get(rel.casefold())

                if node is None or node[0] != rel:
                    raise ValueError('Unexpected path')

                if node[1]:

                    if not e.is_file(follow_symlinks=False):
                        raise ValueError('Wrong file type')

                    row = expected[rel]

                    if hash_file(
                        p,
                        MAX_FILE,
                        active
                    ) != (
                        row['sha'],
                        row['size']
                    ):

                        raise ValueError(
                            'Staged or installed file changed'
                        )

                    seen.add(rel)

                elif e.is_dir(follow_symlinks=False):

                    stack.append(p)

                else:

                    raise ValueError('Wrong directory type')

    if seen != set(expected):

        raise ValueError(
            'Missing staged or installed file'
        )

    if has_manifest:

        selected(
            root / MANIFEST,
            False
        )


# ============================================================
# APPROVED MOD EXTRACTION
# ============================================================

def stage_pack(approved, active):

    plan = stage_plan(
        approved['archive'],
        approved['folder'],
        approved['game'],
        active
    )

    if plan != approved:
        raise ValueError('Archive or plan changed')

    root = selected(plan['folder'], True)

    dest = Path(plan['destination'])

    check(active)

    dest.mkdir()

    files = []

    with zipfile.ZipFile(
        selected(plan['archive'], False)
    ) as z:

        for row in plan['rows']:

            check(active)

            out = output_path(
                selected(dest, True),
                row['path']
            )

            with z.open(row['path'], 'r') as f:

                sha = copy_stream(
                    f,
                    out,
                    row['size'],
                    active
                )

            files.append(
                dict(
                    path=row['path'],
                    size=row['size'],
                    sha=sha
                )
            )

    if hash_file(
        plan['archive'],
        MAX_ARCHIVE,
        active
    )[0] != plan['sha']:

        raise ValueError(
            'Archive changed during extraction'
        )

    m = dict(
        version=1,
        game=plan['game'],
        archive_sha=plan['sha'],
        files=files
    )

    verify_tree(
        dest,
        m,
        False,
        active
    )

    raw = json.dumps(
        m,
        separators=(',', ':'),
        ensure_ascii=False
    ).encode('utf-8')

    if len(raw) > MAX_MANIFEST:

        raise ValueError(
            'Manifest exceeds limit'
        )

    check(active)

    with (dest / MANIFEST).open('xb') as f:

        f.write(raw)
        f.flush()
        os.fsync(f.fileno())

    check(active)

    return (
        'Verified staged package: '
        + str(dest)
        + '\nNo loader import or game installation verified. '
          'Review compatibility before deployment.'
    )


def load_manifest(folder, active):

    root = selected(folder, True)

    p = selected(
        root / MANIFEST,
        False
    )

    with p.open('rb') as f:

        raw = f.read(MAX_MANIFEST + 1)

    if len(raw) > MAX_MANIFEST:
        raise ValueError('Manifest exceeds limit')

    m = parse_json(raw)

    validate_manifest(m)

    sha = hashlib.sha256(raw).hexdigest()

    verify_tree(
        root,
        m,
        True,
        active
    )

    if hash_file(
        p,
        MAX_MANIFEST,
        active
    )[0] != sha:

        raise ValueError(
            'Stage manifest changed'
        )

    return root, m, sha


# ============================================================
# INSTALLATION AND ROLLBACK PLANNING
# ============================================================

def install_plan(stage, folder, active, rollback=False):

    root, m, sha = load_manifest(
        stage,
        active
    )

    loader = selected(
        folder,
        True
    )

    if (
        loader == root
        or loader in root.parents
        or root in loader.parents
    ):

        raise ValueError(
            'Select separate loader directory'
        )

    name = 'Athena-mod-' + sha[:16]

    dest = loader / name

    if rollback:

        verify_tree(
            dest,
            m,
            False,
            active
        )

    else:

        new_folder(loader, name)

    check(active)

    return dict(
        stage=str(root),
        folder=str(loader),
        destination=str(dest),
        manifest_sha=sha,
        game=m['game'],
        files=m['files'],
        rollback=rollback
    )


def install_or_rollback(approved, active):

    plan = install_plan(
        approved['stage'],
        approved['folder'],
        active,
        approved['rollback']
    )

    if plan != approved:

        raise ValueError(
            'Staged manifest or plan changed'
        )

    root, m, sha = load_manifest(
        plan['stage'],
        active
    )

    if sha != plan['manifest_sha']:
        raise ValueError('Manifest changed')

    loader = selected(
        plan['folder'],
        True
    )

    dest = Path(plan['destination'])

    check(active)

    if plan['rollback']:

        verify_tree(
            dest,
            m,
            False,
            active
        )

        dirs = set()

        for row in m['files']:

            check(active)

            p = selected(
                dest / row['path'],
                False
            )

            if hash_file(
                p,
                MAX_FILE,
                active
            ) != (
                row['sha'],
                row['size']
            ):

                raise ValueError('Installed file changed')

            check(active)

            p.unlink()

            dirs.update(
                q for q in p.parents
                if q != dest and dest in q.parents
            )

        for p in sorted(
            dirs,
            key=lambda q: len(q.parts),
            reverse=True
        ):

            check(active)

            selected(p, True).rmdir()

        check(active)

        selected(dest, True).rmdir()

        return (
            'Verified package files removed: '
            + str(dest)
            + '. Staged backup retained.'
        )

    dest.mkdir()

    for row in m['files']:

        check(active)

        p = selected(
            root / row['path'],
            False
        )

        out = output_path(
            selected(dest, True),
            row['path']
        )

        with p.open('rb') as f:

            got = copy_stream(
                f,
                out,
                row['size'],
                active
            )

        if got != row['sha']:

            raise ValueError(
                'Source changed while copying'
            )

    verify_tree(
        dest,
        m,
        False,
        active
    )

    return (
        'Verified package copied to: '
        + str(dest)
        + '\nLoader compatibility, dependencies, load order '
          'and game behavior not verified.'
    )


def describe_mod(plan):

    if 'rows' in plan:

        lines = [
            f"Game label: {plan['game']}",
            'Archive: ' + plan['archive'],
            'Archive SHA-256: ' + plan['sha'],
            'New staging folder: ' + plan['destination']
        ]

        rows = plan['rows']

    else:

        lines = [
            f"Game label: {plan['game']}",
            'Staged folder: ' + plan['stage'],
            'Manifest SHA-256: ' + plan['manifest_sha'],

            (
                'Remove exact verified package: '
                if plan['rollback']
                else 'New deployment folder: '
            ) + plan['destination']
        ]

        rows = plan['files']

    lines.append(
        f'{len(rows)} files; {sum(r["size"] for r in rows)} bytes'
    )

    lines.extend(
        r['path'] for r in rows[:20]
    )

    if len(rows) > 20:

        lines.append(
            'Remaining paths recorded in the verified plan.'
        )

    lines.append(
        'No compatibility, malware-safety or game activation guarantee.'
    )

    return '\n'.join(lines)