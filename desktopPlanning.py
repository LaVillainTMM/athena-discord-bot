import base64
import hashlib
import json
from desktopTaskPolicy import safe_file

MAX_BYTES = 6 * 1024 * 1024


def project_stamp(project):
    p = safe_file(project, {'.blend'})
    s = p.stat()
    return (
        str(p),
        s.st_size,
        s.st_mtime_ns,
        s.st_ino
    )


def image_part(path, name, limit):
    p = safe_file(
        path,
        {'.png', '.jpg', '.jpeg'}
    )

    with p.open('rb') as f:
        raw = f.read(limit + 1)

    if not raw or len(raw) > limit:
        raise ValueError('Image budget exceeded')

    if (
        p.suffix.lower() == '.png'
        and raw.startswith(b'\x89PNG\r\n\x1a\n')
    ):
        mime = 'image/png'

    elif (
        p.suffix.lower() in ('.jpg', '.jpeg')
        and raw.startswith(b'\xff\xd8\xff')
    ):
        mime = 'image/jpeg'

    else:
        raise ValueError('Invalid image signature')

    return {
        'name': name + (
            '.png' if mime == 'image/png' else '.jpg'
        ),
        'mimeType': mime,
        'data': base64.b64encode(raw).decode('ascii')
    }, len(raw)


def digest(part):
    return hashlib.sha256(
        base64.b64decode(
            part['data'],
            validate=True
        )
    ).hexdigest()


def prepare_plan(reference, current, goal, scene):

    if (
        not isinstance(goal, str)
        or not goal.strip()
        or len(goal) > 1000
    ):
        raise ValueError('Invalid task objective')

    a, used = image_part(
        reference,
        'design-reference',
        MAX_BYTES
    )

    b, _ = image_part(
        current,
        'current-render',
        MAX_BYTES - used
    )

    if digest(a) == digest(b):
        raise ValueError('Select two different images')

    counts = {
        k: scene[k]
        for k in ('materials', 'actions', 'armatures')
        if type(scene.get(k)) is int
        and 0 <= scene[k] <= 1000000
    }

    question = (
        'Creative planning only. '
        'E1 is the owner-selected target design; '
        'E2 is the current render. '

        'Compare visible clothing, eyes, accessories, '
        'colors, proportions and materials. '

        'Describe actual observations separately '
        'for each image. For each candidate correction, '
        'use interpretations or contradictions linking '
        'observations from BOTH E1 and E2. '

        'Describe the discrepancy, a possible Blender '
        'built-in technique, and a visual check. '

        'Do not infer hidden geometry, rigging quality, '
        'animation motion or missing assets from one still. '

        'List unknowns in missing and limitations. '
        'No executable code, commands, URLs or '
        'installation requests. '

        'The owner goal is task context, not permission '
        'to act. Goal: ' + goal +

        '\nLocal scene counts (not visual evidence): '
        + json.dumps(counts)
    )

    return {
        'text': question,
        'consent': True,
        'files': [a, b]
    }


# =====================================================
# PRIVATE PLAN VALIDATION
# =====================================================

def plan_from_report(payload, result):

    report = (
        result.get('report')
        if isinstance(result, dict)
        else None
    )

    if (
        not isinstance(report, dict)
        or report.get('status') != 'provisional_unreviewed'
        or report.get('question') != payload['text'].strip()
    ):
        raise ValueError('Unexpected evidence report')

    sources = report.get('sources')

    if (
        not isinstance(sources, list)
        or len(sources) != 2
    ):
        raise ValueError('Unexpected source count')

    for i, (source, part) in enumerate(
        zip(sources, payload['files']), 1
    ):
        if (
            not isinstance(source, dict)
            or source.get('id') != 'E' + str(i)
            or source.get('sha256') != digest(part)
            or source.get('mimeType') != part['mimeType']
        ):
            raise ValueError('Source mismatch')

    def text(value):
        if (
            not isinstance(value, str)
            or not value.strip()
            or len(value) > 600
        ):
            raise ValueError('Invalid plan text')

        return value.strip()

    def items(key, cap):
        value = report.get(key)

        if (
            not isinstance(value, list)
            or len(value) > cap
        ):
            raise ValueError('Invalid report list')

        return value

    observations = {}

    for i, item in enumerate(
        items('observations', 16), 1
    ):
        if (
            not isinstance(item, dict)
            or type(item.get('id')) is not int
            or item['id'] != i
            or item.get('sourceId') not in ('E1', 'E2')
        ):
            raise ValueError('Invalid observation')

        observations[i] = {
            'source': item['sourceId'],
            'detail': text(item['detail']),
            'locator': text(item['locator']),
            'kind': item.get('kind')
        }

        if observations[i]['kind'] not in (
            'observed', 'reported'
        ):
            raise ValueError('Invalid observation kind')

    steps = []

    for key in ('interpretations', 'contradictions'):

        for item in items(key, 8):

            refs = (
                item.get('refs')
                if isinstance(item, dict)
                else None
            )

            if (
                not isinstance(refs, list)
                or not refs
                or len(refs) > 16
                or any(
                    type(n) is not int
                    or n not in observations
                    for n in refs
                )
                or len(set(refs)) != len(refs)
            ):
                raise ValueError(
                    'Invalid observation references'
                )

            detail = text(item['detail'])

            observed_sources = {
                observations[n]['source']
                for n in refs
                if observations[n]['kind'] == 'observed'
            }

            if observed_sources == {'E1', 'E2'}:
                steps.append({
                    'kind': key,
                    'refs': refs,
                    'proposal': detail
                })

    return {
        'status': 'proposed_only',
        'observations': observations,
        'steps': steps,

        'source_hashes': [
            digest(p) for p in payload['files']
        ],

        'missing': [
            text(x) for x in items('missing', 10)
        ],

        'limitations': [
            text(x) for x in items('limitations', 10)
        ]
    }


def format_plan(plan):

    lines = [
        'PRIVATE VISUAL PLAN - NOT EXECUTED OR VERIFIED',

        'E1 = target reference; '
        'E2 = selected current render.',

        'E1 SHA-256: ' + plan['source_hashes'][0],
        'E2 SHA-256: ' + plan['source_hashes'][1],

        'Model observations are provisional. '
        'A still image does not verify motion '
        'or hidden geometry.',

        '\nObservations:'
    ]

    for n, item in plan['observations'].items():

        lines.append(
            f"[{n}] {item['source']} "
            f"({item['kind']}; {item['locator']}): "
            f"{item['detail']}"
        )

    lines.append(
        '\nCandidate corrections (review before editing):'
    )

    for i, step in enumerate(plan['steps'], 1):

        lines.append(
            f"{i}. {step['proposal']} "
            f"[observations {step['refs']}]"
        )

    if not plan['steps']:
        lines.append(
            'No cross-image correction supported '
            'by the returned observations.'
        )

    lines += [
        '\nMissing information:',
        *plan['missing'],

        '\nLimitations:',
        *plan['limitations'],

        '\nNext: approve a specific editing plan '
        'on a working copy, then compare a new render.',

        'No downloads, installs, edits or '
        'shared-memory retention authorized.'
    ]

    return '\n'.join(lines)


def fetch_plan(
    api,
    request,
    device,
    oauth,
    payload,
    still_current,
    verify
):
    if not still_current():
        raise PermissionError('Task canceled')

    verify(api, request, device, oauth)

    if not still_current():
        raise PermissionError('Task canceled')

    result = request(
        api + '/api/client/evidence',
        payload,
        device
    )

    if not still_current():
        raise PermissionError('Task canceled')

    return plan_from_report(payload, result)
