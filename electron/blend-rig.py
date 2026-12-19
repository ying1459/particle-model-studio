"""Read a rig from a separate, background Blender process. No source saves."""
import bpy
import json
import os
import sys
import struct

def embed_bindings(output, rigs):
    # Preserve only declarative relationships that the player can actually
    # evaluate. No python, file paths, text blocks or driver expressions.
    links = []
    for arm in rigs:
        for bone in arm.pose.bones:
            for c in bone.constraints:
                if c.mute or c.influence < .999 or getattr(c, 'target', None) != arm:
                    continue
                to = getattr(c, 'subtarget', '')
                if not to or to == bone.name:
                    continue
                kind = {'COPY_TRANSFORMS': 'socket', 'COPY_LOCATION': 'socket',
                        'DAMPED_TRACK': 'bend'}.get(c.type)
                if not kind:
                    continue
                link = dict(owner=bone.name, driver=to, kind=kind)
                if link not in links:
                    links.append(link)
    # Add to the generated GLB (never the .blend). Rewriting only its JSON
    # chunk leaves every buffer view, weight, key and texture byte intact.
    with open(output, 'rb') as f:
        magic, ver, total, n, chunk = struct.unpack('<4sIII4s', f.read(20))
        if magic != b'glTF' or ver != 2 or chunk != b'JSON' or n > total - 20:
            raise ValueError('Blender 生成的绑定文件不完整。')
        doc = json.loads(f.read(n))
        doc['asset'].setdefault('extras', {})['studioRig'] = dict(version=1, bindings=links,
                authoredBones=sum(len(a.data.bones) for a in rigs), armatures=len(rigs))
        packed = json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode('utf8')
        packed += b' ' * ((-len(packed)) % 4)
        with open(output + '.tmp', 'xb') as target:
            target.write(struct.pack('<4sIII4s', magic, ver, total-n+len(packed), len(packed), chunk))
            target.write(packed)
            while block := f.read(1024*1024):
                target.write(block)
    os.replace(output + '.tmp', output)
    return len(links)

def extract(output):
    scene=bpy.context.scene
    meshes=[o for o in scene.objects if o.visible_get() and o.type == 'MESH']
    driven=[o for o in meshes if o.find_armature() and o.vertex_groups]
    if not driven:
        return {'rigged':False}
    rigs=list(dict.fromkeys(o.find_armature() for o in driven))
    count=sum(len(o.data.bones) for o in rigs)
    if count>4096 or len(meshes)>1024:
        raise ValueError('骨架或网格数量超过角色预算。')
    constraints=sum(len(b.constraints) for r in rigs for b in r.pose.bones)
    actions=[a for a in bpy.data.actions if a.frame_range[1]-a.frame_range[0]>.01]
    # Export all authored weights and morph positions. Do not decimate, resize
    # textures or collapse the armature into a static evaluated mesh.
    options=dict(filepath=output, export_format='GLB', use_visible=True,
                 export_yup=True, export_apply=False, export_skins=True,
                 export_def_bones=False, export_all_influences=True,
                 export_animations=bool(actions), export_frame_range=True,
                 export_morph=True, export_morph_normal=False, export_morph_tangent=False,
                 export_image_format='AUTO', export_cameras=False, export_lights=False)
    props=set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    if not all(k in props for k in ['export_skins','export_all_influences','use_visible']):
        raise ValueError('本机 Blender 未提供完整骨骼导出，请更新 glTF 扩展。')
    result=bpy.ops.export_scene.gltf(**{k:v for k,v in options.items() if k in props})
    if 'FINISHED' not in result or not os.path.isfile(output):
        raise ValueError('导出骨骼角色失败。')
    links = embed_bindings(output, rigs)
    return dict(rigged=True,bindings=links,bones=count,rigs=len(rigs),constraints=constraints,
                drivers=sum(len(r.animation_data.drivers) if r.animation_data else 0 for r in rigs),
                originalShapes=sum(len(o.data.shape_keys.key_blocks)-1 for o in driven if o.data.shape_keys),
                vertices=sum(len(o.data.vertices) for o in meshes),visible=len(meshes),skinned=len(driven),
                bytes=os.path.getsize(output))

try:
    dest=sys.argv[sys.argv.index('--')+1]
    meta=extract(dest)
    with open(dest+'.json','x',encoding='utf8') as f:
        json.dump(meta,f,ensure_ascii=False)
except Exception as ex:
    print('PMS_RIG_ERROR:',str(ex)[:320],flush=True)
    raise
