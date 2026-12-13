// Buoyant draft and moving counter-rotating eddies. A local velocity force,
// not a trajectory: the same field acts on every particle in a neighborhood.
// The pressure-projected volume can then exchange momentum with the plume.
export const CONVECTION_GLSL = `
  uniform vec4 uDraft; // terminal rise, crosswind, sway, vortex speed
  uniform vec3 uPlume; // transition height, vortex radius, pulse depth
  uniform float uDiffusion;

  vec3 convectionVelocity(vec3 p, vec3 origin, float t, float age) {
    float rise = uDraft.x;
    float h = max(0.0,p.y);
    float width = uPlume.y;
    float roll = smoothstep(0.17*uPlume.x, uPlume.x+0.94, h);
    float high = smoothstep(uPlume.x, uPlume.x+2.6,h);
    float phase = t - h / max(0.94*rise,0.01);
    float heat = 1.0 + uPlume.z * (0.71*sin(2.63*phase) + 0.34*cos(4.7*phase+0.2));
    float breeze = 0.81*sin(0.96*t-1.14*h) + 0.54*sin(2.1*t+0.77*h+0.8)
                 + 0.23*cos(3.4*t-2.87*h);
    vec3 air = vec3(
      (uDraft.y + breeze*uDraft.z)*(0.19+0.65*roll) + 0.024*cos(5.18*t),
      rise*heat*(1.14-0.32*high),
      uDraft.z*(0.11+0.63*roll)*sin(1.46*t-h*1.8)
    );
    // A hot, fast core and cooler outer layers entrain air at different
    // rates. Preserve a continuous coordinate across the source so that the
    // resulting shear stretches into translucent folds instead of white noise.
    vec2 layer = origin.xz / (0.018+length(origin.xz));
    float birth = t-age;
    float pitch = 0.94*sin(1.37*birth) + 0.51*cos(2.72*birth+0.4);
    float shear = 1.26*layer.y + 0.38*layer.x;
    float dispersion = smoothstep(0.03,0.86*uPlume.x+0.25,h);
    float ribbon = shear * 2.1 + pitch + h*1.36;
    float loft = (0.3-dot(layer,layer)) * 1.85 + 0.32*sin(ribbon);
    air += uDiffusion * dispersion * vec3(
      shear + 0.57*sin(ribbon) + layer.x*0.16 + 0.18*cos(6.8*shear+2.6*birth),
      loft - 0.14*high,
      0.59*layer.x + 0.64*cos(ribbon)
    );
    // Vortex cores rise slower than the hot gas. The moving shear layer
    // folds into sheets as the stream passes them.
    float ascent = max(0.01,0.63*rise);
    float period = 1.84;
    float nearest = floor((t - h/ascent)/period+0.5);
    for (int i=-1;i<=1;i++) {
      float id = nearest+float(i);
      float age = t-id*period;
      float turn = cos(3.14159*id);
      float y = ascent*age;
      float radius = width*(0.57+0.54*high+0.11*cos(id*5.2));
      vec3 center = vec3(
        radius*(0.52*turn+0.61*sin(id*2.22+age*0.93))+uDraft.y*age,
        y, 0.53*radius*cos(id*4.37+0.64*age)
      );
      vec3 axis = normalize(vec3(0.61*sin(4.79*id+0.3*age), 0.3*cos(id*3.78), turn));
      vec3 r = (p-center)/radius;
      float mask = exp(-dot(r,r)*0.98);
      air += cross(axis,r) * (uDraft.w*2.36*mask*roll);
    }
    // Smaller fluctuations are correlated in space. Depth-dependent drift
    // turns the rising filament into several translucent strands.
    vec3 q = vec3(p.x,h-ascent*t,p.z) * (2.8/width) + vec3(0.42,-0.35,0.69)*t;
    air += (sin(q.yzx+0.59*q.zxy) + 0.51*cos(1.96*q.zxy-q.yzx)
          + 0.22*sin(3.47*q.yzx+1.61*q.zxy)) * (0.239*uDraft.w*roll);
    air.xz += vec2(-p.z,p.x) * (0.55*sin(2.6*phase)*exp(-h));
    return air;
  }
`;
