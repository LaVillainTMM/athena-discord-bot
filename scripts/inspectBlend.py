# Executed by Blender using the fixed local adapter.
import bpy
import json
import os
from collections import Counter

scene = bpy.context.scene

report = {
    'objects':dict(Counter(o.type for o in scene.objects)),
    'objectNames':[o.name[:120] for o in list(scene.objects)[:60]],
    'materials':len(bpy.data.materials),
    'actions':len(bpy.data.actions),
    'armatures':len(bpy.data.armatures),
    'frameRange':[scene.frame_start,scene.frame_end],
    'cameraPresent':scene.camera is not None,
    'externalImages':[
        i.name[:120]
        for i in list(bpy.data.images)[:40]
        if i.source=='FILE' and not i.packed_file
    ]
}

with open(
    os.environ['ATHENA_INSPECT_REPORT'],
    'x',
    encoding='utf-8'
) as f:
    json.dump(report,f,ensure_ascii=False)
