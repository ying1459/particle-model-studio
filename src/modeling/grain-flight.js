import { EMISSION_HZ,EMISSION_TICKS } from '../core/grain-history.js';
import { sampleWind } from './wind-volume.js';

// Lagrangian transport. Re-integrating a short life from its recorded birth
// keeps the CPU/GPU boundary tiny and makes scrubbing identical to playback.
// A moving pointer sheds particles, it never repositions existing particles.
export const grainFlight=sampleWind+`
uniform highp sampler2D uHistory;
uniform vec3 uFlight;
const float historyLength=${EMISSION_TICKS.toFixed(1)};
int birthSlot(float born){
  return int(mod(floor(born*${EMISSION_HZ.toFixed(1)}),historyLength));
}
bool originAt(int i,vec4 site,vec3 home,out vec4 hit,out vec4 launch){
  vec3 d=(home-site.xyz)/uContactBody.x;
  vec3 e=d+(uContactBody.y-1.)*dot(d,uContactAxis)*uContactAxis;
  float weight=site.w*max(0.,1.-dot(e,e));
  if(weight<.018)return false;
  hit=vec4(d,weight);
  launch=texelFetch(uHistory,ivec2(i,1),0);
  return true;
}

// A puff sheds a counterflow on its two flanks. These are air velocities,
// not displacements: where they meet a cross-draft a real stagnation point
// can form, then release. No particle is locked to a rotating pattern.
vec2 shearLayer(vec2 d,float radius){
  float q=dot(d,d)/(radius*radius);
  return vec2(-d.y,d.x)*exp(-q);
}
vec3 advect(vec3 start,vec3 from,vec3 initial,float age,float life,float rate,float born,float drag,float spread,vec2 up,float fall){
  vec3 p=vec3(0.),velocity=initial;
  float remaining=age;
  float stepSize=life/18.;
  float elapsed=0.;
  float spin=uContactFlow.y;
  float strength=uContactGrain.z;
  // Two pieces of the same eave share a current, but different depth
  // and height bands peel into different parts of the eddy.
  float gustPhase=dot(start-from,vec3(.71,-.22,.38))+dot(from,vec3(.13,.54,.72));
  for(int j=0;j<18;j++){
    if(remaining<=.00001)break;
    float dt=min(remaining,stepSize);
    // Evaluate the entire cell at a fixed midpoint and use the exact
    // drag solution for any fractional tail. The position AND velocity
    // match on both sides of a cell boundary, including shutter samples.
    float clock=(born+elapsed+.5*stepSize)*(.46+.45*uContactFlow.w);
    vec3 pos=start+p+.5*stepSize*velocity;
    // Two octaves travel at different phase velocities. Vorticity is
    // derived from a periodic curl field, not rotations around fixed hubs.
    vec3 weather=windAt(.88*pos+vec3(-.25,.108,.17)*clock).xyz;
    vec3 detail=windAt(pos*2.54+vec3(-.5,-.08,.26)*clock+6.5).xyz;
    vec3 gust=(weather*.92+detail*.35)*strength;
    vec3 local=pos-start+from;
    vec2 at=local.xy;
    float phase=clock*.79+gustPhase;
    float swing=sin(phase);
    float pulse=sin(phase*1.26+.32*at.x);
    at.y+=.22*local.z*pulse;
    float travel=elapsed/life;
    float loss=smoothstep(.08,.78,travel);
    float core=1.13+.47*swing+.36*travel;
    vec2 a=vec2(core+.24*pulse,.35+.42*cos(1.18*phase));
    vec2 b=vec2(1.34-.37*pulse,-.46+.38*swing);
    vec2 roll=(2.14+.9*swing+spin)*shearLayer(at-a,.73)
             -(1.92-.77*swing-spin)*shearLayer(at-b,.75);
    // Buoyancy stays vertical even when the prevailing wind blows left.
    // At the edge of a puff, the cross-current overtakes the slowing jet.
    vec3 breeze=vec3(.97-.58*loss+.18*pulse,.215*swing,.17-.1*loss);
    breeze+=gust*vec3(.63,.73,.54)*spread;
    breeze.xy-=(.56+.16*loss)*strength*roll*spread;
    breeze.xy+=up*(uContactFlow.z-fall*(.18+travel));
    // Integrate linear drag with the local air velocity held constant
    // over the step. A heavier fleck retains its launch velocity longer.
    vec3 air=breeze*rate*inversesqrt(.81+.23*dot(breeze,breeze));
    float decay=exp(-dt*drag);
    p+=air*dt+(velocity-air)*((1.-decay)/drag);
    velocity=air+(velocity-air)*decay;
    remaining-=dt;elapsed+=dt;
  }
  return p;
}
`;
