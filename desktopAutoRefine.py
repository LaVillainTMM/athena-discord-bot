"""Owner-authorized, bounded two-pass reference review. No automatic activation."""
import json
from pathlib import Path
import desktopAppearance as appearance
from desktopCharacterRefine import affected
from desktopEditing import current

MAX_PASSES = 2
MAX_FIELDS = 8
LOW, HIGH = .85, 1.15

def select_plan(analysis, names, cumulative):
    """Use only proposed factors; never amplify or reverse a prior correction."""
    if analysis['errors']:
        return None, cumulative.copy(), ['incomplete visual review']
    proposed = analysis['plan']
    if set(proposed) != set(appearance.ALL_FIELDS):
        raise ValueError('Unexpected appearance fields')
    if not any(v != 1 for v in proposed.values()):
        return None, cumulative.copy(), ['no supported corrections']
    proposed = appearance.exact_plan(proposed, names)
    selected = dict.fromkeys(appearance.ALL_FIELDS, 1.0)
    next_total = cumulative.copy()
    held = list(analysis['held'])
    occupied = {key: affected({key: value}, names)
                for key, value in cumulative.items() if value != 1}
    # Stronger multi-view agreement first, then deterministic tie-breaks.
    candidates = sorted((k for k, v in proposed.items() if v != 1),
        key=lambda k: (-len(analysis['support'].get(k, ())), -abs(proposed[k]-1), k))
    for key in candidates:
        factor = proposed[key]
        previous = next_total.get(key, 1.0)
        total = previous * factor
        parts = affected({key: factor}, names)
        if (key in held or not parts or not LOW <= total <= HIGH
                or (previous-1)*(factor-1) < 0
                or any(key != k and parts & p for k, p in occupied.items())
                or (key not in next_total and len(next_total) >= MAX_FIELDS)):
            held.append(key)
            continue
        selected[key] = factor
        next_total[key] = total
        occupied[key] = parts
    if not any(v != 1 for v in selected.values()):
        return None, cumulative.copy(), held
    return appearance.exact_plan(selected, names), next_total, held

def run(exe, spec, paths, views, original, fetch, active, authorize, notify=lambda _:None):
    """Use existing verified adapters only; preserve every source and review candidate."""
    calls = 0
    if not 1 <= len(views) <= 6 or len(original['rows']) != len(views):
        raise ValueError('Expected one to six matched views')
    limit = (MAX_PASSES+1)*len(views)
    history = []
    batch = original
    cumulative = {}
    def guard():
        current(active)
        authorize()
        appearance.check_batch(original, active)
        appearance.check_originals(original, spec, paths, active)
        current(active)
    def bounded_fetch(payload):
        nonlocal calls
        guard()
        if calls >= limit:
            raise PermissionError('Approved visual review budget exhausted')
        calls += 1
        return fetch(payload)
    def scan(value):
        guard()
        appearance.check_batch(value, active)
        return appearance.analyse(value, bounded_fetch, active)
    notify('Reviewing original reference/render pairs')
    analysis = scan(batch)
    reason = 'pass limit reached'
    for index in range(1, MAX_PASSES+1):
        guard()
        names = batch['old']['rig']['manifest']['parts']
        plan, new_total, held = select_plan(analysis, names, cumulative)
        if plan is None:
            reason = '; '.join(held) or 'no eligible corrections'
            break
        notify('Creating and verifying neutral rig copy '+str(index))
        guard()
        result = appearance.apply(exe, batch['stamp'][0], spec, paths, views, batch, plan, active)
        row = dict(result=result, initial=analysis, residual=None, held=held,
                   cumulative=new_total)
        history.append(row)
        notify('Candidate retained: '+result['candidate']['path'])
        if result['status'] != 'awaiting_owner_review':
            reason = 'candidate retained; matched render incomplete'
            break
        guard()
        notify('Re-evaluating candidate '+str(index)+' using the same cameras')
        residual = scan(result['after'])
        row['residual'] = residual
        # Create a separate provisional record; final owner decision uses the existing
        # AppearanceReview receipt. No record ever claims resemblance or acceptance.
        receipt = Path(result['candidate']['path']).parent/'AutonomousReview.json'
        data = dict(version=1, decision='pending_owner_review', candidate=result['candidate'],
                    plan=plan, cumulative=new_total, held=held, initial=analysis,
                    residual=residual, sheets=result['sheets'], provider_requests=calls)
        guard()
        with receipt.open('x', encoding='utf-8') as f:
            json.dump(data, f, indent=2)
        row['receipt'] = str(receipt)
        batch, analysis, cumulative = result['after'], residual, new_total
        if residual['errors']:
            reason = 'post-edit visual review incomplete'
            break
    guard()
    return dict(history=history, reason=reason, calls=calls, limit=limit,
                baseline=original, final_analysis=analysis)
