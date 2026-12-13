# Fixed adapter; never executes instructions from model output.
import bpy
import json
import sys
import uuid
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from desktopEditing import checked_spec,linear_color

mode,specfile,output,report=sys.argv[sys.argv.index('--')+1:]
spec=checked_spec(json.loads(Path(specfile).read_text(encoding='utf-8')))
if mode not in ('edit','verify'):
    raise ValueError('Invalid operation')

obj=bpy.context.scene.objects.get(spec['name'])
if (obj is None or obj.type!='MESH' or obj.library or obj.override_library or
    obj.data.library or obj.data.override_library or obj.data.users!=1 or
    spec['slot']>=len(obj.material_slots)):
    raise ValueError('Requires a local, single-user mesh and existing material slot')
slot=obj.material_slots[spec['slot']]
mat=slot.material
if (mat is None or mat.library or mat.override_library or
    not mat.use_nodes or mat.node_tree is None or mat.animation_data or
    mat.node_tree.animation_data):
    raise ValueError('Requires a local nonanimated node material')


def sockets(material):
    nodes=[n for n in material.node_tree.nodes if n.type=='BSDF_PRINCIPLED']
    if len(nodes)!=1:
        raise ValueError('Requires one Principled BSDF')
    color=nodes[0].inputs.get('Base Color')
    rough=nodes[0].inputs.get('Roughness')
    if color is None or rough is None or color.is_linked or rough.is_linked:
        raise ValueError('Linked shader inputs need a future adapter')
    return color,rough


color,rough=sockets(mat)
if mode=='edit':
    if Path(output).exists() or Path(output).resolve()==Path(bpy.data.filepath).resolve():
        raise ValueError('Refusing overwrite')
    mat=mat.copy()
    mat.name='AthenaEdit_'+uuid.uuid4().hex[:16]
    color,rough=sockets(mat)
    color.default_value=linear_color(spec['color'])
    rough.default_value=spec['roughness']
    mat.diffuse_color=linear_color(spec['color'])
    slot.material=mat
    bpy.context.preferences.filepaths.save_version=0
    if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=output,relative_remap=True):
        raise RuntimeError('Save failed')

with open(report,'x',encoding='utf-8') as f:
    json.dump({'name':obj.name,'slot':spec['slot'],'material':mat.name,
               'rgba':list(color.default_value),'roughness':rough.default_value},f)
