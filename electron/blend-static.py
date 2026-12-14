"""Read the visible mesh snapshot, without changing or saving a .blend.
Called by the desktop import bridge: blender --background --factory-startup
--disable-autoexec FILE --python-exit-code 3 --python blend-static.py -- OUTPUT
[GROUP_ID]. With no group, output is a JSON catalogue. With a group, output is
a self-contained metre/Y-up GLB; Blender is a decoder, not the renderer.
"""
from collections import defaultdict
from hashlib import sha1
import json
import os
import re
import struct
import sys

import bpy
import numpy as np

LIMIT = 32 * 1024 * 1024
MAX_TRIANGLES = 3_200_000
MAX_OBJECTS = 60000
MAX_VERTICES = 2_400_000
CLUSTER_VERTICES = 23000


def families():
    """Group numbered duplicates in the same collection, not by asset identity."""
    items = defaultdict(list)
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH' or not obj.visible_get() or obj.hide_render:
            continue
        collection = obj.users_collection[0].name if obj.users_collection else ''
        family = re.sub(r'\.\d{3,}$', '', obj.name)
        items[(collection, family)].append(obj)
    entry = []
    for (collection, family), parts in items.items():
        key = sha1((collection + '\x00' + family).encode()).hexdigest()[:16]
        parts.sort(key=lambda o:o.name)
        count = sum(max(0,len(o.data.loops)-2*len(o.data.polygons)) for o in parts)
        entry.append((dict(id=key, name=family, collection=collection, objects=len(parts), triangles=count,
                           unshaded=sum(not len(o.material_slots) for o in parts)),parts))
    return sorted(entry,key=lambda e:(-e[0]['triangles'],e[0]['id']))


def morton(positions):
    low = positions.min(axis=0)
    high = positions.max(axis=0)
    points = ((positions-low) * (1023.0/np.maximum(high-low,1e-7))).clip(0,1023).astype(np.uint32)
    result = np.zeros(len(points),dtype=np.uint32)
    for bit in range(10):
        for axis in range(3):
            result |= ((points[:,axis] >> bit)&1) << (3*bit+axis)
    return result.argsort(kind='stable')


def fragments(positions,indices,rgba):
    if len(positions) <= 65535 and len(indices)<=120000:
        yield positions,indices,rgba
        return
    # Partition a single dense scan without cutting, snapping or simplifying faces.
    # Keep 16-bit indices per cluster. Duplicated vertices at boundaries are exact.
    order=morton(positions[indices].mean(axis=1))
    for start in range(0,len(order),18000):
        unique,local=np.unique(indices[order[start:start+18000]].reshape(-1),return_inverse=True)
        yield positions[unique],local.reshape((-1,3)),rgba


def read_geometry(objects):
    if not 0 < len(objects) <= MAX_OBJECTS:
        raise ValueError('静态网格数量超过上限或没有可见网格。')
    depsgraph=bpy.context.evaluated_depsgraph_get()
    scale=bpy.context.scene.unit_settings.scale_length or 1
    pieces=[]
    nvert=ntri=0
    for obj in objects:
        evaluated=obj.evaluated_get(depsgraph)
        mesh=evaluated.data
        if not mesh or not len(mesh.polygons):
            continue
        mesh.calc_loop_triangles()
        nvert+=len(mesh.vertices)
        ntri+=len(mesh.loop_triangles)
        if nvert>MAX_VERTICES or ntri>MAX_TRIANGLES:
            raise ValueError('所选网格超出单次导入预算，请按组导入。')
        p=np.empty((len(mesh.vertices),3),np.float32)
        t=np.empty((len(mesh.loop_triangles),3),np.int32)
        mesh.vertices.foreach_get('co',p.ravel())
        mesh.loop_triangles.foreach_get('vertices',t.ravel())
        mat=np.array(evaluated.matrix_world,dtype=np.float64)
        coords=p@mat[:3,:3].T+mat[:3,3]
        p=(coords[:,[0,2,1]] * [scale,scale,-scale]).astype('<f4')
        if not np.isfinite(p).all():
            raise ValueError('遇到无效的网格顶点。')
        if np.linalg.det(mat[:3,:3])<0:
            t=t[:,[0,2,1]]
        mat=obj.active_material
        color=mat.diffuse_color[:3] if mat else (.8,.8,.8)
        if mat and mat.node_tree:
            principled=next((n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED'),None)
            if principled and not principled.inputs['Base Color'].is_linked:
                color=principled.inputs['Base Color'].default_value[:3]
        diffuse=tuple(round(min(1.0,max(0.0,x)),4) for x in color)
        pieces.extend(fragments(p,t,diffuse))
    if not pieces:
        raise ValueError('找不到可见三角面。')
    centers=np.array([(p.min(axis=0)+p.max(axis=0))*.5 for p,_,_ in pieces])
    return [pieces[i] for i in morton(centers)],ntri


def export(objects,output):
    pieces,total=read_geometry(objects)
    data=bytearray()
    doc=dict(asset={'version':'2.0','generator':'Particle Model Studio / Static mesh'},
             scenes=[{'nodes':[]}],scene=0,nodes=[],meshes=[],accessors=[],bufferViews=[],
             materials=[{'name':'Surface','doubleSided':True,'pbrMetallicRoughness':{
                 'baseColorFactor':[1,1,1,1],'metallicFactor':0,'roughnessFactor':.79}}])
    def append(buffer,target,typ,component,**kwargs):
        while len(data)%4:
            data.append(0)
        views=doc['bufferViews']
        views.append(dict(buffer=0,byteOffset=len(data),byteLength=buffer.nbytes,target=target))
        data.extend(buffer.tobytes())
        accessors=doc['accessors']
        accessors.append(dict(bufferView=len(views)-1,type=typ,componentType=component,count=len(buffer),**kwargs))
        if len(data)>LIMIT:
            raise ValueError('独立静态网格超过 32 MiB，请选择较小的组。')
        return len(accessors)-1
    def emit(parts):
        ids=0
        triangles=[]
        ends=[]
        for p,t,color in parts:
            triangles.append(t+ids)
            ids+=len(p)
            ends.append(ids)
        positions=np.concatenate([p for p,t,c in parts])
        colors=np.concatenate([np.broadcast_to(np.array([*c,1.0])*255,(len(p),4)) for p,t,c in parts]).round().astype('u1')
        indices=np.concatenate(triangles).ravel().astype('<u2')
        attrs=dict(POSITION=append(positions,34962,'VEC3',5126,min=positions.min(axis=0).tolist(),max=positions.max(axis=0).tolist()),
                   COLOR_0=append(colors,34962,'VEC4',5121,normalized=True))
        triangles=append(indices,34963,'SCALAR',5123)
        i=len(doc['meshes'])
        doc['meshes'].append(dict(primitives=[dict(attributes=attrs,indices=triangles,material=0)]))
        doc['nodes'].append(dict(name='Cluster_%04d'%i,mesh=i,extras=dict(pmsSectionEnds=ends)))
        doc['scenes'][0]['nodes'].append(i)
    batch=[]
    active=0
    for piece in pieces:
        if batch and active+len(piece[0])>CLUSTER_VERTICES:
            emit(batch)
            batch=[]
            active=0
        batch.append(piece)
        active+=len(piece[0])
    if batch:
        emit(batch)
    if len(doc['nodes'])>2048:
        raise ValueError('静态网格簇过多。')
    while len(data)%4:
        data.append(0)
    doc['buffers']=[dict(byteLength=len(data))]
    header=json.dumps(doc,separators=(',',':'),allow_nan=False).encode()
    header+=b' '*(-len(header)%4)
    size=28+len(header)+len(data)
    if size>LIMIT:
        raise ValueError('导入结果超过单个 GLB 的 32 MiB 上限。')
    with open(output,'xb') as f:
        f.write(struct.pack('<4sIII4s',b'glTF',2,size,len(header),b'JSON'))
        f.write(header)
        f.write(struct.pack('<I4s',len(data),b'BIN\0'))
        f.write(data)
    print('Static snapshot:',len(objects),'objects',total,'triangles',len(doc['nodes']),'clusters',size,'bytes')


# Scene mode also reads transforms, lighting and supported shader semantics.
# Never run project scripts, save the file or resolve missing external media.
def point(v):
    return [round(float(x),7) for x in (v[0],v[2],-v[1])]


def graph(material):
    tree=material.node_tree if material else None
    seen=set()
    def visit(t):
        if t and t.name not in seen and len(seen)<64:
            seen.add(t.name)
            for node in t.nodes:
                yield node
                if node.type=='GROUP':
                    yield from visit(node.node_tree)
    return list(visit(tree))


def get_socket(nodes,kind,key,default):
    for node in nodes:
        if node.type==kind and key in node.inputs:
            return node.inputs[key].default_value
    return default


def role(obj):
    nodes=graph(obj.active_material)
    types={n.type for n in nodes}
    if 'PRINCIPLED_VOLUME' in types:
        return 'volume'
    if 'TEX_IMAGE' in types and any(n.type=='BSDF_PRINCIPLED' and n.inputs['Alpha'].is_linked for n in nodes) and len(obj.data.polygons)<=16:
        return 'sheet'
    if 'BSDF_GLASS' in types or ('BSDF_GLOSSY' in types and 'BSDF_TRANSPARENT' in types):
        return 'crystal'
    # A flat, horizontal coated/transmitting plane is represented by an
    # editable native reflective surface, not an opaque giant rectangle.
    if len(obj.data.polygons)<=2 and obj.dimensions.z<.001 and obj.active_material:
        if get_socket(nodes,'BSDF_PRINCIPLED','Coat Weight',0) or get_socket(nodes,'BSDF_PRINCIPLED','Transmission Weight',0) or any('Translucency' in n.inputs for n in nodes):
            return 'mirror'
    return 'solid'


def volume_info(o,scale):
    from mathutils import Matrix,Vector
    change=Matrix(((1.,0.,0.),(0.,0.,1.),(0.,-1.,0.)))
    rotation=(change@o.matrix_world.to_quaternion().to_matrix()@change.transposed()).to_euler('ZYX')
    points=np.asarray(o.bound_box,dtype=float)
    center=o.matrix_world@Vector(points.mean(axis=0))
    sizes=(points.max(axis=0)-points.min(axis=0))*np.abs(np.array(o.matrix_world.to_scale()))*scale
    return dict(name=o.name,position=point(center*scale),extent=[float(abs(k)) for k in point(sizes)],
                rotation=[float(x*180/np.pi) for x in rotation])


def media_cards(objects,folder,output):
    # Only already packed, local images. Use Blender's own colour-managed PNG
    # writer to translate e.g. TIFF to a glTF-supported texture container.
    from io import BytesIO
    s=bpy.context.scene
    data=BytesIO()
    glb=dict(asset={'version':'2.0','generator':'Particle Model Studio / Media cards'},
             scenes=[{'nodes':[]}],scene=0,nodes=[],meshes=[],accessors=[],bufferViews=[],
             materials=[],images=[],textures=[])
    def block(buf):
        data.write(bytes(-data.tell()%4))
        glb['bufferViews'].append(dict(buffer=0,byteOffset=data.tell(),byteLength=len(buf)))
        data.write(buf)
        return len(glb['bufferViews'])-1
    def attr(x,typ,bounds=False):
        a=np.array(x,dtype='<f4')
        acc=dict(bufferView=block(a.tobytes()),componentType=5126,count=len(x),type=typ)
        if bounds:
            acc.update(min=a.min(axis=0).tolist(),max=a.max(axis=0).tolist())
        glb['accessors'].append(acc)
        return len(glb['accessors'])-1
    scale=s.unit_settings.scale_length or 1
    tmp=bpy.data.scenes.new('Texture transfer')
    settings=tmp.render.image_settings
    if hasattr(settings,'media_type'):
        settings.media_type='IMAGE'
    settings.file_format='PNG'
    settings.color_depth='8'
    settings.color_mode='RGBA'
    tmp.view_settings.view_transform='Standard'
    count=0
    for o in objects[:24]:
        mesh=o.data
        nodes=graph(o.active_material)
        im=next((n.image for n in nodes if n.type=='TEX_IMAGE' and n.image and n.image.packed_file),None)
        uv=mesh.uv_layers.active
        if not im or not uv or max(im.size)>8192:
            continue
        name=os.path.join(folder,'map%02d.png'%count)
        im.save_render(name,scene=tmp)
        with open(name,'rb')as f:
            blob=f.read(LIMIT)
        if len(blob)+data.tell()>LIMIT-65536:
            break
        glb['images'].append(dict(bufferView=block(blob),mimeType='image/png'))
        glb['textures'].append(dict(source=count))
        positions=[];coords=[]
        mesh.calc_loop_triangles()
        for tri in mesh.loop_triangles:
            for vi,li in zip(tri.vertices,tri.loops):
                positions.append(point((o.matrix_world@mesh.vertices[vi].co)*scale))
                v=uv.data[li].uv
                coords.append([float(v[0]),1-float(v[1])])
        attrs=dict(POSITION=attr(positions,'VEC3',True),TEXCOORD_0=attr(coords,'VEC2'))
        emit=float(get_socket(nodes,'BSDF_PRINCIPLED','Emission Strength',1))
        glb['materials'].append(dict(name='Medium %d'%count,doubleSided=True,alphaMode='BLEND',
            pbrMetallicRoughness=dict(baseColorTexture=dict(index=count),metallicFactor=0,roughnessFactor=1)))
        glb['nodes'].append(dict(name='Card_%d'%count,mesh=count,extras=dict(pmsMistEnergy=emit)))
        glb['meshes'].append(dict(primitives=[dict(attributes=attrs,material=count)]))
        glb['scenes'][0]['nodes'].append(count)
        count+=1
    bpy.data.scenes.remove(tmp)
    if not count:
        return 0
    data.write(bytes(-data.tell()%4))
    glb['buffers']=[dict(byteLength=data.tell())]
    text=json.dumps(glb,separators=(',',':'),allow_nan=False).encode()
    text+=b' '*(-len(text)%4)
    with open(output,'xb')as f:
        f.write(struct.pack('<4sIII4s',b'glTF',2,28+len(text)+data.tell(),len(text),b'JSON'))
        f.write(text)
        f.write(struct.pack('<I4s',data.tell(),b'BIN\0'))
        f.write(data.getvalue())
    return count


def grouped_objects(groups):
    volumes=[];mirrors=[]
    pending=[]
    sheets=[];extras=[]
    for info,items in groups:
        kind=role(items[0])
        if kind=='volume':
            volumes.extend(items)
        elif kind=='mirror':
            mirrors.extend(items)
        elif kind=='sheet':
            sheets.extend(items)
        elif kind=='solid' and info['triangles']<8000:
            extras.extend(items)
        else:
            pending.append((info['name'],kind,items))
    if extras:
        pending.append(('细部构件','solid',extras))
    return pending,sheets,volumes,mirrors


def scene_snapshot(groups,output):
    from mathutils import Vector
    s=bpy.context.scene
    scale=s.unit_settings.scale_length or 1
    folder=os.path.dirname(output)
    meta=dict(view=s.view_settings.view_transform,width=s.render.resolution_x,height=s.render.resolution_y,
              fps=s.render.fps,duration=(s.frame_end-s.frame_start+1)*s.render.fps_base/max(1,s.render.fps),
              frame=s.frame_current,lights=[],volumes=[],mirrors=[],groups=[],warnings=[])
    cam=s.camera
    if cam and cam.data.type=='PERSP':
        m=cam.matrix_world
        corners=cam.data.view_frame(scene=s)
        x=[p.x/-p.z for p in corners]
        y=[p.y/-p.z for p in corners]
        rotation=m.to_quaternion()
        meta['camera']=dict(position=point(m.translation*scale),direction=point(rotation@Vector((0,0,-1))),
            up=point(rotation@Vector((0,1,0))),shiftX=(min(x)+max(x))*.5/(max(x)-min(x)),
            shiftY=(min(y)+max(y))*.5/(max(y)-min(y)),fov=float(np.arctan((max(y)-min(y))*.5)*360/np.pi))
    background=[.05]*3
    if s.world:
        background=list(s.world.color)
        for node in s.world.node_tree.nodes if s.world.node_tree else []:
            if node.type=='BACKGROUND':
                background=[v*node.inputs['Strength'].default_value for v in node.inputs['Color'].default_value[:3]]
                break
    meta['world']=background
    for o in s.objects:
        if o.type!='LIGHT' or not o.visible_get() or o.hide_render:
            continue
        d=o.data
        m=o.matrix_world
        meta['lights'].append(dict(kind=d.type,name=o.name,color=list(d.color),energy=d.energy,position=point(m.translation*scale),
            direction=point(m.to_quaternion()@Vector((0,0,-1))),angle=getattr(d,'angle',0),size=getattr(d,'size',1),
            cone=getattr(d,'spot_size',0),penumbra=getattr(d,'spot_blend',0)))
    pending,sheets,volumes,mirrors=grouped_objects(groups)
    meta['volumes']=[volume_info(o,scale) for o in volumes]
    meta['mirrors']=[volume_info(o,scale) for o in mirrors]
    if len(pending)+bool(sheets)>16:
        raise ValueError('静态组过多，请分离主场景或使用分组导入。')
    for name,kind,items in pending:
        dest=os.path.join(folder,'asset%02d.glb'%len(meta['groups']))
        export(items,dest)
        meta['groups'].append(dict(name=name,kind=kind,objects=len(items),unshaded=all(not o.active_material for o in items)))
    if sheets:
        dest=os.path.join(folder,'asset%02d.glb'%len(meta['groups']))
        n=media_cards(sheets,folder,dest)
        if n:
            meta['groups'].append(dict(name='云雾切片',kind='sheet',objects=n))
        if n<len(sheets):
            meta['warnings'].append('部分透明片缺少内嵌贴图或超过纹理预算。')
    meta['warnings'].append('静态导入保留可见网格、分组与基础色；动画、任意着色节点和外部纹理不随同转换。')
    for im in bpy.data.images:
        if im.users and im.source=='FILE' and not im.packed_file and not os.path.isfile(bpy.path.abspath(im.filepath)):
            meta['warnings'].insert(0,'缺少贴图：'+im.name)
    with open(output,'x',encoding='utf8')as f:
        json.dump(meta,f,ensure_ascii=False,allow_nan=False,indent=2)


def main():
    output,*options=sys.argv[sys.argv.index('--')+1:]
    groups=families()
    if not options:
        if len(groups)>MAX_OBJECTS:
            raise ValueError('可见分组超出扫描预算。')
        with open(output,'x',encoding='utf8') as f:
            json.dump([info for info,parts in groups],f,ensure_ascii=False)
        return
    if options[0]=='--scene':
        scene_snapshot(groups,output)
        return
    key=options[0]
    chosen=[o for meta,parts in groups if key=='all' or key==meta['id'] for o in parts]
    export(chosen,output)


if __name__=='__main__':
    try:
        main()
    except ValueError as err:
        print('PMS_STATIC_ERROR:',err,flush=True)
        raise
