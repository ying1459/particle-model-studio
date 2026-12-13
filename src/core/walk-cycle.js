// Local coordinates: +X forward, +Y up. Distance is cumulative horizontal
// travel, not a render clock. Retiming a shot therefore retimes the footfalls.
const TAU=Math.PI*2, contact=.605, sole=.069, heel=-.068, toe=.171;
const upper=.449, lower=.426;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function smooth(t){t=clamp(t,0,1);return t*t*(3-2*t);}
function foot(phase,cycle,activity) {
  const stance=phase<contact;
  const swing=clamp((phase-contact)/(1-contact),0,1);
  const ankleStart=cycle*.274;
  // Linear plant; cubic recovery keeps the heel velocity continuous at contact.
  const pad=ankleStart-phase*cycle+cycle*smooth(swing);
  const roll=stance ?
    .135*(1-smooth(phase/.098))-.45*smooth((phase-.48)/.125) :
    -.45-.115*Math.sin(Math.PI*swing)+.585*smooth((swing-.18)/.69);
  const angle=roll*activity;
  const pivot=angle>0?heel:toe;
  const clearance=stance ? 0 : Math.sin(Math.PI*swing)**2*.048*activity;
  const x=pad*activity+pivot*(1-Math.cos(angle))-sole*Math.sin(angle);
  const y=sole*Math.cos(angle)-pivot*Math.sin(angle)+clearance;
  return { phase,stance,angle,x,y,pivot,clearance };
}
export function gaitWeight(time,duration,motion) {
  if(!motion)return 1;
  const ramp=Math.min(.19,(motion.end-motion.start)*.24);
  const feather=motion.ease==='smooth';
  const start=motion.start>0||feather?smooth((time-motion.start)/ramp):1;
  const end=motion.end<duration||feather?smooth((motion.end-time)/ramp):1;
  return start*end;
}

export function walkPose(distance, speed=1, variant=0, stride=0, weight=1) {
  const cycle=clamp(stride || (variant ? 1.141 : 1.224),.56,1.36);
  // A shorter stride at low speed must also shorten the travelled distance per
  // phase, otherwise the supposedly planted foot slides across the ground.
  const scale=clamp(Math.abs(speed)*2.3,0,1);
  const activity=scale*clamp(weight,0,1);
  const phase=((distance/(cycle*Math.max(scale,1e-8))+(variant?.307:0))%1+1)%1;
  const a=phase*TAU;
  const feet=[foot(phase,cycle,activity),foot((phase+.5)%1,cycle,activity)];
  // The pelvis must remain within reach of both planted feet at every sample.
  // Solve the support height before the knees, not by stretching a shin.
  const hips=Math.min(.924-.021*Math.cos(2*a-.43)*activity,...feet.map(f=>
    f.y+Math.sqrt(Math.max(.001,(upper+lower-.003)**2-f.x**2))));
  const legs=feet.map((f,i)=>{
    const dx=f.x,dy=f.y-hips,r=Math.hypot(dx,dy);
    const k=(upper**2-lower**2+r*r)/(2*r);
    const h=Math.sqrt(Math.max(0,upper**2-k*k));
    const kneeX=(dx*k-dy*h)/r, kneeY=hips+(dy*k+dx*h)/r;
    return { ...f,side:i?1:-1, kneeX,kneeY };
  });
  return {legs,phase,hips,activity,
    sway:.023*Math.sin(a-.22)*activity,
    twist:Math.cos(a-.25)*.112*activity,
    inclination:-.026-.018*activity-.009*Math.cos(2*a+.51)*activity};
}
