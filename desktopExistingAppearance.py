"""Copy-only reference color refinement of a verified Stage 2AH25D character."""
import json,re,tempfile,subprocess,hashlib
from pathlib import Path
from desktopEditing import current,fingerprint,run_stage
from desktopExistingRig import read,diagnostic,CLIPS,PREFIX
from desktopRigging import blender_path
from desktopWorkflows import selected
from desktopMesh import bind_references

FACTORS={'hair':.50,'skin':.30,'outfit':.65,'eyes':.30}
NODE='AthenaReferenceTint'
BLENDS={'hair':'MIX','skin':'COLOR','outfit':'COLOR','eyes':'COLOR'}

def colors(spec):
    result={}
    for role in FACTORS:
        matches=re.findall(r'#[0-9a-fA-F]{6}\b',spec['fields'].get(role,''))
        if matches: result[role]=matches[0].upper()
    return result

def role_for(material,objects,textures):
    name=material.lower()
    obs=[o.lower() for o in objects]
    images={t.lower() for t in textures}
    if not obs or len(images)!=1: return None
    tex=next(iter(images))
    if all('long01' in o or 'hair' in o for o in obs) and ('long01_diffuse' in tex or ('hair' in name and 'hair' in tex)):
        return 'hair'
    if all(any(k in o for k in ('dress','outfit','clothing')) for o in obs) and 'dress' in tex:
        return 'outfit'
    if 'female_diffuse' in tex and all(o=='human' or 'body' in o for o in obs) and 'eye' not in tex:
        return 'skin'
    if 'iris' in name and all('iris' in o for o in obs) and 'iris' in tex:
        return 'eyes'
    return None

def plan_for(spec,inventory):
    palette=colors(spec)
    return [dict(row,color=palette[row['role']],factor=FACTORS[row['role']])
            for row in inventory['targets'] if row['role'] in palette]

def source_receipt(source,stamp):
    receipt=read(selected(Path(source).parent/'ExistingRig.json',False))
    if receipt.get('candidate_sha256')!=stamp[-1]:
        raise ValueError('Select the unmodified verified Athena_Styled_Continued.blend project')
    manifest=receipt['result']['manifest']
    if set(receipt['result']['clips'])!=set(CLIPS): raise ValueError('Incomplete existing rig receipt')
    return manifest

def adapter():
    return Path(__file__).resolve().parent/'scripts'/'refineExistingAppearance.py'

def stage(exe,source,mode,data,output,folder,active,runner):
    req=folder/(mode+'.request.json'); report=folder/(mode+'.report.json')
    req.write_text(json.dumps(data),encoding='utf-8')
    runner(exe,source,adapter(),mode,req,output,report,active)
    return read(report)

def prepare(exe,source,spec,paths,active,authorize,runner=run_stage):
    authorize(); current(active)
    exe=blender_path(exe); source=selected(source,False)
    if source.name!='Athena_Styled_Continued.blend':
        raise ValueError('Select Athena_Styled_Continued.blend, not the original Styled file')
    stamp=fingerprint(source,active); manifest=source_receipt(source,stamp)
    refs,_=bind_references(spec,paths,active)
    with tempfile.TemporaryDirectory(prefix='Athena-appearance-inspect-') as tmp:
        p=Path(tmp)
        inv=stage(exe,source,'inspect',{'manifest':manifest},p/'unused',p,active,runner)
    authorize(); current(active)
    if fingerprint(source,active)!=stamp: raise ValueError('Source changed during inspection')
    return dict(stamp=stamp,manifest=manifest,inventory=inv,refs=refs,plan=plan_for(spec,inv))

def render_runner(*args):
    return run_stage(*args,timeout=300)

def render_difference(before,after):
    from PIL import Image

    with Image.open(before) as im:
        if im.format!='PNG' or im.size!=(384,512) or im.mode!='RGBA':
            raise ValueError('Unexpected original render')
        a=im.copy()

    with Image.open(after) as im:
        if im.format!='PNG' or im.size!=a.size or im.mode!='RGBA':
            raise ValueError('Unexpected candidate render')
        b=im.copy()

    count=changed=total=0

    for x,y in zip(
        getattr(a,"get_flattened_data",a.getdata)(),
        getattr(b,"get_flattened_data",b.getdata)()
    ):
        if min(x[3],y[3])<200:
            continue

        delta=[abs(x[i]-y[i]) for i in range(3)]
        count+=1
        total+=sum(delta)
        changed+=max(delta)>=12

    if count<384*512*.02:
        raise ValueError(
            'Too little common opaque character area to compare'
        )

    fraction=changed/count
    mean=total/(3*count)

    return dict(
        foreground_pixels=count,
        changed_pixels=changed,
        changed_percent=round(100*fraction,2),
        mean_rgb_delta=round(mean,3),
        visible_change=bool(fraction>=.02 and mean>=1.0)
    )


def comparison(before,after,ref,out,review=False):
    from PIL import Image,ImageDraw,ImageChops
    import io
    def load(p):
        with Image.open(p) as im:
            if im.format!='PNG' or im.size!=(384,512) or im.mode!='RGBA':
                raise ValueError('Unexpected appearance render')
            src=im.copy()
        box=src.getchannel('A').point(lambda x:255 if x>=128 else 0).getbbox()
        if not box or (box[2]-box[0])*(box[3]-box[1])<384*512*.02:
            raise ValueError('Blank or tiny appearance render')
        bg=Image.new('RGB',src.size,(96,96,96)); bg.paste(src,mask=src.getchannel('A'))
        return bg
    a,b=load(before),load(after)
    if not review and ImageChops.difference(a,b).getbbox() is None:
        raise ValueError('Before and after renders are identical')
    metrics=render_difference(before,after)
    if not review and not metrics['visible_change']:
        raise ValueError('Insufficient visible render change')
    sheet=Image.new('RGB',(1176,576),(32,36,42)); draw=ImageDraw.Draw(sheet)
    draw.text((8,552), 'Foreground pixels changed: '+str(metrics['changed_percent'])+'% | '+
              ('Material change detected' if metrics['visible_change'] else
               'Visual change not verified - review only'),fill='white')
    with Image.open(io.BytesIO(ref)) as im:
        photo=im.convert('RGB');photo.thumbnail((384,512))
    for i,(title,img) in enumerate((('Saved front reference',photo),('Before',a),('Refined copy',b))):
        x=8+i*392;draw.text((x,10),title,fill='white')
        sheet.paste(img,(x+(384-img.width)//2,32+(512-img.height)//2))
    sheet.save(out)
    return hashlib.sha256(Path(out).read_bytes()).hexdigest()

def apply(exe,source,spec,paths,prepared,parent,active,authorize,runner=render_runner):
    phase='Validate approval'; folder=None; success=False
    try:
        authorize(); current(active)
        exe=blender_path(exe); source=selected(source,False); parent=selected(parent,True)
        stamp=prepared['stamp']
        if fingerprint(source,active)!=stamp or source_receipt(source,stamp)!=prepared['manifest']:
            raise ValueError('Approved project changed')
        refs,images=bind_references(spec,paths,active)
        if refs!=prepared['refs'] or prepared['plan']!=plan_for(spec,prepared['inventory']) or not prepared['plan']:
            raise ValueError('No approved matching material edits')
        front=next((r['id'] for r in refs if r['view']=='front'),None)
        if not front: raise ValueError('Saved front reference required')
        folder=Path(tempfile.mkdtemp(prefix='Athena-appearance-',dir=parent))
        before=folder/'Before.png'; after=folder/'After.png'
        output=folder/'Athena_Styled_Refined.blend'; sheet=folder/'AppearanceComparison.png'
        plan=prepared['plan']; manifest=prepared['manifest']; inv=prepared['inventory']
        phase='Render original appearance'
        camera=stage(exe,source,'before',{'manifest':manifest,'inventory':inv},before,folder,active,runner)['camera']
        authorize(); current(active)
        phase='Edit approved material channels'
        result=stage(exe,source,'edit',{'manifest':manifest,'inventory':inv,'plan':plan},output,folder,active,runner)
        candidate=fingerprint(output,active)
        phase='Reopen, verify and render refined character'
        confirmed=stage(exe,output,'after',{'manifest':manifest,'inventory':inv,'plan':plan,
                        'result':result,'camera':camera},after,folder,active,runner)
        if confirmed['verified'] is not True: raise ValueError('Appearance verification failed')
        if fingerprint(source,active)!=stamp or fingerprint(output,active)!=candidate:
            raise ValueError('Source or candidate changed')
        phase='Prepare local visual comparison'
        metrics=render_difference(before,after)
        sheet_hash=comparison(before,after,images[front],sheet,review=True)
        authorize(); current(active)
        receipt=folder/'Appearance.json'
        receipt.write_text(json.dumps(dict(source_sha256=stamp[-1],candidate_sha256=candidate[-1],
            references=refs,plan=plan,result=result,comparison_sha256=sheet_hash,
            visual_metrics=metrics,viewport=confirmed['viewport']),indent=2),encoding='utf-8')
        success=True
        return dict(path=str(output),sha256=candidate[-1],comparison=str(sheet),comparison_sha256=sheet_hash,
                    receipt=str(receipt),roles=sorted({r['role'] for r in plan}),changes=plan,
                    visual_metrics=metrics,viewport=confirmed['viewport'])
    except Exception as e:
        raise ValueError(diagnostic(phase,e)) from e
    finally:
        if folder:
            for mode in ('before','edit','after'):
                for suffix in ('.request.json','.report.json'):
                    (folder/(mode+suffix)).unlink(missing_ok=True)
            if not success:
                for name in ('Before.png','After.png','Athena_Styled_Refined.blend','AppearanceComparison.png','Appearance.json'):
                    (folder/name).unlink(missing_ok=True)
                try:folder.rmdir()
                except OSError:pass

def open_verified(exe,result,active,authorize):
    authorize();current(active)
    source=selected(result['path'],False)
    if fingerprint(source,active)[-1]!=result['sha256']: raise ValueError('Refined project changed')
    current(active)
    subprocess.Popen([str(blender_path(exe)),'--disable-autoexec',str(source)],
        shell=False,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
