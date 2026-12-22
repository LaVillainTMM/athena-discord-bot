"""Fixed, bounded vertex-color surface generation; no external texture sources."""
import math
from desktopFidelityFields import ATTRIBUTE

def strength_key(role):
    if role=='skin': return 'skin_variation'
    if role=='hair': return 'hair_variation'
    if role=='eyes': return 'iris_variation'
    if role in ('top','bottom','shoes','detail_trim'): return 'cloth_variation'
    return None

def colors(obj,role,strength):
    base=tuple(obj.data.materials[0].diffuse_color)
    vs=obj.data.vertices
    lo=[min(v.co[i] for v in vs) for i in range(3)]
    hi=[max(v.co[i] for v in vs) for i in range(3)]
    for v in vs:
        x,y,z=[(v.co[i]-lo[i])/max(1e-8,hi[i]-lo[i]) for i in range(3)]
        if role=='skin':
            pattern=.48*math.cos(2*math.pi*z)+.35*math.sin(7*x+3*z)*math.cos(5*y)
        elif role=='hair':
            pattern=.72*math.sin(24*x+3*z)+.22*math.cos(8*z+7*y)
        elif role=='eyes':
            pattern=math.cos(9*math.hypot(x-.5,z-.5))*math.cos(12*math.atan2(z-.5,x-.5))
        else:
            pattern=.55*math.cos(13*z+4*x)+.38*math.sin(17*x-3*y)
        yield tuple(max(0.,min(1.,c*(1+strength*pattern))) for c in base[:3])+(1.,)

def attach(obj,role,strength):
    mat=obj.data.materials[0]; tree=mat.node_tree
    bsdf=tree.nodes.get('Principled BSDF')
    node=tree.nodes.get('AthenaSurface')
    if node is None:
        node=tree.nodes.new('ShaderNodeVertexColor'); node.name='AthenaSurface'
        node.layer_name=ATTRIBUTE; tree.links.new(node.outputs['Color'],bsdf.inputs['Base Color'])
    attr=obj.data.color_attributes.new(name=ATTRIBUTE,type='FLOAT_COLOR',domain='POINT')
    obj.data.color_attributes.active_color=attr
    for cell,rgba in zip(attr.data,colors(obj,role,strength)): cell.color=rgba

def payload(obj):
    """Strictly validate the only supported linked material graph and vertex data."""
    mat=obj.data.materials[0]
    if not mat or not mat.use_nodes or mat.library: raise ValueError('Unsupported fidelity material')
    tree=mat.node_tree; bsdf=tree.nodes.get('Principled BSDF'); out=tree.nodes.get('Material Output')
    node=tree.nodes.get('AthenaSurface')
    if (not bsdf or not out or not node or node.type!='VERTEX_COLOR' or node.layer_name!=ATTRIBUTE
        or {n.type for n in tree.nodes}!={'BSDF_PRINCIPLED','OUTPUT_MATERIAL','VERTEX_COLOR'}
        or len(tree.nodes)!=3 or len(tree.links)!=2
        or not any(l.from_node==node and l.from_socket.name=='Color' and l.to_node==bsdf and
                   l.to_socket.name=='Base Color' for l in tree.links)
        or not any(l.from_node==bsdf and l.from_socket.name=='BSDF' and l.to_node==out and
                   l.to_socket.name=='Surface' for l in tree.links)):
        raise ValueError('Unsupported fidelity shader graph')
    attr=obj.data.color_attributes.get(ATTRIBUTE)
    if (not attr or attr.domain!='POINT' or attr.data_type!='FLOAT_COLOR'
        or len(obj.data.color_attributes)!=1 or len(attr.data)!=len(obj.data.vertices)
        or not obj.data.color_attributes.active_color or obj.data.color_attributes.active_color.name!=ATTRIBUTE):
        raise ValueError('Invalid editable surface color attribute')
    rows=[]
    for d in attr.data:
        rgba=list(d.color)
        if any(not math.isfinite(c) or not 0<=c<=1.000001 for c in rgba) or abs(rgba[3]-1)>1e-6:
            raise ValueError('Invalid surface color')
        rows.append([round(c,6) for c in rgba])
    rough=bsdf.inputs['Roughness'].default_value; metal=bsdf.inputs['Metallic'].default_value
    if not .0<=rough<=1. or not .0<=metal<=1.: raise ValueError('Invalid material finish')
    return [ATTRIBUTE,rows,round(rough,6),round(metal,6)]
