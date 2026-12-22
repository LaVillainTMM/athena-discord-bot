"""Compatibility regression checks for legacy and slotted Blender actions."""
import unittest
from types import SimpleNamespace as N
from scripts.animationCompat import object_slot,curves_for_action,bound_curves,bind_action

class Strip:
    type='KEYFRAME'
    def __init__(self,slot,bag):
        self.slot=slot;self.channelbags=[bag]
    def channelbag(self,slot,*,ensure=False):
        if ensure:raise AssertionError('Verification must not create a channelbag')
        return self.channelbags[0] if slot is self.slot and self.channelbags else None

class Object:
    animation_data=None
    def animation_data_create(self):
        if self.animation_data is None:self.animation_data=N(action=None,action_slot=None)
        return self.animation_data

class ActionCompatibilityTests(unittest.TestCase):
    def setUp(self):
        self.slot=N(target_id_type='OBJECT')
        self.bag=N(fcurves=['x','y','z'])
        self.strip=Strip(self.slot,self.bag)
        self.action=N(slots=[self.slot],layers=[N(strips=[self.strip])])
        self.obj=Object()

    def test_legacy_curves_and_binding(self):
        legacy=N(fcurves=['x','y'])
        self.assertIsNone(object_slot(legacy))
        self.assertEqual(curves_for_action(legacy),['x','y'])
        bind_action(self.obj,legacy)
        self.assertEqual(bound_curves(self.obj),['x','y'])

    def test_modern_does_not_require_removed_fcurves(self):
        self.assertFalse(hasattr(self.action,'fcurves'))
        bind_action(self.obj,self.action)
        self.assertIs(self.obj.animation_data.action_slot,self.slot)
        self.assertIs(bound_curves(self.obj,self.action),self.bag.fcurves)

    def test_restoring_explicit_slot_after_clear(self):
        bind_action(self.obj,self.action,self.slot)
        self.obj.animation_data=None
        bind_action(self.obj,self.action,self.slot)
        self.assertIs(self.obj.animation_data.action_slot,self.slot)

    def test_unbound_and_wrong_action_rejected(self):
        with self.assertRaises(ValueError):bound_curves(self.obj)
        self.obj.animation_data=N(action=self.action,action_slot=None)
        with self.assertRaises(ValueError):bound_curves(self.obj)
        bind_action(self.obj,self.action)
        with self.assertRaises(ValueError):bound_curves(self.obj,N(fcurves=[]))

    def test_multiple_slots_rejected(self):
        self.action.slots.append(N(target_id_type='OBJECT'))
        with self.assertRaises(ValueError):bind_action(self.obj,self.action)

    def test_wrong_slot_type_and_nonmatching_slot_rejected(self):
        with self.assertRaises(ValueError):bind_action(self.obj,self.action,N(target_id_type='MESH'))
        self.slot.target_id_type='MATERIAL'
        with self.assertRaises(ValueError):bind_action(self.obj,self.action)

    def test_multiple_layers_strips_and_bags_rejected(self):
        for change,undo in (
            (lambda:self.action.layers.append(N(strips=[])),lambda:self.action.layers.pop()),
            (lambda:self.action.layers[0].strips.append(self.strip),lambda:self.action.layers[0].strips.pop()),
            (lambda:self.strip.channelbags.append(self.bag),lambda:self.strip.channelbags.pop())):
            change()
            with self.assertRaises(ValueError):bind_action(self.obj,self.action)
            undo()

    def test_missing_channelbag_and_non_keyframe_strip_rejected(self):
        self.strip.channelbags=[]
        with self.assertRaises(ValueError):curves_for_action(self.action,self.slot)
        self.strip.channelbags=[self.bag]
        self.strip.type='OTHER'
        with self.assertRaises(ValueError):curves_for_action(self.action,self.slot)

    def test_incorrect_binding_rejected_before_mutation(self):
        previous=N(action=N(fcurves=[]),action_slot=None)
        self.obj.animation_data=previous
        self.strip.channelbags=[]
        with self.assertRaises(ValueError):bind_action(self.obj,self.action)
        self.assertIs(self.obj.animation_data,previous)

    def test_all_character_adapters_use_compat(self):
        from pathlib import Path
        for name in ('animateCharacter','composeCharacter','editCharacterAnimation','exportDesktopAvatar'):
            text=Path('scripts',name+'.py').read_text(encoding='utf-8')
            self.assertIn('from animationCompat import ',text)
            self.assertNotIn('.fcurves',text)
        self.assertIn('diagnostics=True',Path('scripts/stage2AH22_blender_smoke.py').read_text())

if __name__=='__main__':unittest.main()
