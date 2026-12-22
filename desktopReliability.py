"""Read-only local status; never authorizes an operation."""

STATUS_KEYS = frozenset((
    'task status',
    'desktop task status',
    'are you working',
    'are you busy',
    'what are you doing'
))

def task_status(key, busy, approving):
    if key not in STATUS_KEYS:
        return None
    if approving:
        return 'An operation is waiting for approval. No approval is inferred from this status request.'
    if busy:
        return 'I am working on an active request. You can ask for status or say Athena stop control.'
    return 'No desktop request is currently active. I am ready for another instruction.'
