// Compatibility drawings for earlier project files. They emit elementary
// solids into either the old single-mesh renderer or the native part editor.
// Their dimensions are not defaults for new scenes or generic construction.
import {seedSequence} from '../core/modeling-recipe.js';
const turn=Math.PI*2;
const wood='#493632',metal='#323441',dark='#201f2a';

function deck(o,kit,tint) {
  const {box,rod} = kit;
  const length=o.shape, half=length/2, plankCount=Math.round(length/.237);
  const rand=seedSequence(428);
  for (let i=0;i<plankCount;i++) {
    const x=-half+length*(i+.5)/plankCount;
    box([length/plankCount-.006,.102,2.35],[x,-.052-rand()*.003,0],tint(o.color,.65+rand()*.64));
    if (i%2===0) for (const z of [-.9,.9]) box([.017,.005,.014],[x,.0008,z],metal);
  }
  for (const z of [-1.015,1.015]) {
    box([length,.24,.16],[0,-.2,z],wood);
    box([length,.085,.06],[0,-.34,z],dark);
  }
  const bays=Math.ceil(length/2.6), w=length/bays;
  for(let i=0; i<=bays;i++) {
    const x=-half+w*i;
    box([.24,.18,2.5],[x,-.37,0],wood);
    for (const z of [-1,1]) {
      box([.175,1.36,.18],[x,-1.05,z],tint(wood,.8));
      box([.195,.065,.2],[x,-.56,z],metal);
      if(i>0) box([.085,1.19,.09],[x-.42,-.76,z],'#533f39',[0,0,.8]);
      if(i<bays) box([.085,1.19,.09],[x+.42,-.76,z],wood,[0,0,-.8]);
    }
    if (!o.variant) {
      rod([x,0,-1.05],[x,1.05,-1.05],.029,metal);
      box([.1,.04,.1],[x,.02,-1.05],metal);
    }
  }
  if (!o.variant) for(const y of [.28,.52,.76,1.05]) {
    rod([-half,y,-1.05],[half,y,-1.05],y>1?.037:.008,y>1?'#70513a':metal);
  }

}

function cycle(o,kit) {
  const {ring,rod,orb,tube,box}=kit;
  const r=o.shape, c=o.color, hub='#7a7474';
  for (const x of [-.557,.557]) {
    const center = [x,r,0];
    ring(center,r-.021,.021,dark);
    ring(center,r-.05,.008,hub);
    for(let i=0;i<20;i++){
      const a=i*turn/20;
      rod(center,[x+(r-.052)*Math.cos(a),r+(r-.052)*Math.sin(a),0],.0028,hub,.0028,4);
    }
    rod([x,r,-.04],[x,r,.04],.021,hub);
  }
  const crank=[-.116,r-.052,0], seat=[-.226,r+.425,0], head=[.312,r+.438,0], low=[.356,r+.293,0];
  rod([-.557,r,0],seat,.011,c);rod([-.557,r,0],crank,.012,c);rod(seat,head,.02,c);
  rod(crank,low,.022,c);rod(crank,seat,.021,c);rod(head,low,.023,c);
  for(const z of [-.022,.022])rod(low,[.557,r,z],.014,c);
  rod(seat,[-.255,r+.561,0],.015,hub);
  orb([.126,.026,.041],[-.244,r+.553,0],dark);
  rod(head,[.291,r+.59,0],.014,hub);
  tube([[.34,r+.552,-.242],[.428,r+.59,-.15],[.308,r+.593,0],[.428,r+.59,.15],[.34,r+.552,.242]],.013,hub);
  ring(crank,.088,.01,metal);
  for(const side of [-1,1]){
    rod(crank,[.014*side-.116,r-.052+.163*side,.058*side],.012,metal);
    box([.079,.019,.09],[.014*side-.116,r-.052+.163*side,.058*side],dark);
  }
  for (const side of [-1,1]) {
    const z=side*.037;
    tube([[-.74,r+.39,z],[-.561,r+.399,z],[-.304,r+.387,z]],.009,metal);
    rod([-.557,r,z],[-.7,r+.391,z],.006,hub);
    rod([-.557,r,z],[-.414,r+.392,z],.006,hub);
    rod([-.304,r+.387,z],[-.226,r+.393,0],.007,hub);
  }
  for (const x of [-.731,-.62,-.456,-.311])rod([x,r+.39,-.037],[x,r+.39,.037],.006,metal);
  for(const sign of [-1,1])rod([-.557,r+.036*sign,.031],[crank[0],crank[1]+.083*sign,.03],.004,hub);

}

function building(o,kit){
  const p=o.shape,c=o.color;
    kit.box([3.6,2.4,2.45],[0,1.2,0],c);
    for (const sign of [-1,1]) {
      kit.box([4,.13,Math.hypot(1.5,p)],[0,2.4+p*.5,sign*.74],wood,[sign*Math.atan2(p,1.5),0,0]);
      kit.box([.63,.8,.06],[sign*1.06,1.34,1.24],'#698897');
      kit.box([.05,.81,.08],[sign*1.06,1.34,1.25],wood);
    }
    kit.box([.74,1.76,.05],[0,.88,1.247],wood);
  }

export const drawings=Object.freeze({
  pier:{build:deck,name:'Deck · timber',material:{roughness:.73}},
  bicycle:{build:cycle,name:'Bicycle',material:{metalness:.3}},
  house:{build:building}
});
