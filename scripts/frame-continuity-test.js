import assert from 'node:assert/strict';
import test from 'node:test';
import { frameContinuity } from '../src/core/frame-continuity.js';

test('film monitor locates near-static runs, black frames and isolated flashes without writing to the input',()=>{
  const check=frameContinuity(192,128,24);
  const data=new Uint8Array(192*128*4);
  for(const v of [100,100,100,100,100,100,100,100,100,100,255,100,0]){
    data.fill(v);const before=data.slice();
    check.push(data);assert.deepEqual(data,before);
  }
  const stats=check.summary();
  assert.equal(stats.frames,13);assert.equal(stats.firstWhite,11);assert.equal(stats.firstBlack,13);
  assert.equal(stats.flashFrame,11);
  assert.deepEqual(stats.longestHold,{start:1,end:10,seconds:.375});
  assert.throws(()=>check.push(new Uint8Array(4)));
});

test('block alignment distinguishes translated edges from an exposure jump at odd dimensions',()=>{
  const w=197,h=97,check=frameContinuity(w,h,25,{channels:1,bottomUp:false});
  function field(t,k=0){
    const gray=new Uint8Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const u=x-t;
      gray[y*w+x]=30+Math.round(77+31*Math.cos(.34*y-.21*u)+40*Math.sin(.618*u))+k;
    }
    return gray;
  }
  check.push(field(0));
  const move=check.push(field(4)),jump=check.push(field(4,68));
  assert(move.change>21&&move.residual<.01);assert(jump.residual>37);
  assert.equal(check.summary().residual.frame,3);
  assert(check.regions().every(e=>e.uv.every(x=>x>0&&x<1)));
});
