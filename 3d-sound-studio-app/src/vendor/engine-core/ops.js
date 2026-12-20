import { cloneJson, stableHash, validateScene } from './schema.js';
import { queryAcoustics as querySceneAcoustics } from './acoustics.js';
import { randomId } from './hash.js';

export const ERROR_CODES = Object.freeze({
  INVALID_PLAN: 'INVALID_PLAN', UNKNOWN_OPERATION: 'UNKNOWN_OPERATION', UNSUPPORTED_CAPABILITY: 'UNSUPPORTED_CAPABILITY',
  STALE_BASE_REVISION: 'STALE_BASE_REVISION', ASSET_NOT_FOUND: 'ASSET_NOT_FOUND', ASSET_UNAVAILABLE: 'ASSET_UNAVAILABLE',
  TRANSACTION_CONFLICT: 'TRANSACTION_CONFLICT', INVALID_VALUE: 'INVALID_VALUE', DUPLICATE_ID: 'DUPLICATE_ID',
  DANGLING_REFERENCE: 'DANGLING_REFERENCE', APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
});

export class OperationError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'OperationError'; this.code = code; this.details = details; }
}
const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = Number.isFinite;
const vecFromArray = (a, fallback = 0) => ({ x: a?.[0] ?? fallback, y: a?.[1] ?? fallback, z: a?.[2] ?? fallback });

function fail(code, message, details = {}) { throw new OperationError(code, message, details); }
function readTransform(raw, opId) {
  if (!obj(raw)) fail('INVALID_VALUE', 'Transform must be an object.', { opId });
  const p = raw.position_m ?? raw.position;
  const r = raw.rotation_rad ?? raw.rotation;
  const s = raw.scale ?? [1, 1, 1];
  const v3 = (v, positive = false) => Array.isArray(v) && v.length === 3 && v.every(x => finite(x) && (!positive || x > 0));
  if (!v3(p) || !v3(r) || !v3(s, true)) fail('INVALID_VALUE', 'Transform requires finite position/rotation and positive scale vectors.', { opId });
  return { position: vecFromArray(p), rotation: vecFromArray(r), scale: vecFromArray(s, 1) };
}
function ops(plan) { return Array.isArray(plan?.operations) ? plan.operations : []; }

/** Strict, side-effect-free validation. Cumulative IDs enable add->transform within one atomic plan. */
export function validatePlan(plan, scene, { capabilities = {} } = {}) {
  const errors = [];
  if (!obj(plan)) return [{ code: 'INVALID_PLAN', message: 'Plan must be a JSON object.' }];
  if (plan.contract !== 'studio.ops/v1') errors.push({ code: 'INVALID_PLAN', path: 'contract', message: 'Unsupported operation contract.' });
  if (plan.scene_id !== scene.sceneId) errors.push({ code: 'INVALID_PLAN', path: 'scene_id', message: 'Plan targets a different scene.' });
  if (plan.base_revision !== scene.revision) errors.push({ code: 'STALE_BASE_REVISION', path: 'base_revision', message: 'Scene revision changed.' });
  if (!['preview', 'apply'].includes(plan.mode)) errors.push({ code: 'INVALID_PLAN', path: 'mode', message: 'Plan mode must be preview or apply.' });
  if (!Array.isArray(plan.operations) || plan.operations.length < 1 || plan.operations.length > 50) errors.push({ code: 'INVALID_PLAN', path: 'operations', message: 'Operation count must be 1..50.' });
  const opIds = new Set();
  const entityIds = new Set(scene.nodes.map(n => n.id));
  const audioIds = new Set(scene.audioSources.map(a => a.id));
  for (const [i, operation] of ops(plan).entries()) {
    const path = `operations[${i}]`;
    if (!obj(operation) || !obj(operation.params)) { errors.push({ code: 'INVALID_PLAN', path, message: 'Operation params are required.' }); continue; }
    const p = operation.params;
    if (!operation.op_id || typeof operation.op_id !== 'string' || opIds.has(operation.op_id)) errors.push({ code: 'INVALID_PLAN', path: `${path}.op_id`, message: 'Unique op_id is required.' });
    opIds.add(operation.op_id);
    switch (operation.type) {
      case 'scene.create':
        // A SceneEngine instance has one immutable sceneId. Use createScene() to
        // create a separate document; never pretend this mutates a new document.
        errors.push({ code: 'UNSUPPORTED_CAPABILITY', op_id: operation.op_id, message: 'scene.create is a document factory operation; call createScene() and construct a new engine instance.' });
        break;
      case 'object.add': {
        const id = p.object_id;
        if (typeof id !== 'string' || !id || entityIds.has(id)) errors.push({ code: 'DUPLICATE_ID', op_id: operation.op_id, message: `Object id missing or already exists: ${id}.` });
        else entityIds.add(id);
        try { readTransform(p.transform, operation.op_id); } catch (e) { errors.push({ code: e.code, op_id: operation.op_id, message: e.message }); }
        if (p.kind?.startsWith('primitive.') && !capabilities.primitives?.includes(p.kind.slice('primitive.'.length))) errors.push({ code: 'UNSUPPORTED_CAPABILITY', op_id: operation.op_id, message: `${p.kind} is not registered.` });
        const dimensions = p.dimensions_m ?? p.dimensions;
        if (dimensions !== undefined && (!Array.isArray(dimensions) || dimensions.length !== 3 || !dimensions.every(v => finite(v) && v > 0))) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'dimensions_m must be three positive finite physical extents in metres.' });
        if (p.kind === 'procedural' && !capabilities.proceduralGenerators?.includes(p.procedural?.generator)) errors.push({ code: 'UNSUPPORTED_CAPABILITY', op_id: operation.op_id, message: `Procedural generator ${p.procedural?.generator ?? 'unknown'} is not registered.` });
        if (p.parent_id && !entityIds.has(p.parent_id)) errors.push({ code: 'DANGLING_REFERENCE', op_id: operation.op_id, message: `Parent ${p.parent_id} must exist in the base scene or an earlier operation.` });
        if (p.parent_id === id) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Object cannot parent itself.' });
        if (p.asset_id && !scene.assets.some(a => a.id === p.asset_id && a.status === 'available')) errors.push({ code: 'ASSET_NOT_FOUND', op_id: operation.op_id, message: 'Asset must be verified and available.' });
        if (p.collider !== undefined) {
          const c = p.collider;
          const cd = c?.dimensions_m;
          const validDimensions = (Array.isArray(cd) && cd.length === 3 && cd.every(v => finite(v) && v > 0)) || (obj(cd) && ['x','y','z'].every(k => finite(cd[k]) && cd[k] > 0));
          if (!obj(c) || c.shape !== 'box' || !validDimensions) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Inline collider must be a box with three positive dimensions_m.' });
          if (c.acoustic !== undefined && typeof c.acoustic !== 'boolean') errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'collider.acoustic must be boolean.' });
        }
        break;
      }
      case 'object.transform': {
        const node = scene.nodes.find(n => n.id === p.object_id);
        if (!entityIds.has(p.object_id)) errors.push({ code: 'DANGLING_REFERENCE', op_id: operation.op_id, message: `Object ${p.object_id} does not exist.` });
        if (!['scene', 'local'].includes(p.space)) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Transform space must be scene or local.' });
        if ((p.space === 'local' || p.space === 'scene') && node?.parentId) errors.push({ code: 'UNSUPPORTED_CAPABILITY', op_id: operation.op_id, message: 'Parented transform conversion is not implemented yet; unparent the entity or use a root entity.' });
        try { readTransform(p.transform, operation.op_id); } catch (e) { errors.push({ code: e.code, op_id: operation.op_id, message: e.message }); }
        break;
      }
      case 'object.delete':
        if (p.delete_mode !== 'soft') errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Only soft deletion is supported.' });
        if (!entityIds.has(p.object_id)) errors.push({ code: 'DANGLING_REFERENCE', op_id: operation.op_id, message: `Object ${p.object_id} does not exist.` });
        else entityIds.delete(p.object_id);
        break;
      case 'sound.add': {
        if (!audioIds.has(p.sound_id) && typeof p.sound_id === 'string') audioIds.add(p.sound_id);
        else errors.push({ code: 'DUPLICATE_ID', op_id: operation.op_id, message: 'sound_id must be unique.' });
        if (p.target_object_id && !entityIds.has(p.target_object_id)) errors.push({ code: 'DANGLING_REFERENCE', op_id: operation.op_id, message: `Target object ${p.target_object_id} does not exist.` });
        const hasAsset = Object.hasOwn(p, 'asset_ref'), hasGeneration = Object.hasOwn(p, 'generation_request');
        if (hasAsset === hasGeneration) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Exactly one asset_ref or generation_request is required.' });
        if (hasAsset && typeof p.asset_ref === 'string') {
          const asset = scene.assets.find(a => a.id === p.asset_ref);
          if (!asset || asset.status !== 'available') errors.push({ code: 'ASSET_NOT_FOUND', op_id: operation.op_id, message: 'Asset is missing or unavailable.' });
        }
        if (hasGeneration) errors.push({ code: 'APPROVAL_REQUIRED', op_id: operation.op_id, message: 'Generation requires a separate quote and explicit approval.' });
        if (p.gain_db !== undefined && (!finite(p.gain_db) || p.gain_db < -60 || p.gain_db > 6)) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'gain_db must be within -60..+6 dB.' });
        if (p.start_s !== undefined && (!finite(p.start_s) || p.start_s < 0 || p.start_s > scene.duration)) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'start_s must be within scene duration.' });
        if (p.end_s !== undefined && (!finite(p.end_s) || p.end_s < (p.start_s ?? 0) || p.end_s > scene.duration)) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'end_s must be ordered and within scene duration.' });
        break;
      }
      case 'path.animate': {
        if (!entityIds.has(p.object_id)) errors.push({ code: 'DANGLING_REFERENCE', op_id: operation.op_id, message: `Object ${p.object_id} does not exist.` });
        if (!['linear', 'hold', 'smoothstep'].includes(p.interpolation)) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Unknown interpolation mode.' });
        if (!Array.isArray(p.waypoints) || p.waypoints.length < 2 || p.waypoints.length > 128) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Animation must contain 2..128 waypoints.' });
        else {
          let previous = -Infinity;
          for (const w of p.waypoints) {
            if (!finite(w.t_s) || w.t_s <= previous || w.t_s < 0 || w.t_s > scene.duration) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'Waypoint times must strictly increase within the scene.' });
            previous = w.t_s;
            if (!Array.isArray(w.position_m) || w.position_m.length !== 3 || !w.position_m.every(finite)) errors.push({ code: 'INVALID_VALUE', op_id: operation.op_id, message: 'position_m must be three finite metres.' });
          }
        }
        break;
      }
      case 'world.enter':
        errors.push({ code: 'UNSUPPORTED_CAPABILITY', op_id: operation.op_id, message: 'No world runtime adapter is registered in this engine slice.' });
        break;
      case 'scene.render':
        errors.push({ code: 'UNSUPPORTED_CAPABILITY', op_id: operation.op_id, message: 'No offline scene renderer is registered in this engine slice.' });
        break;
      default: errors.push({ code: 'UNKNOWN_OPERATION', op_id: operation.op_id, message: `Operation type ${operation.type} is not allowlisted.` });
    }
  }
  return errors;
}

function canonicalNodeFromOp(p) {
  const t = readTransform(p.transform, p.object_id);
  const type = String(p.kind ?? 'unknown');
  const node = {
    id: p.object_id,
    name: String(p.name ?? p.object_id),
    kind: type === 'sound_source' ? 'marker' : type === 'procedural' ? 'procedural' : type.startsWith('primitive.') ? 'mesh' : (['group', 'mesh', 'procedural', 'light', 'camera', 'marker', 'unknown'].includes(type) ? type : 'unknown'),
    transform: t,
    extensions: { operationKind: type },
    ...(p.parent_id ? { parentId: p.parent_id } : {}),
  };
  if (type.startsWith('primitive.')) {
    const dimensions = p.dimensions_m ?? p.dimensions ?? [1, 1, 1];
    node.geometry = { primitive: type.slice('primitive.'.length), parameters: { dimensions_m: vecFromArray(dimensions, 1) } };
  }
  if (p.asset_id) node.assetRef = p.asset_id;
  if (p.collider) node.components = { ...(node.components ?? {}), collision: { shape: p.collider.shape, dimensions_m: cloneJson(p.collider.dimensions_m), solid: p.collider.solid !== false, acoustic: p.collider.acoustic === true, material: cloneJson(p.collider.material ?? { provenance: 'unmeasured-assumption' }) } };
  if (p.color) node.components = { ...(node.components ?? {}), appearance: { color: p.color } };
  if (type === 'procedural') node.procedural = cloneJson(p.procedural ?? { generator: 'unresolved', parameters: {} });
  return node;
}

function applyOne(scene, op, { capabilities, assetResolver }) {
  const p = op.params;
  switch (op.type) {
    case 'scene.create': fail('UNSUPPORTED_CAPABILITY', 'Create a new document with createScene() and instantiate a separate engine.');
    case 'object.add': {
      const node = canonicalNodeFromOp(p);
      scene.nodes.push(node);
      if (p.collider) {
        const rawSize = p.collider.dimensions_m;
        const size = Array.isArray(rawSize) ? vecFromArray(rawSize, 1) : vecFromArray([rawSize.x, rawSize.y, rawSize.z], 1);
        scene.colliders.push({ id: `${p.object_id}-collider`, nodeId: p.object_id, shape: p.collider.shape, dimensions: size, solid: p.collider.solid !== false, acoustic: p.collider.acoustic === true, transform: { position: cloneJson(node.transform.position), rotation: cloneJson(node.transform.rotation), scale: size }, material: cloneJson(p.collider.material ?? { provenance: 'unmeasured-assumption' }) });
      }
      return;
    }
    case 'object.transform': {
      const node = scene.nodes.find(n => n.id === p.object_id);
      node.transform = readTransform(p.transform, op.op_id);
      for (const collider of scene.colliders) if (collider.nodeId === node.id) { collider.transform.position = cloneJson(node.transform.position); collider.transform.rotation = cloneJson(node.transform.rotation); }
      return;
    }
    case 'object.delete': {
      const i = scene.nodes.findIndex(n => n.id === p.object_id);
      const node = scene.nodes[i];
      // Soft delete keeps the node/reference graph valid. Render/simulation adapters
      // must skip enabled:false; undo can restore the previous snapshot exactly.
      node.enabled = false;
      for (const collider of scene.colliders) if (collider.nodeId === node.id) collider.enabled = false;
      scene.extensions ??= {};
      scene.extensions.tombstones ??= [];
      scene.extensions.tombstones.push({ entityId: node.id, deletedAtRevision: scene.revision + 1, op_id: op.op_id });
      for (const source of scene.audioSources) if (source.spatial?.nodeId === node.id) source.muted = true;
      return;
    }
    case 'sound.add': {
      let assetId;
      if (typeof p.asset_ref === 'string') assetId = p.asset_ref;
      else if (p.asset_ref) {
        const resolved = assetResolver?.(p.asset_ref, { mediaType: 'audio', op_id: op.op_id });
        if (!resolved || resolved.available !== true || typeof resolved.assetId !== 'string') fail('ASSET_UNAVAILABLE', 'Library sound reference is unavailable or not verified.', { op_id: op.op_id });
        assetId = resolved.assetId;
        if (!scene.assets.some(a => a.id === assetId)) scene.assets.push({ id: assetId, mediaType: 'audio', uri: resolved.uri ?? `library://${assetId}`, origin: 'saved-library', status: 'available', ...(resolved.contentHash ? { contentHash: { algorithm: 'sha256', value: resolved.contentHash } } : {}) });
      }
      if (assetId && !scene.assets.some(a => a.id === assetId && a.status === 'available')) fail('ASSET_NOT_FOUND', 'Sound asset is not present and verified in the scene asset table.', { op_id: op.op_id, asset_id: assetId });
      const source = {
        id: p.sound_id, name: p.name ?? p.sound_id,
        source: assetId ? { kind: 'asset', assetRef: assetId } : { kind: 'generated', generator: 'pending-approval', parameters: cloneJson(p.generation_request) },
        timeline: { start: p.start_s ?? 0, ...(p.end_s === undefined ? {} : { end: p.end_s }) },
        gain: p.gain_db === undefined ? 1 : Math.pow(10, p.gain_db / 20),
        loop: p.loop === true,
        spatial: { mode: p.spatial?.mode ?? 'point', ...(p.target_object_id ? { nodeId: p.target_object_id } : {}) },
        effects: [], automation: [],
      };
      scene.audioSources.push(source);
      let track = scene.timeline.tracks.find(t => t.id === 'track-main');
      if (!track) { track = { id: 'track-main', name: 'Main audio', sourceIds: [] }; scene.timeline.tracks.push(track); }
      track.sourceIds.push(source.id);
      return;
    }
    case 'path.animate': {
      const node = scene.nodes.find(n => n.id === p.object_id);
      node.components ??= {};
      node.components.animations ??= [];
      node.components.animations = node.components.animations.filter(x => x.id !== p.op_id);
      node.components.animations.push({ id: `track-${op.op_id}`, property: 'transform.position', interpolation: p.interpolation, keyframes: p.waypoints.map(w => ({ time: w.t_s, value: vecFromArray(w.position_m) })) });
      return;
    }
    case 'world.enter': fail('UNSUPPORTED_CAPABILITY', 'No world runtime adapter is installed; no external tab or runtime is launched.');
    default: fail('UNKNOWN_OPERATION', 'Unsupported operation.', { op_id: op.op_id });
  }
}

function interpolate(a, b, f) {
  if (finite(a) && finite(b)) return a + (b - a) * f;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((v, i) => interpolate(v, b[i], f));
  if (obj(a) && obj(b)) return Object.fromEntries(Object.keys(a).filter(k => k in b).map(k => [k, interpolate(a[k], b[k], f)]));
  return f < 1 ? cloneJson(a) : cloneJson(b);
}
function setAtPath(object, path, value) {
  if (path === 'transform.position') object.transform.position = cloneJson(value);
  else if (path === 'spatial.position') object.spatial.position = cloneJson(value);
}
function evalTrack(target, track, time) {
  const keys = track.keyframes ?? [];
  if (!keys.length) return;
  let a = keys[0], b = keys[keys.length - 1];
  if (time <= a.time) { setAtPath(target, track.property, a.value); return; }
  if (time >= b.time) { setAtPath(target, track.property, b.value); return; }
  for (let i = 0; i < keys.length - 1; i++) if (time >= keys[i].time && time <= keys[i + 1].time) { a = keys[i]; b = keys[i + 1]; break; }
  const x = (time - a.time) / (b.time - a.time);
  const f = track.interpolation === 'hold' ? 0 : track.interpolation === 'smoothstep' ? x * x * (3 - 2 * x) : x;
  setAtPath(target, track.property, interpolate(a.value, b.value, f));
}

export class OperationExecutor {
  #scene; #undo = []; #redo = []; #capabilities; #resolver; #clock; #pendingPreviews; #lastError = null;
  constructor(scene, { capabilities = {}, assetResolver, now = () => new Date().toISOString() } = {}) {
    validateScene(scene, { throwOnError: true });
    this.#scene = cloneJson(scene);
    this.#capabilities = {
      primitives: ['box', 'sphere', 'plane', 'cylinder', 'cone'],
      proceduralGenerators: [],
      worldModes: [],
      ...cloneJson(capabilities),
    };
    this.#resolver = assetResolver; this.#clock = now; this.#pendingPreviews = new Map();
  }
  getScene() { return cloneJson(this.#scene); }
  get revision() { return this.#scene.revision; }
  get hash() { return stableHash(this.#scene); }
  #prunePreviews() {
    const now = Date.now();
    for (const [id, entry] of this.#pendingPreviews) if (now - entry.createdAt > 10 * 60 * 1000) this.#pendingPreviews.delete(id);
    while (this.#pendingPreviews.size >= 32) this.#pendingPreviews.delete(this.#pendingPreviews.keys().next().value);
  }
  discardPreview(patchId) { return this.#pendingPreviews.delete(patchId); }
  previewPlan(plan) {
    this.#prunePreviews();
    this.#lastError = null;
    const errors = validatePlan({ ...plan, mode: 'preview' }, this.#scene, { capabilities: this.#capabilities });
    if (errors.length) fail(errors[0].code, 'Operation plan rejected.', { errors });
    const next = cloneJson(this.#scene);
    for (const op of ops(plan)) applyOne(next, op, { capabilities: this.#capabilities, assetResolver: this.#resolver });
    validateScene(next, { throwOnError: true });
    const patchId = randomId('patch');
    const preview = { ok: true, status: 'preview', patch_id: patchId, scene_id: next.sceneId, base_revision: this.revision, base_hash: this.hash, candidate_hash: stableHash(next), candidate: next, diff: { before: this.getScene(), after: cloneJson(next) } };
    this.#pendingPreviews.set(patchId, { sceneId: next.sceneId, baseRevision: this.revision, baseHash: this.hash, candidateHash: preview.candidate_hash, operationsHash: stableHash(ops(plan)), createdAt: Date.now() });
    return preview;
  }
  applyPlan(plan, { approvedPatchId } = {}) {
    if (plan?.mode !== 'apply') fail('INVALID_PLAN', 'Plan must explicitly request apply after preview approval.');
    const pending = this.#pendingPreviews.get(approvedPatchId);
    if (!pending || pending.sceneId !== this.#scene.sceneId || pending.baseRevision !== this.#scene.revision || pending.baseHash !== this.hash || pending.operationsHash !== stableHash(ops(plan))) {
      this.#lastError = { code: 'APPROVAL_REQUIRED', message: 'A matching fresh preview must be explicitly accepted before apply.' };
      return { ok: false, status: 'rejected', error: { ...this.#lastError }, errors: [{ ...this.#lastError }] };
    }
    const errors = validatePlan(plan, this.#scene, { capabilities: this.#capabilities });
    if (errors.length) fail(errors[0].code, 'Operation plan rejected.', { errors });
    // Re-run preview transformations/resolvers at commit; an asset may disappear
    // between preview and apply. Nothing is mutated until this candidate passes.
    // Commit must replay the exact preview candidate and re-check referenced assets.
    // Never trust caller-supplied diffs/candidate JSON; plan hash and scene base are bound.
    const before = cloneJson(this.#scene);
    const candidate = cloneJson(this.#scene);
    for (const op of ops(plan)) applyOne(candidate, op, { capabilities: this.#capabilities, assetResolver: this.#resolver });
    const candidateHash = stableHash(candidate);
    if (candidateHash !== pending.candidateHash) {
      this.#pendingPreviews.delete(approvedPatchId);
      fail('ASSET_UNAVAILABLE', 'Preview result changed before apply; regenerate preview and review the new candidate.', { approvedPatchId });
    }
    candidate.revision = before.revision + 1;
    candidate.updatedAt = this.#clock();
    validateScene(candidate, { throwOnError: true });
    this.#undo.push(before); this.#redo = [];
    this.#scene = candidate;
    // Preview records are ephemeral in this core; cap memory and prevent accidental
    // reuse if an apply attempt committed successfully.
    this.#pendingPreviews.delete(approvedPatchId);
    this.#lastError = null;
    if (this.#pendingPreviews.size > 32) this.#pendingPreviews.delete(this.#pendingPreviews.keys().next().value);
    return { ok: true, status: 'applied', revision: candidate.revision, hash: this.hash, scene: this.getScene() };
  }
  apply(plan, approval) { return this.applyPlan(plan, approval); }
  lastError() { return this.#lastError ? cloneJson(this.#lastError) : null; }
  undo() {
    if (!this.#undo.length) fail('INVALID_VALUE', 'Nothing to undo.');
    const prev = this.#undo.pop(); this.#redo.push(cloneJson(this.#scene));
    this.#scene = { ...prev, revision: this.#scene.revision + 1, updatedAt: this.#clock() };
    return { ok: true, revision: this.revision, scene: this.getScene() };
  }
  redo() {
    if (!this.#redo.length) fail('INVALID_VALUE', 'Nothing to redo.');
    const next = this.#redo.pop(); this.#undo.push(cloneJson(this.#scene));
    this.#scene = { ...next, revision: this.#scene.revision + 1, updatedAt: this.#clock() };
    return { ok: true, revision: this.revision, scene: this.getScene() };
  }
  evaluateAt(time) {
    if (!finite(time) || time < 0 || time > this.#scene.duration) fail('INVALID_VALUE', 'Time is outside scene duration.');
    const scene = this.getScene();
    // Animate roots first; Three parents then carry child visuals and sound emitters.
    for (const node of scene.nodes) for (const track of node.components?.animations ?? []) evalTrack(node, track, time);
    // Resolve local child transforms to world positions for spatial audio consumers.
    const byId = new Map(scene.nodes.map(n => [n.id, n]));
    for (const node of scene.nodes) {
      if (!node.parentId) continue;
      let parent = byId.get(node.parentId), pos = { ...node.transform.position }, visited = new Set([node.id]);
      while (parent && !visited.has(parent.id)) {
        visited.add(parent.id);
        const yaw = parent.transform.rotation?.y ?? 0, c = Math.cos(yaw), s = Math.sin(yaw);
        const x = pos.x * (parent.transform.scale?.x ?? 1), y = pos.y * (parent.transform.scale?.y ?? 1), z = pos.z * (parent.transform.scale?.z ?? 1);
        pos = { x: parent.transform.position.x + c * x + s * z, y: parent.transform.position.y + y, z: parent.transform.position.z - s * x + c * z };
        parent = parent.parentId ? byId.get(parent.parentId) : null;
      }
      node.worldTransform = { position: pos };
    }
    for (const source of scene.audioSources) for (const track of source.automation ?? []) evalTrack(source, track, time);
    return scene;
  }
  queryAcoustics(source, listener, options) { return querySceneAcoustics(this.#scene, source, listener, options); }
  setRuntimeMode(mode) {
    if (!['edit', 'listen', 'walk'].includes(mode)) fail('INVALID_VALUE', `Unsupported mode ${mode}.`);
    if (mode === 'walk' && !this.#capabilities.worldModes?.includes('walk')) fail('UNSUPPORTED_CAPABILITY', 'Walk mode not registered.');
    return mode;
  }
}

export const queryAcoustics = querySceneAcoustics;
export const SceneEngine = OperationExecutor;
