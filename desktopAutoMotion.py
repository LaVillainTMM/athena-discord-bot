"""Review the six production actions in a bounded, separately approved batch.
No original changes, no executable model output, no automatic activation.
"""
import json
import tempfile
from pathlib import Path
import desktopProduction as production
import desktopMotionReview as motion
from desktopCharacter import inspect_references,REFERENCE_FORMATS
from desktopCharacterAnimationEdit import checked_revision
from desktopCharacterMotion import CLIPS
from desktopAvatar import prepare_avatar, export_avatar, package_info, FACE_BLEND
from desktopCharacterRig import spec_hash
from desktopEditing import current
from desktopWorkflows import selected

RECEIPT = 'MotionBatch.json'
IMAGE_LIMIT = 8 * 1024 * 1024
MAX_CALLS = 2 * len(CLIPS)


def safe_candidate(original, proposed=None):
    """Prefer bounded AI edits only if the sampled max Euler rate does not increase.
    Preserve duration and neutral endpoints; smooth timing locally as a fallback.
    Neither the metric nor a contact sheet is a physical/aesthetic quality score.
    """
    original = checked_revision(original)
    local = motion.suggested_timing(original)
    if proposed is None:
        return local
    proposed = checked_revision(proposed)
    if proposed['name'] != original['name'] or proposed['frames'][-1] != original['frames'][-1]:
        raise ValueError('Animation identity or duration changed')
    chosen = motion.suggested_timing(proposed)
    if motion.diagnostics(chosen)['max_euler_rate_deg_s'] > motion.diagnostics(original)['max_euler_rate_deg_s']:
        return local
    return chosen


def numbered_references(folder):
    """Return exactly one PNG/JPEG/WebP numbered 1-5, never infer viewpoints."""
    folder = selected(folder, True)
    matches = []
    entries = list(folder.iterdir())
    for i in range(1, 6):
        found = [p for p in entries if p.stem.casefold() in (str(i),'athena reference picture '+str(i)) and p.suffix.lower() in REFERENCE_FORMATS]
        if len(found) != 1:
            raise ValueError('Expected exactly one PNG/JPEG/WebP named '+str(i))
        matches.append(str(selected(found[0], False)))
    return tuple(matches)


def front_path(spec, paths, active):
    front = next(r for r in spec['references'] if r['view'] == 'front')
    rows, _ = inspect_references([(p, 'other') for p in paths], active)
    return front, next(p for p, row in zip(paths, rows) if row['sha256'] == front['sha256'])


def review_batch(root, exe, spec, scope, paths, active, authorize, expected,
                 fetch=None, notify=lambda _: None):
    root = selected(root, True).resolve(strict=True)
    authorize(); current(active)
    production.run(root, exe, spec, scope, paths, active, authorize, notify,
                   finish=True, expected=expected, stop_after_clips=True)
    state = production.load(root, spec, scope, active)
    front, refpath = front_path(spec, paths, active)
    folder = Path(tempfile.mkdtemp(prefix='Athena-motion-batch-', dir=root))
    rows = {}
    calls = 0

    def art(p):
        return production.artifact(root, p, active)

    def ai(result, original):
        nonlocal calls
        if fetch is None:
            return None, 'local_only', []
        authorize(); current(active)
        if calls >= MAX_CALLS:
            raise ValueError('Visual request limit reached')
        calls += 1
        try:
            payload = motion.proposal_payload(result, original)
            plan = fetch(payload)
            proposed = motion.proposal_revision(plan, result, original)
            observations = [o['source']+': '+o['detail'][:400] for o in plan['observations'].values()
                            if o.get('kind')=='observed' and o.get('source') in ('E1','E2')
                            and isinstance(o.get('detail'),str)][:4]
        except Exception as e:
            # Never turn revocation/cancellation into an unauthorised local continuation.
            authorize(); current(active)
            return None, 'unavailable:'+type(e).__name__, []
        authorize(); current(active)
        return proposed, ('suggested' if proposed != original else 'no_supported_change'), observations

    for name in CLIPS:
        authorize(); current(active)
        notify('Review motion: '+name)
        source = production.record_path(root, state['done']['clip_'+name], active)
        prepared = motion.prepare_sequence(exe, source, spec, paths, refpath, front['id'], 'front', active)
        original = prepared[1]['revision']
        before = motion.render_sequence(exe, source, prepared, 'front', active)
        motion.check_sequence(before, prepared, 'front')
        proposed, before_ai, before_observations = ai(before, original)
        revision = safe_candidate(original, proposed)
        selected_clip = source
        sheet = before['sheets']['Sequence']['path']
        after = before
        after_ai = 'not_needed'
        after_observations = []
        if revision != original:
            authorize(); current(active)
            notify('Refine and re-render: '+name)
            correction, error = motion.correct_sequence(exe, source, spec, paths, refpath,
                            prepared, before, revision, 'front', active)
            if error or correction['status'] != 'awaiting_owner_review':
                raise ValueError('Candidate review incomplete: '+name)
            selected_clip = correction['candidate']['path']
            after = correction['after']
            if after['revision'] != revision:
                raise ValueError('Revised motion differs')
            sheet = correction['sheet']
            _, after_ai, after_observations = ai(after, revision)
        authorize(); current(active)
        rows[name] = dict(original=art(source), selected=art(selected_clip), sheet=art(sheet),
            before=motion.diagnostics(original), after=motion.diagnostics(revision),
            revision=revision, before_ai=before_ai, after_ai=after_ai,
            before_observations=before_observations, after_observations=after_observations)
    authorize(); current(active)
    batch = dict(version=1, scope=scope, spec_hash=spec_hash(spec),
        production=art(root/production.CHECKPOINT), advanced=state['plan']['advanced'],
        rows=rows, visual_calls=calls)
    receipt = folder/RECEIPT
    receipt.write_text(json.dumps(batch,indent=2,sort_keys=True),encoding='utf-8')
    stamp = art(receipt)
    verified_sources(root, spec, scope, batch, stamp, active)
    return batch, stamp


def verified_sources(root, spec, scope, batch, stamp, active):
    receipt = production.record_path(root, stamp, active)
    if receipt.name != RECEIPT or receipt.stat().st_size > production.LIMIT:
        raise ValueError('Invalid motion batch receipt')
    if json.loads(receipt.read_text(encoding='utf-8')) != batch:
        raise ValueError('Motion batch changed')
    state = production.load(root, spec, scope, active)
    if (batch['scope'] != scope or batch['spec_hash'] != spec_hash(spec)
        or batch['version'] != 1 or batch['advanced'] != state['plan']['advanced']
        or production.record_path(root, batch['production'], active) != root/production.CHECKPOINT
        or set(batch['rows']) != set(CLIPS) or not 0 <= batch['visual_calls'] <= MAX_CALLS):
        raise ValueError('Motion batch identity changed')
    sources = {}
    for name, row in batch['rows'].items():
        if row['original'] != state['done']['clip_'+name]:
            raise ValueError('Original clip changed')
        source = production.record_path(root,row['selected'],active)
        image = production.record_path(root,row['sheet'],active)
        if image.suffix.lower() != '.png' or image.stat().st_size > IMAGE_LIMIT or source.suffix.lower() != '.blend':
            raise ValueError('Wrong motion review artifact')
        if checked_revision(row['revision'])['name'] != name:
            raise ValueError('Wrong selected action')
        sources[name] = source
    return sources


def export_batch(root, exe, spec, scope, paths, batch, stamp, active, authorize, approved=False):
    if approved is not True:
        raise PermissionError('Separate approval of the reviewed motion batch required')
    root = selected(root, True).resolve(strict=True)
    authorize(); current(active)
    sources = verified_sources(root, spec, scope, batch, stamp, active)
    prepared = prepare_avatar(exe, sources, spec, paths, active)
    if any(prepared[0][name][1]['revision'] != row['revision'] or
           prepared[0][name][0][-1] != row['selected']['sha256']
           for name, row in batch['rows'].items()):
        raise ValueError('Selected clip revision changed')
    authorize(); current(active)
    package = export_avatar(exe, prepared, active, advanced=batch['advanced'])
    authorize(); current(active)
    verified_sources(root, spec, scope, batch, stamp, active)
    folder = Path(package['folder'])
    receipt = package_info(folder)
    if (receipt['sources'] != {n:r['selected']['sha256'] for n,r in batch['rows'].items()}
        or receipt['revisions'] != {n:r['revision'] for n,r in batch['rows'].items()}
        or receipt['spec_hash'] != batch['spec_hash']
        or receipt['version'] != (4 if batch['advanced'] else 2)):
        raise ValueError('Export does not match reviewed animations')
    return dict(avatar=str(folder/'Avatar.json'),
                face=str(folder/FACE_BLEND) if batch['advanced'] else None)
