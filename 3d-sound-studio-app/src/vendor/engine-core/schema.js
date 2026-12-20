import { randomId, sha256Text } from './hash.js';

export const SCHEMA_URI = 'https://3d-sound-studio.example/schema/scene';
export const SCHEMA_VERSION = '1.0.0';
export const OPS_CONTRACT = 'studio.ops/v1';
export const DEFAULT_COORDINATES = Object.freeze({
  handedness: 'right', upAxis: '+Y', forwardAxis: '-Z', units: 'm', audioConvention: 'canonical-scene',
});

export class SceneValidationError extends Error {
  constructor(issues) {
    super(`Scene validation failed (${issues.length} issue${issues.length === 1 ? '' : 's'})`);
    this.name = 'SceneValidationError';
    this.issues = issues;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const nonEmpty = (v) => typeof v === 'string' && v.trim().length > 0;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function assertJsonData(value, path = '$', issues = []) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return issues;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) issues.push({ path, code: 'NON_FINITE_NUMBER', message: 'JSON scene numbers must be finite.' });
    return issues;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertJsonData(v, `${path}[${i}]`, issues));
    return issues;
  }
  if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) assertJsonData(v, `${path}.${k}`, issues);
    return issues;
  }
  issues.push({ path, code: 'NON_JSON_VALUE', message: `Unsupported scene data type: ${typeof value}.` });
  return issues;
}

function requireId(value, path, issues) {
  if (!nonEmpty(value) || !idPattern.test(value)) issues.push({ path, code: 'INVALID_ID', message: 'ID must be 1–128 safe identifier characters.' });
}
function requireFinite(value, path, issues, { min = -Infinity, max = Infinity } = {}) {
  if (!finite(value) || value < min || value > max) issues.push({ path, code: 'INVALID_NUMBER', message: `Expected finite number in [${min}, ${max}].` });
}
function requireVec3(v, path, issues, { min = -Infinity, max = Infinity } = {}) {
  if (!isObj(v)) { issues.push({ path, code: 'INVALID_VECTOR', message: 'Expected {x,y,z}.' }); return; }
  for (const axis of ['x', 'y', 'z']) requireFinite(v[axis], `${path}.${axis}`, issues, { min, max });
}
function checkUnique(items, path, issues) {
  if (!Array.isArray(items)) { issues.push({ path, code: 'INVALID_ARRAY', message: 'Expected array.' }); return; }
  const seen = new Set();
  items.forEach((item, i) => {
    if (!isObj(item)) { issues.push({ path: `${path}[${i}]`, code: 'INVALID_OBJECT', message: 'Expected object.' }); return; }
    if (nonEmpty(item.id)) {
      if (seen.has(item.id)) issues.push({ path: `${path}[${i}].id`, code: 'DUPLICATE_ID', message: `Duplicate ID ${item.id}.` });
      seen.add(item.id);
    }
  });
}

/** Validate canonical scene data without renderer, DOM, audio nodes, or network. */
export function validateScene(scene, { throwOnError = false } = {}) {
  const issues = [];
  assertJsonData(scene, '$', issues);
  if (!isObj(scene)) issues.push({ path: '$', code: 'INVALID_SCENE', message: 'Scene must be a JSON object.' });
  if (isObj(scene)) {
    if (scene.schema !== SCHEMA_URI) issues.push({ path: '$.schema', code: 'SCHEMA_MISMATCH', message: 'Unexpected scene schema URI.' });
    if (scene.schemaVersion !== SCHEMA_VERSION) issues.push({ path: '$.schemaVersion', code: 'SCHEMA_VERSION_UNSUPPORTED', message: 'Unsupported canonical scene schema version.' });
    requireId(scene.sceneId, '$.sceneId', issues);
    requireFinite(scene.revision, '$.revision', issues, { min: 1 });
    if (!Number.isInteger(scene.revision)) issues.push({ path: '$.revision', code: 'INVALID_REVISION', message: 'Revision must be an integer.' });
    if (!nonEmpty(scene.name)) issues.push({ path: '$.name', code: 'INVALID_NAME', message: 'Scene name is required.' });
    for (const k of ['createdAt', 'updatedAt']) {
      if (!nonEmpty(scene[k]) || !Number.isFinite(Date.parse(scene[k]))) issues.push({ path: `$.${k}`, code: 'INVALID_TIMESTAMP', message: 'Expected RFC3339 timestamp.' });
    }
    requireFinite(scene.duration, '$.duration', issues, { min: 0 });
    if (!Array.isArray(scene.provenance)) issues.push({ path: '$.provenance', code: 'INVALID_ARRAY', message: 'Expected provenance array.' });
    if (!isObj(scene.units) || scene.units.distance !== 'm' || scene.units.time !== 's' || scene.units.angle !== 'rad') {
      issues.push({ path: '$.units', code: 'INVALID_UNITS', message: 'Canonical units must be metres, seconds and radians.' });
    }
    if (!isObj(scene.coordinateSystem) || scene.coordinateSystem.handedness !== 'right' || scene.coordinateSystem.upAxis !== '+Y' || scene.coordinateSystem.forwardAxis !== '-Z') {
      issues.push({ path: '$.coordinateSystem', code: 'INVALID_COORDINATES', message: 'Expected right-handed, +Y up and -Z forward.' });
    }
    if (!isObj(scene.timeline) || scene.timeline.timebase !== 'seconds' || !Array.isArray(scene.timeline.tracks)) {
      issues.push({ path: '$.timeline', code: 'INVALID_TIMELINE', message: 'Timeline must use seconds and contain tracks.' });
    } else checkUnique(scene.timeline.tracks, '$.timeline.tracks', issues);
    for (const key of ['assets', 'nodes', 'audioSources', 'actors', 'colliders']) checkUnique(scene[key], `$.${key}`, issues);

    const assets = new Map((scene.assets || []).filter(isObj).map(a => [a.id, a]));
    const nodes = new Map((scene.nodes || []).filter(isObj).map(n => [n.id, n]));
    const sources = new Map((scene.audioSources || []).filter(isObj).map(s => [s.id, s]));
    const actors = new Map((scene.actors || []).filter(isObj).map(a => [a.id, a]));
    const colliders = scene.colliders || [];

    for (const [i, node] of (scene.nodes || []).entries()) {
      const p = `$.nodes[${i}]`;
      requireId(node.id, `${p}.id`, issues);
      if (!nonEmpty(node.name)) issues.push({ path: `${p}.name`, code: 'INVALID_NAME', message: 'Node name required.' });
      if (!['mesh', 'group', 'procedural', 'light', 'camera', 'marker', 'unknown'].includes(node.kind)) issues.push({ path: `${p}.kind`, code: 'INVALID_KIND', message: 'Unregistered node kind.' });
      if (!isObj(node.transform)) issues.push({ path: `${p}.transform`, code: 'INVALID_TRANSFORM', message: 'Node transform required.' });
      else {
        requireVec3(node.transform.position, `${p}.transform.position`, issues);
        requireVec3(node.transform.rotation, `${p}.transform.rotation`, issues);
        requireVec3(node.transform.scale, `${p}.transform.scale`, issues, { min: 0.0001 });
      }
      if (node.parentId && !nodes.has(node.parentId)) issues.push({ path: `${p}.parentId`, code: 'DANGLING_REFERENCE', message: 'Parent node does not exist.' });
      if (node.assetRef && !assets.has(node.assetRef)) issues.push({ path: `${p}.assetRef`, code: 'DANGLING_REFERENCE', message: 'Asset reference does not exist.' });
    }
    // Prevent parent cycles.
    for (const node of scene.nodes || []) {
      const visited = new Set([node.id]); let cur = node;
      while (cur?.parentId) {
        if (visited.has(cur.parentId)) { issues.push({ path: `$.nodes.${node.id}.parentId`, code: 'PARENT_CYCLE', message: 'Node parent graph must be acyclic.' }); break; }
        visited.add(cur.parentId); cur = nodes.get(cur.parentId);
      }
    }
    for (const [i, a] of (scene.assets || []).entries()) {
      if (!['audio', 'model', 'image', 'video', 'other'].includes(a.mediaType)) issues.push({ path: `$.assets[${i}].mediaType`, code: 'INVALID_MEDIA_TYPE', message: 'Unknown media type.' });
      if (!['available', 'missing', 'unverified', 'relink-required'].includes(a.status)) issues.push({ path: `$.assets[${i}].status`, code: 'INVALID_ASSET_STATUS', message: 'Unknown asset status.' });
      if (!nonEmpty(a.uri)) issues.push({ path: `$.assets[${i}].uri`, code: 'INVALID_URI', message: 'Asset URI/reference is required.' });
    }
    for (const [i, source] of (scene.audioSources || []).entries()) {
      const p = `$.audioSources[${i}]`;
      if (!isObj(source.source)) issues.push({ path: `${p}.source`, code: 'INVALID_SOURCE', message: 'Source specification is required.' });
      else {
        const spec = source.source;
        if (!['asset', 'url', 'buffer', 'tts', 'generated', 'unresolved'].includes(spec.kind)) issues.push({ path: `${p}.source.kind`, code: 'INVALID_SOURCE_KIND', message: 'Unregistered source kind.' });
        if (spec.assetRef && !assets.has(spec.assetRef)) issues.push({ path: `${p}.source.assetRef`, code: 'DANGLING_REFERENCE', message: 'Audio asset reference does not exist.' });
      }
      requireFinite(source.gain, `${p}.gain`, issues, { min: 0 });
      if (typeof source.loop !== 'boolean') issues.push({ path: `${p}.loop`, code: 'INVALID_BOOLEAN', message: 'loop must be boolean.' });
      if (!isObj(source.timeline)) issues.push({ path: `${p}.timeline`, code: 'INVALID_TIMELINE', message: 'Audio timeline required.' });
      else {
        requireFinite(source.timeline.start, `${p}.timeline.start`, issues, { min: 0, max: scene.duration });
        if (source.timeline.end !== undefined) requireFinite(source.timeline.end, `${p}.timeline.end`, issues, { min: source.timeline.start ?? 0, max: scene.duration });
        if (source.timeline.sourceIn !== undefined) requireFinite(source.timeline.sourceIn, `${p}.timeline.sourceIn`, issues, { min: 0 });
        if (source.timeline.sourceOut !== undefined) requireFinite(source.timeline.sourceOut, `${p}.timeline.sourceOut`, issues, { min: 0 });
        if (finite(source.timeline.sourceIn) && finite(source.timeline.sourceOut) && source.timeline.sourceOut < source.timeline.sourceIn) issues.push({ path: `${p}.timeline.sourceOut`, code: 'INVALID_INTERVAL', message: 'sourceOut must be >= sourceIn.' });
      }
      if (!isObj(source.spatial) || !['point', 'ambient', 'directional'].includes(source.spatial.mode)) issues.push({ path: `${p}.spatial`, code: 'INVALID_SPATIAL_MODE', message: 'Spatial mode must be point, ambient or directional.' });
      else {
        if (source.spatial.nodeId && !nodes.has(source.spatial.nodeId)) issues.push({ path: `${p}.spatial.nodeId`, code: 'DANGLING_REFERENCE', message: 'Audio anchor node does not exist.' });
        if (source.spatial.position !== undefined) requireVec3(source.spatial.position, `${p}.spatial.position`, issues);
      }
      if (!Array.isArray(source.effects)) issues.push({ path: `${p}.effects`, code: 'INVALID_ARRAY', message: 'effects must be an array.' });
    }
    for (const [i, track] of (scene.timeline?.tracks || []).entries()) {
      if (!Array.isArray(track.sourceIds)) issues.push({ path: `$.timeline.tracks[${i}].sourceIds`, code: 'INVALID_ARRAY', message: 'Track sourceIds must be an array.' });
      else for (const id of track.sourceIds) if (!sources.has(id)) issues.push({ path: `$.timeline.tracks[${i}].sourceIds`, code: 'DANGLING_REFERENCE', message: `Audio source ${id} does not exist.` });
    }
    for (const [i, actor] of (scene.actors || []).entries()) if (actor.nodeId && !nodes.has(actor.nodeId)) issues.push({ path: `$.actors[${i}].nodeId`, code: 'DANGLING_REFERENCE', message: 'Actor node does not exist.' });
    for (const [i, c] of colliders.entries()) if (c.nodeId && !nodes.has(c.nodeId)) issues.push({ path: `$.colliders[${i}].nodeId`, code: 'DANGLING_REFERENCE', message: 'Collider node does not exist.' });
  }
  if (throwOnError && issues.length) throw new SceneValidationError(issues);
  return issues;
}

export function cloneJson(value) {
  return structuredClone(value);
}

export function createScene({ sceneId = randomId('scene'), name = 'Untitled', duration = 30, now = new Date().toISOString() } = {}) {
  const scene = {
    schema: SCHEMA_URI,
    schemaVersion: SCHEMA_VERSION,
    sceneId,
    revision: 1,
    name,
    createdAt: now,
    updatedAt: now,
    provenance: [],
    units: { distance: 'm', time: 's', angle: 'rad' },
    coordinateSystem: { ...DEFAULT_COORDINATES },
    duration,
    timeline: { timebase: 'seconds', tracks: [], markers: [] },
    assets: [],
    nodes: [],
    audioSources: [],
    actors: [],
    colliders: [],
    environment: { preset: 'dry', wet: 0 },
    extensions: {},
  };
  validateScene(scene, { throwOnError: true });
  return scene;
}

export function stableHash(value) {
  const stable = (v) => {
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    if (isObj(v)) return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
  };
  return sha256Text(stable(value));
}
