import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

OFFICIAL='https://krita.org/en/download/'
BASE='https://download.kde.org/stable/krita/'
PUBLISHER='K Desktop Environment e.V.'
MAX_BYTES=512*1024*1024


def software_command(text):
    m=re.fullmatch(r'(?:(?:hey\s+)?athena[ ,]+)?(research|download|install|check) software\s*:\s*(.{1,160})',text.strip(),re.I)
    return (m[1].lower(),m[2].strip()) if m else None


def software_candidate(goal):
    return bool(re.search(r'\b(?:krita|textures?|texture painting|fabric|iris|image editing|digital painting|clothing patterns?)\b',goal,re.I))


def recommendation(goal):
    if not software_candidate(goal):
        return ('No supported software candidate for this goal. '
                'Use existing tools or research official documentation; do not install an arbitrary package.')
    return ('Candidate: Krita (free direct Windows edition).\n'
            'Purpose: paint custom 2D fabric, iris and accessory textures.\n'
            'Benefit: layers, brushes and image editing; export images for Blender.\n'
            'Limits: does not create a 3D garment mesh or rig by itself.\n'
            'Risks: disk/RAM use, file associations, installer privileges and supply-chain risk.\n'
            'Compatibility: check 64-bit Windows, graphics and RAM on the official page.\n'
            'Alternative: Blender Texture Paint and procedural materials first.\n'
            'Necessity not established. No download or installation authorized.\n'+OFFICIAL)


def package(url):
    if not isinstance(url,str) or len(url)>250:
        raise ValueError('Invalid package URL')
    m=re.fullmatch(r'https://download\.kde\.org/stable/krita/(\d{1,2}\.\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)/(krita-x64-\1-setup\.exe)',url)
    if not m:
        raise ValueError('Use exact official x64 installer URL')
    return {'url':url,'version':m[1],'filename':m[2]}


def checksum(value):
    if not isinstance(value,str) or not re.fullmatch(r'[a-fA-F0-9]{64}',value.strip()):
        raise ValueError('Published SHA-256 required')
    return value.strip().lower()


def current(active):
    if not active():
        raise PermissionError('Task canceled')


def selected_file(path,spec):
    p=Path(path)
    if not p.is_absolute() or p.name!=spec['filename']:
        raise ValueError('Select the exact installer filename')
    for part in (p,*p.parents):
        if part.is_symlink() or getattr(part.lstat(),'st_file_attributes',0)&0x400:
            raise ValueError('Reparse paths not supported')
    p=p.resolve(strict=True)
    if not p.is_file() or not 0<p.stat().st_size<=MAX_BYTES:
        raise ValueError('Invalid installer size')
    if sys.platform=='win32':
        import ctypes
        if ctypes.windll.kernel32.GetDriveTypeW(str(p.anchor))!=3:
            raise ValueError('Use a local fixed drive')
    return p


# =====================================================
# WINDOWS AUTHENTICODE VERIFICATION
# =====================================================

def windows_signature(path):
    if sys.platform!='win32':
        raise OSError('Windows signature verification required')
    import ctypes
    buf=ctypes.create_unicode_buffer(32768)
    n=ctypes.windll.kernel32.GetSystemDirectoryW(buf,len(buf))
    if not 0<n<len(buf):
        raise OSError('Windows system directory unavailable')
    ps=Path(buf.value)/'WindowsPowerShell'/'v1.0'/'powershell.exe'
    cmd=("$ErrorActionPreference='Stop'; "
         "$s=Get-AuthenticodeSignature -LiteralPath $env:ATHENA_INSTALLER; "
         "$name=''; if($s.SignerCertificate){"
         "$name=$s.SignerCertificate.GetNameInfo('SimpleName',$false)}; "
         "[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
         "@{status=$s.Status.ToString();publisher=$name} | ConvertTo-Json -Compress")
    raw=subprocess.check_output([str(ps),'-NoProfile','-NonInteractive','-Command',cmd],
        env=dict(os.environ,ATHENA_INSTALLER=str(path)),timeout=30,
        encoding='utf-8-sig',creationflags=subprocess.CREATE_NO_WINDOW)
    return json.loads(raw)


def file_hash(p,active):
    before=p.stat()
    h=hashlib.sha256()
    with p.open('rb') as f:
        while True:
            current(active)
            block=f.read(1024*1024)
            if not block: break
            h.update(block)
            if f.tell()>MAX_BYTES: raise ValueError('Installer size limit')
    after=p.stat()
    if (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
        raise ValueError('Installer changed')
    return h.hexdigest()


def inspect_package(path,url,expected,active,signature=windows_signature):
    current(active)
    spec=package(url)
    p=selected_file(path,spec)
    expected=checksum(expected)
    if file_hash(p,active)!=expected:
        raise ValueError('Installer SHA-256 mismatch')
    sig=signature(p)
    if not isinstance(sig,dict) or sig.get('status')!='Valid' or sig.get('publisher')!=PUBLISHER:
        raise ValueError('Publisher signature not accepted')
    if file_hash(p,active)!=expected:
        raise ValueError('Installer changed during inspection')
    current(active)
    return dict(spec,path=str(p),sha256=expected,publisher=PUBLISHER,size=p.stat().st_size)


# =====================================================
# SEPARATELY AUTHORIZED ACQUISITION
# =====================================================

def open_download(url,approved,active,opener):
    spec=package(url)
    current(active)
    if approved!=spec:
        raise PermissionError('Exact download approval required')
    if not opener(spec['url']):
        raise OSError('Browser unavailable')
    return 'Download requested in browser; completion not confirmed.'


def launch_package(approved,active,signature=windows_signature,launch=None,lock=None,authorize=None):
    # Hold a Windows read handle denying writes/deletes through verification and shell launch.
    if sys.platform!='win32' and (launch is None or lock is None):
        raise OSError('Windows required')
    current(active)
    p=selected_file(approved['path'],package(approved['url']))
    if lock is None:
        import win32file,win32con
        lock=lambda p: win32file.CreateFile(str(p),win32con.GENERIC_READ,
            win32con.FILE_SHARE_READ,None,win32con.OPEN_EXISTING,
            win32con.FILE_ATTRIBUTE_NORMAL,None)
    handle=lock(p)
    try:
        found=inspect_package(p,approved['url'],approved['sha256'],active,signature)
        if found!=approved:
            raise ValueError('Installer differs from approval')
        if authorize is None:
            raise PermissionError('Fresh owner authorization required')
        authorize()
        current(active)
        if launch is None:
            import ctypes
            if ctypes.windll.shell32.IsUserAnAdmin():
                raise PermissionError('Do not run Athena elevated')
            launch=lambda p: os.startfile(str(p),'open')
        launch(p)
    finally:
        handle.Close()
    return 'Interactive installer launch requested. Complete or cancel in Windows; installation not confirmed.'


def installed_candidates():
    roots=[os.environ.get(k) for k in ('ProgramFiles','ProgramW6432','ProgramFiles(x86)')]
    if os.environ.get('LOCALAPPDATA'):
        roots.append(str(Path(os.environ['LOCALAPPDATA'])/'Programs'))
    paths=set()
    for root in roots:
        if not root: continue
        for name in ('Krita (x64)','Krita'):
            p=Path(root)/name/'bin'/'krita.exe'
            if p.is_file(): paths.add(str(p))
    return sorted(paths)
