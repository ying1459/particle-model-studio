import { COURSE_FIELDS } from './cladding.js';
import { LAND_FIELDS, PAD_FIELDS, PATH_FIELDS, COVER_FIELDS, GROWTH_FIELDS, LEAF_FORMS, ZONE_FIELDS, GROWTH, LAND_LIMITS } from './landform.js';
import { CURVE_LIMIT } from './shot-curves.js';
import { WORLD_FIELDS, WORLD_COLORS, WORLD_TOGGLES, SKY_TYPES, WORLD_SURFACES } from './world-layers.js';
import { ALIGNMENT } from './placement.js';
import { DRAFT_TOOLS, WORKPLANES } from './draft-tools.js';
import { CURVE_FIELDS, MODEL_PRESETS, MODEL_TYPES, MODEL_LIMIT, ENV_FIELDS, SHOT_FIELDS, STAGE_FIELDS, MODEL_FINISHES, SKIES, STAGE_LOOKS, HORIZONS } from './modeling-recipe.js';

import { VOLUME_FIELDS, VOLUME_LIMIT, AIR_FIELDS, SCULPT_FIELDS, SCULPT_STYLES, SCULPT_COLORS, TOUCH_FIELDS, TOUCH_MOTIONS, TOUCH_COLORS, TRACK_LIMIT } from './surface-response.js';
import { LENS_FIELDS, PATTERNS, MATERIAL_FIELDS, STUDIO_PIPELINES } from './scene-look.js';
import { STATIC_TYPES, SCATTER_FIELDS, COLLIDERS, ANCHORS, SIM_FIELDS, SURFACE_FIELDS, COMPONENT_LIMIT, FORM_LIMITS } from './form-tools.js';
import { LINK_FIELD } from './assembly-kit.js';

// The same discoverable contract is used by the desktop bridge, CLI and MCP.
const number = (minimum, maximum) => ({ type: 'number', minimum, maximum });
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const string = { type: 'string', minLength: 1, maxLength: 4096 };
const boolean = { type: 'boolean' };
const vector = { type: 'array', items: number(-10000, 10000), minItems: 3, maxItems: 3 };
const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const style = { type: 'string', enum: ['fluid-ribbon', 'weathered-dust', 'energy-burst'] };
const optionProperties = {
  particleCount: integer(1, 1000000), particleizeProgress: number(0, 1),
  dissolve: number(0, 1), growth: number(0, 1), spread: number(0, 4), speed: number(0, 3),
  flowCharacter: number(0, 1), flowStyle: style,
  flowDirectionPreset: { type: 'string', enum: ['auto', 'left', 'right', 'up', 'down', 'forward', 'backward', 'custom'] },
  pointSize: number(0.1, 20), edgeFeather: number(0, 1), sizeRandom: number(0, 1),
  glowRadius: number(0, 1400), glowExposure: number(0, 10),
  noise: number(0, 3), noiseScale: number(0.15, 8), swirl: number(-3, 3),
  dissolveSpread: number(0, 6), dissolveEdgeWidth: number(0.02, 0.6),
  dissolveTurbulence: number(0, 4), dissolveCurl: number(0, 4), dissolveMist: number(0, 1),
  dissolveDirectionX: number(-2, 2), dissolveDirectionY: number(-2, 2), dissolveDirectionZ: number(-2, 2),
  dissolveLift: number(-3, 3), filamentLength: number(0, 4), filamentCurl: number(0, 3),
  organicFlow: number(0, 1), edgeBreak: number(0, 1), modelVisibility: number(0, 1),
  colorA: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  colorB: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  useTexture: boolean, autoRotate: boolean
};

const array=(items,minItems,maxItems)=>({type:'array',items,minItems,maxItems});
const choice=values=>({ type:'string',enum:values });
const subjectId={type:'string',pattern:'^[a-zA-Z0-9_-]{1,80}$'};
const xyz=array(number(-500,500),3,3);
const sceneFrame=integer(1,7200);
const quality=choice(['standard','fine','cinema']);
const movement=object({track:{type:'string',maxLength:80},enabled:boolean,to:xyz,start:number(0,120),end:number(.001,120),spin:number(-3600,3600),
  bend:number(-100,100),face:boolean,roll:boolean,ease:choice(['linear','smooth','gravity'])});
const camera=object({
  follow:{type:'string',maxLength:80},ease:choice(['linear','smooth','spline']),
  keys:array(object({time:number(0,120),position:xyz,target:xyz,fov:number(8,100)},['time','position','target']),0,48)
});
const sceneSettings=object({
  ...Object.fromEntries(Object.entries({...ENV_FIELDS,...SHOT_FIELDS,...STAGE_FIELDS,...LENS_FIELDS,...AIR_FIELDS}).map(([key,[,min,max,step]])=>[key,
    step===1?integer(min,max):number(min,max)])),
  aimHeight:number(-500,500),environment:boolean,probe:xyz,pipeline:choice(Object.keys(STUDIO_PIPELINES)),horizon:choice(Object.keys(HORIZONS)),floor:boolean,atmosphere:choice(Object.keys(SKIES)),backdrop:optionProperties.colorA,width:integer(128,3840),height:integer(128,2160),fps:integer(1,60),duration:number(.25,120),quality,hardware:boolean,videoDetail:boolean
});
const numericFields=specs=>Object.fromEntries(Object.entries(specs).map(([key,[,min,max,step]])=>[key,step===1?integer(min,max):number(min,max)]));
const azimuth=choice(['x','y','z']);
const repeat=array(object({
  count:integer(1,FORM_LIMITS.copies),space:choice(['local','assembly']),step:xyz,pivot:xyz,angle:number(-360,360),axis:azimuth
},['count']),0,2);
const keyValue=object({key:subjectId,value:number(-10000,10000)},['key','value']);
const sim=object({...numericFields(SIM_FIELDS),pin:choice(Object.keys(ANCHORS)),solver:choice(['xpbd','nedo']),
  pins:array(array(number(0,1),2,2),1,64),
  handles:array(object({target:subjectId,u:number(0,1),v:number(0,1),radius:number(0,.5)},['target','u','v']),0,12),
  wind:array(number(-30,30),3,3),self:boolean});
const surface=object({...numericFields(SURFACE_FIELDS),impulses:array(object({
  time:number(0,120),x:number(-50,50),z:number(-50,50),strength:number(0,3)
},['x','z','time']),0,24)});
const graphic=object({
  enabled:boolean,caption:{type:'string',maxLength:80},ink:optionProperties.colorA,paper:optionProperties.colorA,
  aspect:number(.1,10),plane:choice(['xy','xz','zy']),textSize:number(.025,1),textY:number(-.5,.5),weight:number(100,950),
  layers:array(object({profile:{type:'string',minLength:1,maxLength:24576},fill:optionProperties.colorA,outline:optionProperties.colorA,
    stroke:number(0,.4),count:integer(1,64),angle:number(-360,360)},['profile']),0,48)
});
const form={
  courses:object({enabled:boolean,bond:choice(['running','radial']),jointColor:optionProperties.colorA,accent:optionProperties.colorA,...numericFields(COURSE_FIELDS)}),
  graphic,anchor:choice(['native','base','center']),
  id:subjectId,type:choice(STATIC_TYPES),name:{type:'string',minLength:1,maxLength:40},position:xyz,
  rotation:array(number(-3600,3600),3,3),scale:array(number(.03,100),3,3),shape:number(-3,360),
  pbr:object({enabled:boolean,pattern:choice(Object.keys(PATTERNS)),accent:optionProperties.colorA,axis:azimuth,...numericFields(MATERIAL_FIELDS)}),
  color:optionProperties.colorA,finish:choice(Object.keys(MODEL_FINISHES)),visible:boolean,repeat,
  profile:{type:'string',minLength:1,maxLength:24576},detail:integer(2,48),bevel:number(0,.5),rake:number(-8,8),
  rail:array(xyz,2,96),frame:choice(['transport','level']),smooth:boolean,twist:number(-1440,1440),endScale:number(.01,10)
};
const binding=object({part:subjectId,field:{type:'string',pattern:LINK_FIELD.source,maxLength:48},
  factor:number(-10000,10000),offset:number(-10000,10000),round:boolean,reciprocal:boolean},['part','field']);
const parameter=object({...keyValue.properties,label:form.name,min:number(-10000,10000),max:number(-10000,10000),
  targets:array(binding,1,96)},['key','min','max','value','targets']);
const definition=object({id:subjectId,name:form.name,parts:array(object(form,['id','type']),1,64),controls:array(parameter,0,24)},['id','parts']);
const lightVariant=object(Object.fromEntries(Object.entries(sceneSettings.properties)
  .filter(([key])=>['pipeline','atmosphere','environment','backdrop','horizon','probe',...Object.keys(ENV_FIELDS),...Object.keys(LENS_FIELDS),...Object.keys(AIR_FIELDS),...Object.keys(STAGE_FIELDS)].includes(key))));
const tints=colors=>Object.fromEntries(Object.keys(colors).map(k=>[k,optionProperties.colorA]));
const region={name:form.name,enabled:boolean};
const pad={...region,...numericFields(PAD_FIELDS),oval:boolean,level:boolean,clear:boolean};
const stroke={...region,id:subjectId,paint:boolean,...numericFields(PATH_FIELDS),points:array(array(number(-1000,1000),2,2),2,64),
  clear:boolean,color:form.color};
const cover={...region,...numericFields(COVER_FIELDS),...numericFields(GROWTH_FIELDS),leafStyle:choice(Object.keys(LEAF_FORMS)),kind:choice(Object.keys(GROWTH)),color:form.color,
  accent:form.color,barkColor:form.color,oval:boolean,respect:boolean,
  zones:array(object({...region,...numericFields(ZONE_FIELDS),oval:boolean}),0,LAND_LIMITS.zones)};
const op=choice(['edit','add','remove']);
const terrain=object({
  ...numericFields(LAND_FIELDS),rock:form.color,snow:boolean,snowColor:form.color,
  heights:array(array(number(-500,500),2,LAND_LIMITS.axis),2,LAND_LIMITS.axis),
  pads:array(object(pad),0,LAND_LIMITS.pads),paths:array(object(stroke,['points']),0,LAND_LIMITS.paths),
  layers:array(object(cover,['kind']),0,LAND_LIMITS.layers),
  patchPads:array(object({...pad,op},['name']),1,LAND_LIMITS.pads),
  patchPaths:array(object({...stroke,op},['id']),1,LAND_LIMITS.paths),
  patchLayers:array(object({...cover,op},['name']),1,LAND_LIMITS.layers),
  stamps:array(object({tool:choice(['raise','lower','smooth','level']),x:number(-600,600),z:number(-600,600),
    radius:number(.75,16),strength:number(.001,100),level:number(-500,500)},['tool','x','z']),1,128)
});
const actor=object({
  touch:object({enabled:boolean,motion:choice(Object.keys(TOUCH_MOTIONS)),...numericFields(TOUCH_FIELDS),...tints(TOUCH_COLORS),
    track:array(object({time:number(0,120),point:xyz},['time']),0,TRACK_LIMIT)}),
  sculpt:object({enabled:boolean,style:choice(Object.keys(SCULPT_STYLES)),...numericFields(SCULPT_FIELDS),...tints(SCULPT_COLORS)}),
  ...form,shape:number(-3,1200),terrain,type:choice(Object.keys(MODEL_TYPES)),variant:integer(0,1),motion:movement,source:subjectId,params:array(keyValue,0,24),
  along:object({path:{type:'string',maxLength:80},offset:number(-500,500),seed:integer(1,99999),size:number(0,.8),spin:number(0,180),track:{type:'string',maxLength:80},count:integer(1,256),start:number(0,1),end:number(0,1),align:choice(['none','yaw','tangent','span']),level:number(-500,500),tints:array(optionProperties.colorA,0,16)}),
  scatter:object({...numericFields(SCATTER_FIELDS),tile:{type:'string',maxLength:80},enabled:boolean,spread:array(number(0,200),3,3),tints:array(optionProperties.colorA,0,16)}),
  buoy:object({release:choice(['follow','ballistic']),water:{type:'string',maxLength:80},draft:number(0,1),rock:number(0,3),drift:number(0,2)}),
  sim,surface,collider:choice(COLLIDERS),
  asset:subjectId,clip:integer(-1,199),stride:number(0,8),rate:number(0,4),inPlace:boolean,bag:boolean
},['id']);
const revision=integer(0,Number.MAX_SAFE_INTEGER);
const fixture=object({id:subjectId,name:form.name,kelvin:integer(0,12000),kind:choice(['panel','point','spot']),gobo:{type:'string',maxLength:80},angle:number(2,84),penumbra:number(0,1),position:xyz,target:xyz,color:form.color,
  power:number(0,50000),range:number(.05,200),width:number(.02,100),height:number(.02,100),visible:boolean},['id']);
const volume=object({id:subjectId,name:form.name,enabled:boolean,color:form.color,position:xyz,rotation:form.rotation,
  extent:array(number(.005,500),3,3),...numericFields(VOLUME_FIELDS)},['id']);
const world=object({
  sky:choice(Object.keys(SKY_TYPES)),surface:choice(Object.keys(WORLD_SURFACES)),
  ...numericFields(WORLD_FIELDS),...tints(WORLD_COLORS),
  ...Object.fromEntries(Object.keys(WORLD_TOGGLES).map(k=>[k,boolean]))
});
const drawing=object({
  id:subjectId,kind:choice(Object.keys(DRAFT_TOOLS)),plane:choice(Object.keys(WORKPLANES)),
  level:number(-500,500),height:number(.04,60),radius:number(.002,20),smooth:boolean,
  points:array(array(number(-500,500),2,2),2,96),name:form.name,color:form.color,finish:form.finish,visible:boolean
},['id','kind','points']);
const shotPlan=object({
  place:array(object({id:subjectId,reference:subjectId,at:array(number(-500,500),2,2),side:choice(Object.keys(ALIGNMENT)),gap:number(-100,100),
    size:array(number(.0001,500),3,3)},['id']),1,MODEL_LIMIT),
  world,draw:array(drawing,1,MODEL_LIMIT),unpack:object({id:subjectId,copy:integer(1,512)},['id']),
  curves:object(Object.fromEntries(Object.entries(CURVE_FIELDS).map(([field,[,min,max]])=>[
    field,array(object({time:number(0,120),value:number(min,max)},['time','value']),0,CURVE_LIMIT)
  ]))),
  volumes:array(volume,1,VOLUME_LIMIT),removeVolumes:array(subjectId,1,VOLUME_LIMIT),
  fixtures:array(fixture,1,8),removeFixtures:array(subjectId,1,8),
  blank:{type:'boolean',enum:[true]},components:array(definition,1,COMPONENT_LIMIT),removeComponents:array(subjectId,1,COMPONENT_LIMIT),
  template:choice(Object.keys(MODEL_PRESETS)),look:choice([...Object.keys(SKIES),...Object.keys(STAGE_LOOKS)]),set:sceneSettings,objects:array(actor,0,MODEL_LIMIT),remove:array(subjectId,0,MODEL_LIMIT),
  dayFit:object({subject:subjectId,margin:number(1,4)}),
  camera,compose:object({subject:subjectId,style:choice(['frame','push','follow','orbit']),fill:number(.15,.95),
    arc:number(-360,360),angle:number(-360,360),tilt:number(-45,80),fov:number(8,100)}),
  select:subjectId,frame:sceneFrame,dryRun:boolean,retime:boolean,revision
});

export const AUTOMATION_METHODS = Object.freeze({
  scene_catalog: {description:'Read blank-scene sketch tools, world layers, geometry library, editable fields, units, motion and camera recipe. Optional support query (e.g. GI, DLSS, PCSS, 布料 or WA03) instead returns reviewed support levels, scope, limitations and evidence. Partial and imported-only are not native implementations. Check before promising features.',readOnly:true,schema:object({support:{type:'string',minLength:1,maxLength:128}})},
  scene_read: {description:'Inspect the reusable 3D shot, objects, available GLB clips, revision, timing and warnings. Optional survey:{id,points:[[worldX,worldZ],...]} returns terrain elevation, normal, slope and unmasked fraction. probe:{frame,points:[[u,v],...]} casts rays from the shot (top left 0,0, bottom right 1,1) onto visible stationary terrain; optional id to restrict the tile, or axis:"x"|"y"|"z" plus level for a coordinate plane. Ignores foreground props. Reports world xyz and axial focus depth. No embedded binary data.',readOnly:true,schema:object({
    probe:object({frame:sceneFrame,id:subjectId,axis:choice(['x','y','z']),level:number(-3000,3000),
      points:array(array(number(0,1),2,2),1,128)},['points']),
    survey:object({id:subjectId,points:array(array(number(-3000,3000),2,2),1,256)},['id','points'])})},
  scene_apply: {description:'Create or patch geometry and a 3D shot in one undoable edit. blank:true starts without a template. Use type:terrain for heightfields, pads, paths and ground cover; draw for plane sketches and world for independent background layers. dayFit:{} fits physical daylight to the frame, or pass dayFit:{subject:id}. place sets measured local dimensions or aligns parts in order; unpack:{id} makes members independent; unpack:{id,copy:3} extracts one linear array member. Build SVG profiles, arrays, components, cloth and water via scene_catalog. Omit blank/template to edit current state; look relights without rebuilding. Upsert objects by id. Use compose with subject ID to auto-frame (frame, push, follow, orbit), or specify camera keys. curves animates numeric fields and independent touchTime and airTime clocks. retime scales routes and keys with set.duration. Optional dryRun validates without mutation; revision checks stale edits. Frame numbers are 1-based; motion and camera times are seconds.',schema:shotPlan},
  scene_import: {description:'Add an offline self-contained GLB (up to 32 MiB) to the modeling shot. Returns the id and embedded animation clips. Does not replace the particle scene.',schema:object({path:string,id:subjectId,position:xyz,height:number(.05,50),revision},['path'])},
  scene_preview: {description:'See the actual modeling camera as PNG, or a contact sheet of up to 9 one-based frames. Use moments:true alone for event-aware samples (contacts, holds, water impact). Optional subject isolates one object, or compare 2-9 lighting variations at one frame via looks. Returns tone metrics, projected bounds and simulation diagnostics. Does not change the playhead.',schema:object({
    frames:array(sceneFrame,1,9),moments:boolean,looks:array(lightVariant,2,9),audit:boolean,subject:subjectId,width:integer(128,3840),height:integer(128,2160),outputPath:string,overwrite:boolean,revision
  })},
  scene_export: {description:'Render the active modeling shot to an absolute .mp4, or bake visible/selected objects to .glb. GLB objects is a list of visible IDs, mutually exclusive with selectedOnly. Group origin: base (bottom center), world, or center. Returns a job ID. Read scene_job for progress. Never overwrites without explicit overwrite=true.',schema:object({
    path:string,overwrite:boolean,selectedOnly:boolean,objects:{type:'array',items:subjectId,minItems:1,maxItems:MODEL_LIMIT},
    origin:{type:'string',enum:['world','base','center']},revision
  },['path'])},
  scene_job: {description:'Check a scene_export job. Status is running, complete, cancelled or failed.',readOnly:true,schema:object({id:subjectId},['id'])},
  scene_cancel: {description:'Cancel a running scene_export by job ID. Preserves the prior output.',schema:object({id:subjectId},['id'])},
  redo: {description:'Redo one undone edit in the active workspace.',schema:object()},
  status: { description: 'Read readiness, selected model, model IDs, parameters, camera and keyframe counts. Start here.', readOnly: true, schema: object() },
  set_options: { description: 'Change only supplied current-model parameters as one undo step. Does not alter keyframes. Direction presets resolve XYZ. Discover ranges in this schema.', schema: object({ options: object(optionProperties) }, ['options']) },
  apply_style: { description: 'Apply a dissolve style. preview=true explicitly prepares particleization, fine particles and mid-dissolve motion; false preserves progress and appearance.', schema: object({ style, preview: boolean }, ['style']) },
  select_model: { description: 'Select an existing model ID from status. Does not start or restart motion.', schema: object({ id: string }, ['id']) },
  set_camera: { description: 'Set camera position/target and optional focal length. Existing camera keyframes remain authoritative during playback.', schema: object({ position: vector, target: vector, focalLength: number(8, 300) }, ['position', 'target']) },
  undo: { description: 'Undo one recent editor operation (including manual UI edits).', schema: object() },
  get_graph: { description: 'Read the current operator graph without changing its mode.', readOnly: true, schema: object() },
  render_frame: { description: 'Render a PNG of the current scene/camera. time is flow phase time, not timeline seeking. Restores dissolve and output size. Optional outputPath writes a PNG; existing files require overwrite=true.', readOnly: false, schema: object({ time: number(0, 600), dissolve: number(0, 1), width: integer(128, 3840), height: integer(128, 2160), outputPath: string, overwrite: boolean }) },
  save_project: { description: 'Save a portable .pms project to an absolute path without a dialog. Existing files require overwrite=true.', schema: object({ path: string, overwrite: boolean }, ['path']) },
  open_project: { description: 'Replace the active project from an absolute .pms path. Save first; confirm=true explicitly acknowledges replacement.', destructive: true, schema: object({ path: string, confirm: { type: 'boolean', enum: [true] } }, ['path', 'confirm']) },
  import_model: { description: 'Append a local GLB, OBJ, STL or FBX model from an absolute path and select it. Existing models remain.', schema: object({ path: string }, ['path']) }
});

export class AutomationError extends Error {
  constructor(code, message) { super(message); this.name = 'AutomationError'; this.code = code; }
}

function validate(value, schema, at = 'params') {
  const fail = (detail) => { throw new AutomationError('INVALID_PARAMS', `${at}: ${detail}`); };
  if (schema.enum && !schema.enum.includes(value)) fail(`expected one of ${schema.enum.join(', ')}`);
  switch (schema.type) {
    case 'object':
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected object');
      for (const name of schema.required || []) if (!Object.hasOwn(value, name)) fail(`missing ${name}`);
      for (const [name, item] of Object.entries(value)) {
        if (!Object.hasOwn(schema.properties, name)) fail(`unknown field ${name}`);
        validate(item, schema.properties[name], `${at}.${name}`);
      }
      break;
    case 'array':
      if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) fail(`expected ${schema.minItems} to ${schema.maxItems} values`);
      value.forEach((item, i) => validate(item, schema.items, `${at}[${i}]`));
      break;
    case 'number': case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value) || value < schema.minimum || value > schema.maximum || (schema.type === 'integer' && !Number.isInteger(value))) fail(`expected ${schema.type} in [${schema.minimum}, ${schema.maximum}]`);
      break;
    case 'string':
      if (typeof value !== 'string' || value.length > (schema.maxLength || 4096) || value.length < (schema.minLength || 0) || (schema.pattern && !new RegExp(schema.pattern).test(value))) fail('invalid string');
      break;
    case 'boolean': if (typeof value !== 'boolean') fail('expected boolean'); break;
  }
}

export function validateAutomationRequest(method, params = {}) {
  if (!Object.hasOwn(AUTOMATION_METHODS, method)) throw new AutomationError('UNKNOWN_METHOD', `Unknown method: ${method}`);
  validate(params, AUTOMATION_METHODS[method].schema);
  if (method === 'scene_apply' && !['blank','unpack','dayFit','place','template','fixtures','removeFixtures','volumes','removeVolumes','components','removeComponents','look','frame','camera','compose','select'].some(key=>Object.hasOwn(params,key)) &&
      !params.objects?.length && !params.draw?.length && !Object.keys(params.world||{}).length && !params.remove?.length && !Object.keys(params.set||{}).length && !Object.keys(params.curves||{}).length) {
    throw new AutomationError('INVALID_PARAMS','Pass blank:true or at least one scene edit.');
  }
  if (method==='scene_apply'&&params.blank&&params.template)throw new AutomationError('INVALID_PARAMS','Choose blank OR template.');
  if (method==='scene_apply'&&params.camera&&params.compose)throw new AutomationError('INVALID_PARAMS','Choose camera keys OR compose, not both.');
  if (method==='scene_apply'&&params.retime&&!params.set?.duration)throw new AutomationError('INVALID_PARAMS','retime requires set.duration.');
  if(method==='scene_export'){
    if((params.selectedOnly||params.objects||params.origin)&&!/[.]glb$/i.test(params.path))
      throw new AutomationError('INVALID_PARAMS','Mesh selection and origin apply only to GLB.');
    if(params.objects&&(params.selectedOnly||new Set(params.objects).size!==params.objects.length))
      throw new AutomationError('INVALID_PARAMS','Use unique object IDs or selectedOnly, not both.');
  }
  if (method==='scene_preview'&&params.moments&&(params.subject||params.looks||params.frames))throw new AutomationError('INVALID_PARAMS','Use moments separately from frames, looks or subject.');
  if (method==='scene_preview'&&params.looks&&(params.subject||params.frames?.length>1))throw new AutomationError('INVALID_PARAMS','Compare full scene looks on one frame.');
  if (method === 'scene_preview' && (params.width??960)*(params.height??540)>3840*2160)throw new AutomationError('INVALID_PARAMS','Preview exceeds 4K.');
  if (method === 'set_options' && !Object.keys(params.options).length) throw new AutomationError('INVALID_PARAMS', 'options must not be empty');
  if (method === 'set_camera' && params.position.every((v, i) => v === params.target[i])) throw new AutomationError('INVALID_PARAMS', 'Camera position and target must differ');
  return params;
}
