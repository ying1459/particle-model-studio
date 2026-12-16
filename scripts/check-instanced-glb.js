// Read-only verification for Particle Model Studio's float TRS + _COLOR_0
// streams. The standard validator does not inspect EXT_mesh_gpu_instancing.
// Usage: node scripts/check-instanced-glb.js path/to/model.glb [result.json]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkInstanceStreams(bytes,report){
  assert.equal(bytes.readUInt32LE(0),0x46546c67);
  assert.equal(bytes.readUInt32LE(4),2);
  assert.equal(bytes.readUInt32LE(8),bytes.length);
  assert.equal(bytes.readUInt32LE(16),0x4e4f534a);
  const base=28+bytes.readUInt32LE(12);
  const data=JSON.parse(bytes.toString('utf8',20,base-8));
  assert.equal(bytes.readUInt32LE(base-4),0x004e4942);
  assert.equal(bytes.readUInt32LE(base-8),bytes.length-base);
  const stats={nodes:0,instances:0,colored:0,cover:0,coverFaces:0,supports:0,maxRotationError:0};
  for(const node of data.nodes){
    const ext=node.extensions?.EXT_mesh_gpu_instancing;
    if(!ext)continue;
    const mesh=data.meshes[node.mesh],attributes=ext.attributes;
    assert(mesh?.primitives?.length);
    const count=data.accessors[attributes.TRANSLATION].count;
    assert(Number.isInteger(count)&&count>0);
    for(const key of ['TRANSLATION','ROTATION','SCALE','_COLOR_0']){
      if(key==='_COLOR_0'&&attributes[key]==null)continue;
      const a=data.accessors[attributes[key]],width=key==='ROTATION'?4:3;
      assert.equal(a.count,count);
      assert.equal(a.componentType,5126);
      assert.equal(a.type,'VEC'+width);
      const v=data.bufferViews[a.bufferView],stride=v.byteStride??4*width;
      assert.equal(v.buffer,0);
      const origin=v.byteOffset??0,offset=a.byteOffset??0;
      assert(origin>=0&&offset>=0&&stride>=4*width);
      assert(offset+stride*(count-1)+4*width<=v.byteLength);
      assert(origin+v.byteLength<=data.buffers[0].byteLength&&base+origin+v.byteLength<=bytes.length);
      for(let i=0;i<count;i++){
        let sq=0;
        const start=base+origin+offset+i*stride;
        for(let j=0;j<width;j++){
          const x=bytes.readFloatLE(start+4*j);
          assert(Number.isFinite(x));
          if(key==='SCALE')assert(x!==0,'singular instance');
          if(key==='_COLOR_0')assert(x>=0);
          sq+=x*x;
        }
        if(key==='ROTATION')stats.maxRotationError=Math.max(stats.maxRotationError,Math.abs(Math.sqrt(sq)-1));
      }
    }
    stats.nodes++; stats.instances+=count;
    if(attributes._COLOR_0!=null)stats.colored+=count;
    if(node.extras?.groundCover){
      // A tree has two meshes sharing its placement: trunk and crown.
      if(node.extras.coverKind==='trunk')stats.supports+=count;
      else stats.cover+=count;
      for(const p of mesh.primitives){
        assert.equal(p.mode??4,4);
        const n=data.accessors[p.indices??p.attributes.POSITION].count;
        assert.equal(n%3,0);stats.coverFaces+=n/3*count;
      }
    }
  }
  assert(stats.nodes>0&&data.extensionsUsed.includes('EXT_mesh_gpu_instancing'));
  assert(stats.maxRotationError<1e-4,'non-unit instance rotation');
  if(report){
    const terrain=report.terrain.filter(t=>report.mesh.objects.includes(t.id));
    assert.equal(report.mesh.bytes,bytes.length);
    assert.equal(stats.cover,terrain.reduce((s,t)=>s+t.placed,0));
    assert.equal(stats.coverFaces,terrain.reduce((s,t)=>s+t.faces-t.groundFaces,0));
  }
  return stats;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const report=process.argv[3]?JSON.parse(await readFile(process.argv[3],'utf8')):null;
  console.log(JSON.stringify(checkInstanceStreams(await readFile(process.argv[2]),report),null,2));
}
