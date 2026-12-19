import {Vector3} from 'three';
import {createPoseSolver} from './mmd-pose.js';
import {protectArms} from './rig-contact.js';

// Contacts can choose a different closest feature either side of a
// centreline. Filter only the proposed *offset*, not the user's keyframes.
// Symmetric time support adds no lag. Seeking backwards is stateless.
export function armClearance(model,clip,plan){
  if(!clip||!plan||plan.arms.length!==2)return null;
  const rate=30,count=Math.ceil(Math.min(120,clip.duration)*rate)+1;
  if(count<2||count>3601||!Number.isInteger(count))return null;
  const base=createPoseSolver(model,clip),raw=new Float32Array(count*12);
  const data=new Float32Array(count*12),d=new Vector3();
  const weights=[1,4,7,4,1];
  for(let i=0;i<count;i++){
    base.sample(i/rate);
    protectArms(plan,base,(l,hand,elbow)=>{
      const at=i*12+(l===plan.arms[0]?0:6);
      d.subVectors(hand,base.position[l.end]).toArray(raw,at);
      d.subVectors(elbow,base.position[l.mid]).toArray(raw,at+3);
    });
  }
  for(let i=0;i<count;i++)for(let k=0;k<12;k++){
    let sum=0;
    for(let j=-2;j<=2;j++)sum+=weights[j+2]*raw[12*Math.min(count-1,Math.max(0,i+j))+k];
    data[i*12+k]=sum/17;
  }
  return {rate,count,data};
}
