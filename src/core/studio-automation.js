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

export const AUTOMATION_METHODS = Object.freeze({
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
      if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) fail(`expected ${schema.minItems} values`);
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
  if (method === 'set_options' && !Object.keys(params.options).length) throw new AutomationError('INVALID_PARAMS', 'options must not be empty');
  if (method === 'set_camera' && params.position.every((v, i) => v === params.target[i])) throw new AutomationError('INVALID_PARAMS', 'Camera position and target must differ');
  return params;
}
