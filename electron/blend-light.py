"""Optional camera-space lighting bake for a static, imported scene.
No modification of the .blend. Run in a separate factory Blender process.
The two layers store scene-linear HDR radiance and first-hit distances, not
display images. The back layer hides the subject only from camera rays.
"""
import bpy
import json
import math
import numpy as np
import os
import runpy
import struct
import sys
import zlib
from mathutils import Vector,Quaternion


def read_scanlines(filename, width, height):
    """Read the uncompressed, single-part float scanlines written by this job.
    No third-party EXR build or a system Python is needed on a user's machine.
    """
    def cstring(f):
        value=bytearray()
        for i in range(512):
            b=f.read(1)
            if b==b'\x00':
                return value.decode('utf-8')
            if not b:
                break
            value+=b
        raise ValueError('Invalid EXR string')

    with open(filename,'rb') as f:
        magic,flags=struct.unpack('<II',f.read(8))
        if magic!=20000630 or flags&0x1a00:
            raise ValueError('Expected a scanline EXR, flags '+str(flags))
        attrs={}
        while True:
            name=cstring(f)
            if not name:
                break
            cstring(f)
            length=struct.unpack('<I',f.read(4))[0]
            if length>16777216:
                raise ValueError('EXR header too long')
            attrs[name]=f.read(length)
        if attrs['compression']!=b'\x00' or struct.unpack('<iiii',attrs['dataWindow'])!=(0,0,width-1,height-1):
            raise ValueError('Unexpected EXR window/compression')
        from io import BytesIO
        stream=BytesIO(attrs['channels'])
        offset=0
        data={}
        labels=[]
        while True:
            key=cstring(stream)
            if not key:
                break
            labels.append(key)
            dtype,_,sx,sy=struct.unpack('<iB3xii',stream.read(16))
            if dtype not in (0,1,2) or sx!=1 or sy!=1:
                raise ValueError('Unexpected EXR channel')
            kind=['<u4','<f2','<f4'][dtype]
            for k,suffix in enumerate(('Combined.R','Combined.G','Combined.B','Depth.Z')):
                if key.endswith(suffix):
                    data[k]=(kind,offset)
            offset+=np.dtype(kind).itemsize*width
        print('EXR channels',labels[:16],flush=True)
        if len(data)!=4:
            raise ValueError('Expected Combined RGB and Depth Z')
        pointers=np.frombuffer(f.read(height*8),dtype='<u8')
        image=np.empty((height,width,4),dtype='<f4')
        for pointer in pointers:
            f.seek(int(pointer))
            y,count=struct.unpack('<ii',f.read(8))
            if not 0<=y<height or count!=offset:
                raise ValueError('Invalid EXR scanline')
            row=f.read(count)
            for k,(kind,start) in data.items():
                # WebGL data texture starts on the bottom-left.
                image[height-1-y,:,k]=np.frombuffer(row,dtype=kind,count=width,offset=start)
    return image


def device(scene):
    prefs=bpy.context.preferences.addons['cycles'].preferences
    for backend in ('OPTIX','CUDA','HIP','METAL','ONEAPI'):
        try:
            prefs.compute_device_type=backend
            prefs.refresh_devices()
            for dev in prefs.devices:
                dev.use=dev.type==backend
            if any(d.use for d in prefs.devices):
                scene.cycles.device='GPU'
                return backend
        except (ValueError,TypeError,RuntimeError):
            continue
    scene.cycles.device='CPU'
    return 'CPU'


def configure(scene,options):
    r=scene.render
    camera=scene.camera
    if not camera or camera.data.type!='PERSP':
        raise ValueError('A perspective camera is required')
    width,height=options['width'],options['height']
    if not (128<=width<=3840 and 128<=height<=2160 and width*height<=3840*2160):
        raise ValueError('Invalid cache resolution')
    r.resolution_x=width
    r.resolution_y=height
    r.resolution_percentage=100
    r.pixel_aspect_x=r.pixel_aspect_y=1.
    scene.render.engine='CYCLES'
    r.use_compositing=False
    r.use_sequencer=False
    r.use_border=False
    r.use_stamp=False
    r.use_persistent_data=True
    r.use_multiview=False
    r.use_motion_blur=False
    r.film_transparent=False
    r.use_file_extension=True
    layer=bpy.context.view_layer
    for other in scene.view_layers:
        other.use=other==layer
    layer.use_pass_z=True
    layer.use_pass_combined=True
    for attr in ('use_pass_normal','use_pass_position','use_pass_diffuse_color','use_pass_vector'):
        if hasattr(layer,attr):
            setattr(layer,attr,False)
    if hasattr(r.image_settings,'media_type'):
        r.image_settings.media_type='MULTI_LAYER_IMAGE'
    r.image_settings.file_format='OPEN_EXR_MULTILAYER'
    r.image_settings.color_depth='32'
    r.image_settings.exr_codec='NONE'
    r.image_settings.color_mode='RGBA'
    scene.cycles.samples=max(1,min(4096,int(options['samples'])))
    scene.cycles.use_denoising=True
    scene.cycles.use_adaptive_sampling=True
    scene.cycles.adaptive_threshold=min(.02,1./max(1,scene.cycles.samples)**.82)
    scene.cycles.time_limit=0
    view=options.get('view')
    if view:
        units=scene.unit_settings.scale_length or 1.
        def world(xyz):
            return Vector((xyz[0],-xyz[2],xyz[1]))/units
        # An isolated perspective camera avoids source camera drivers and shake.
        data=bpy.data.cameras.new('Light atlas lens')
        camera=bpy.data.objects.new('Light atlas lens',data)
        scene.collection.objects.link(camera)
        camera.location=world(view['position'])
        camera.rotation_mode='QUATERNION'
        direction=world(view['target'])-camera.location
        camera.rotation_quaternion=direction.to_track_quat('-Z','Y')@Quaternion((0,0,1),math.radians(view['roll']))
        data.sensor_fit='HORIZONTAL'
        data.lens=data.sensor_width*height/width/(2*math.tan(math.radians(view['fov'])*.5))
        data.shift_x=view['shiftX']
        data.shift_y=view['shiftY']*height/width
        data.clip_start=.01/units
        data.clip_end=5000/units
        scene.camera=camera
    return device(scene)


def transfer_curve(scene,folder):
    # Measure the source file's own exposure, look and neutral display curve.
    values=np.exp2(np.linspace(-18.,12.,1024,dtype=np.float32))
    rgb=np.ones((1024,4),dtype=np.float32)
    rgb[:,:3]=values[:,None]
    probe=bpy.data.images.new('Neutral radiometry',width=1024,height=1,float_buffer=True)
    probe.pixels.foreach_set(rgb.ravel())
    settings=scene.render.image_settings
    if hasattr(settings,'media_type'):
        settings.media_type='IMAGE'
    settings.file_format='PNG'
    settings.color_mode='RGB'
    settings.color_depth='16'
    scene.render.dither_intensity=0.
    path=os.path.join(folder,'transfer.png')
    probe.save_render(path,scene=scene)
    raw=bpy.data.images.load(path,check_existing=False)
    raw.colorspace_settings.name='Non-Color'
    raw.pixels.foreach_get(rgb.ravel())
    return np.rint(np.clip(rgb[:,1],0.,1.)*65535.).astype(int).tolist()


def bake(folder):
    helpers=runpy.run_path(os.path.join(os.path.dirname(__file__),'blend-static.py'))
    with open(os.path.join(folder,'view.json'),encoding='utf8') as f:
        cfg=json.load(f)
    groups=helpers['grouped_objects'](helpers['families']())[0]
    group=cfg['group']
    if not 0<=group<len(groups) or groups[group][1] not in ('solid','crystal'):
        raise ValueError('Select a solid mesh group from the imported scene')
    name,kind,actors=groups[group]
    print('Source',name,len(actors),'objects',flush=True)
    if cfg.get('match') and name[:76]!=cfg['match']:
        raise ValueError('Source mesh group changed; re-import the scene')
    if cfg.get('signature'):
        import hashlib
        verification=os.path.join(folder,'mesh-check.glb')
        helpers['export'](actors,verification)
        with open(verification,'rb') as f:
            if hashlib.sha256(f.read()).hexdigest()!=cfg['signature']:
                raise ValueError('Source mesh differs from the imported group')
    s=bpy.context.scene
    scale=s.unit_settings.scale_length or 1.
    meta=dict(engine='CYCLES',backend=configure(s,cfg),frame=s.frame_current,transform=s.view_settings.view_transform,
              width=cfg['width'],height=cfg['height'],samples=s.cycles.samples,objects=len(actors))
    print('Lighting',meta,flush=True)
    for label in ('surface','behind'):
        if label=='behind':
            for item in actors:
                item.visible_camera=False
        path=os.path.join(folder,label+'.exr')
        s.render.filepath=path
        bpy.ops.render.render(write_still=True)
        layer=read_scanlines(path,cfg['width'],cfg['height'])
        layer[:,:,3]*=scale
        np.nan_to_num(layer,copy=False,nan=0.,posinf=65504.,neginf=0.)
        np.clip(layer,0.,65504.,out=layer)
        # Half float, byte-shuffled into eight planes for better compression.
        raw=layer.astype('<f2').view('u1').reshape(-1,8).T.copy()
        with open(os.path.join(folder,label+'.bin'),'xb') as f:
            f.write(zlib.compress(raw.tobytes(),5))
        del layer,raw
    meta['transfer']=transfer_curve(s,folder)
    with open(os.path.join(folder,'light.json'),'x',encoding='utf8') as f:
        json.dump(meta,f,ensure_ascii=False)


if __name__=='__main__':
    bake(sys.argv[-1])
