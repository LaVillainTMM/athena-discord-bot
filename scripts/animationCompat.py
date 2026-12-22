"""Read and bind Athena's single-slot actions across Blender 4.x and 5.x.

Athena generates one Object slot, one layer and one keyframe strip. Reject
other layouts rather than reading the wrong slot or ignoring hidden curves.
No bpy import is needed for the compatibility contract tests.
"""

def object_slot(action, slot=None):
    """Return the exact sole Object slot, or None for pre-slotted Blender."""
    slots=getattr(action,'slots',None)
    if slots is None:
        if slot is not None: raise ValueError('Legacy action has an unexpected slot')
        return None
    if len(slots)!=1:
        raise ValueError('Athena action requires exactly one animation slot')
    chosen=slots[0]
    if chosen.target_id_type!='OBJECT' or (slot is not None and slot!=chosen):
        raise ValueError('Wrong Athena action slot')
    return chosen

def curves_for_action(action,slot=None):
    """Validate a single keyframe strip and return its exact F-Curve collection."""
    chosen=object_slot(action,slot)
    if chosen is None:
        return action.fcurves  # Blender 4.3 and older legacy API only.
    if slot is None:
        raise ValueError('Slotted action has no verified binding')
    if len(action.layers)!=1:
        raise ValueError('Expected exactly one action layer')
    strips=action.layers[0].strips
    if len(strips)!=1 or strips[0].type!='KEYFRAME':
        raise ValueError('Expected exactly one keyframe strip')
    strip=strips[0]
    if len(strip.channelbags)!=1:
        raise ValueError('Expected exactly one animation channelbag')
    bag=strip.channelbag(chosen,ensure=False)
    if bag is None or bag!=strip.channelbags[0]:
        raise ValueError('Missing or incorrect animation channelbag')
    return bag.fcurves

def bound_curves(obj,action=None):
    ad=obj.animation_data
    if ad is None or ad.action is None or (action is not None and ad.action!=action):
        raise ValueError('Expected an action bound to the active object')
    return curves_for_action(ad.action,getattr(ad,'action_slot',None))

def bind_action(obj,action,slot=None):
    """Explicitly restore the slot after animation_data_clear, including across save/reopen."""
    chosen=object_slot(action,slot)
    # Check curves before any binding change.
    curves_for_action(action,chosen)
    ad=obj.animation_data_create()
    ad.action=action
    if chosen is not None:
        ad.action_slot=chosen
        if ad.action_slot!=chosen:
            raise ValueError('Could not restore Athena action slot')
    if ad.action!=action:
        raise ValueError('Could not restore Athena action')
    return ad
