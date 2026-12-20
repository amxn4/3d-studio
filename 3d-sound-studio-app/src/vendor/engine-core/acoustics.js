const SPEED_OF_SOUND_MPS = 343;
const MAX_COLLIDERS = 128;
const MAX_PATHS = 16;
const MAX_DISTANCE_M = 500;
const DEFAULT_MAX_PATHS = 8;
const DEFAULT_MAX_DISTANCE_M = 100;
const DEFAULT_REFLECTION_ENERGY_BUDGET = 0.35;
// Placeholder material absorption only; 0.35 is an unmeasured mid-band assumption, not a physical measurement.
const DEFAULT_ABSORPTION_COEFFICIENT = 0.35;
const BLOCKED_DIRECT_GAIN = 0.22;
const BLOCKED_DIRECT_CUTOFF_HZ = 1200;
const CLEAR_DIRECT_CUTOFF_HZ = 20000;
const GEOMETRY_EPSILON = 1e-8;
const AXES = ['x', 'y', 'z'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function validatePoint(value, label) {
  if (!isObject(value) || !AXES.every((axis) => finite(value[axis]))) {
    throw new TypeError(`${label} must be a finite {x,y,z} point in metres.`);
  }
  return [value.x, value.y, value.z];
}

function validateOptions(options = {}) {
  if (!isObject(options)) throw new TypeError('options must be an object.');
  const maxPaths = options.maxPaths ?? DEFAULT_MAX_PATHS;
  const maxDistance = options.maxDistance ?? DEFAULT_MAX_DISTANCE_M;
  const energyBudget = options.reflectionEnergyBudget ?? DEFAULT_REFLECTION_ENERGY_BUDGET;
  if (!finite(maxPaths)) throw new TypeError('options.maxPaths must be a finite number.');
  if (!finite(maxDistance)) throw new TypeError('options.maxDistance must be a finite number.');
  if (!finite(energyBudget)) throw new TypeError('options.reflectionEnergyBudget must be a finite number.');
  return {
    maxPaths: Math.floor(clamp(maxPaths, 0, MAX_PATHS)),
    maxDistance: clamp(maxDistance, 0, MAX_DISTANCE_M),
    reflectionEnergyBudget: clamp(energyBudget, 0, 1),
  };
}

function normalizeColliders(scene) {
  if (!isObject(scene)) throw new TypeError('scene must be an object.');
  if (scene.colliders !== undefined && !Array.isArray(scene.colliders)) {
    throw new TypeError('scene.colliders must be an array when provided.');
  }
  const colliders = scene.colliders ?? [];
  const warnings = [];
  const valid = [];
  for (const collider of colliders) {
    if (!isObject(collider) || typeof collider.id !== 'string' || !collider.id || collider.shape !== 'box' || collider.acoustic !== true || collider.enabled === false) continue;
    const t = collider.transform;
    if (!isObject(t) || !isObject(t.position) || !isObject(t.scale)
      || !AXES.every((axis) => finite(t.position[axis]) && finite(t.scale[axis]) && t.scale[axis] > 0)) continue;
    const rotation = isObject(t.rotation) ? t.rotation : {};
    if (AXES.some((axis) => rotation[axis] !== undefined && !finite(rotation[axis]))) continue;
    if (Math.abs(rotation.x ?? 0) > GEOMETRY_EPSILON || Math.abs(rotation.z ?? 0) > GEOMETRY_EPSILON) {
      warnings.push({
        code: 'UNSUPPORTED_COLLIDER_ROTATION',
        colliderId: collider.id,
        message: 'Acoustic box colliders support yaw-only rotation (rotation.y); nonzero rotation.x or rotation.z is skipped.',
      });
      continue;
    }
    valid.push({
      id: collider.id,
      original: collider,
      center: [t.position.x, t.position.y, t.position.z],
      size: [t.scale.x, t.scale.y, t.scale.z],
      yaw: rotation.y ?? 0,
    });
  }
  valid.sort((a, b) => a.id.localeCompare(b.id));
  if (valid.length > MAX_COLLIDERS) {
    warnings.push({
      code: 'COLLIDER_LIMIT',
      message: `Only the first ${MAX_COLLIDERS} acoustic box colliders by ID are considered.`,
      limit: MAX_COLLIDERS,
      omitted: valid.length - MAX_COLLIDERS,
    });
    valid.length = MAX_COLLIDERS;
  }
  warnings.sort((a, b) => (a.colliderId ?? '').localeCompare(b.colliderId ?? '') || a.code.localeCompare(b.code));
  return { colliders: valid, warnings };
}

function worldToLocal(point, collider) {
  const dx = point[0] - collider.center[0];
  const dz = point[2] - collider.center[2];
  const c = Math.cos(collider.yaw);
  const s = Math.sin(collider.yaw);
  return [c * dx - s * dz, point[1] - collider.center[1], s * dx + c * dz];
}

function localToWorld(point, collider) {
  const c = Math.cos(collider.yaw);
  const s = Math.sin(collider.yaw);
  return [
    collider.center[0] + c * point[0] + s * point[2],
    collider.center[1] + point[1],
    collider.center[2] - s * point[0] + c * point[2],
  ];
}

// Returns the closed segment's box interval in local coordinates, or null.
function segmentBoxInterval(a, b, collider) {
  const p0 = worldToLocal(a, collider);
  const p1 = worldToLocal(b, collider);
  let lo = 0;
  let hi = 1;
  for (let axis = 0; axis < 3; axis += 1) {
    const half = collider.size[axis] / 2;
    const delta = p1[axis] - p0[axis];
    if (Math.abs(delta) < GEOMETRY_EPSILON) {
      if (p0[axis] < -half - GEOMETRY_EPSILON || p0[axis] > half + GEOMETRY_EPSILON) return null;
      continue;
    }
    let near = (-half - p0[axis]) / delta;
    let far = (half - p0[axis]) / delta;
    if (near > far) [near, far] = [far, near];
    lo = Math.max(lo, near);
    hi = Math.min(hi, far);
    if (lo > hi + GEOMETRY_EPSILON) return null;
  }
  if (hi < -GEOMETRY_EPSILON || lo > 1 + GEOMETRY_EPSILON) return null;
  return [clamp(lo, 0, 1), clamp(hi, 0, 1)];
}

// Treat a mere touch at either segment endpoint as clear. A segment that enters
// the box before reaching its endpoint remains blocked, including for the
// reflector itself; this permits the intended wall-face bounce but not tunneling.
function segmentIsBlocked(a, b, colliders) {
  for (const collider of colliders) {
    const interval = segmentBoxInterval(a, b, collider);
    if (!interval) continue;
    if (interval[1] - interval[0] > GEOMETRY_EPSILON
      && interval[1] > GEOMETRY_EPSILON
      && interval[0] < 1 - GEOMETRY_EPSILON) return true;
  }
  return false;
}

function distance(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

function pointObject(point) {
  return { x: point[0], y: point[1], z: point[2] };
}

function normalizeMaterial(collider) {
  const input = collider.original.material;
  const material = isObject(input) ? { ...input } : (typeof input === 'string' ? { name: input } : {});
  const alpha = material.absorptionCoefficient ?? material.absorption ?? material.alpha;
  const absorptionCoefficient = finite(alpha) ? clamp(alpha, 0, 1) : DEFAULT_ABSORPTION_COEFFICIENT;
  return {
    ...material,
    absorptionCoefficient,
    reflectivity: 1 - absorptionCoefficient,
    provenance: 'unmeasured-assumption',
  };
}

function reflectSourceAcrossFace(sourceLocal, axis, faceCoordinate) {
  const image = [...sourceLocal];
  image[axis] = 2 * faceCoordinate - sourceLocal[axis];
  return image;
}

function faceName(axis, sign) {
  return `${AXES[axis]}${sign < 0 ? '-' : '+'}`;
}

function candidatesForCollider(source, listener, collider, maxDistance, allColliders) {
  const sourceLocal = worldToLocal(source, collider);
  const listenerLocal = worldToLocal(listener, collider);
  const candidates = [];
  for (let axis = 0; axis < 3; axis += 1) {
    const half = collider.size[axis] / 2;
    const tangentAxes = AXES.map((_, i) => i).filter((i) => i !== axis);
    for (const sign of [-1, 1]) {
      const plane = sign * half;
      const imageLocal = reflectSourceAcrossFace(sourceLocal, axis, plane);
      const denom = listenerLocal[axis] - imageLocal[axis];
      if (Math.abs(denom) < GEOMETRY_EPSILON) continue;
      const t = (plane - imageLocal[axis]) / denom;
      if (t < -GEOMETRY_EPSILON || t > 1 + GEOMETRY_EPSILON) continue;
      const bounceLocal = imageLocal.map((value, i) => value + (listenerLocal[i] - value) * t);
      if (tangentAxes.some((i) => Math.abs(bounceLocal[i]) > collider.size[i] / 2 + GEOMETRY_EPSILON)) continue;
      bounceLocal[axis] = plane;
      const bounce = localToWorld(bounceLocal, collider);
      const pathDistance = distance(source, bounce) + distance(bounce, listener);
      if (!Number.isFinite(pathDistance) || pathDistance > maxDistance + GEOMETRY_EPSILON) continue;
      if (segmentIsBlocked(source, bounce, allColliders) || segmentIsBlocked(bounce, listener, allColliders)) continue;
      const material = normalizeMaterial(collider);
      const distanceGain = 1 / Math.max(1, pathDistance);
      const gain = Math.sqrt(material.reflectivity) * distanceGain;
      candidates.push({
        id: `reflection:${collider.id}:${faceName(axis, sign)}`,
        order: 1,
        points: [pointObject(source), pointObject(bounce), pointObject(listener)],
        distance: pathDistance,
        delaySeconds: pathDistance / SPEED_OF_SOUND_MPS,
        gain,
        material,
        approximation: 'image-source-box',
        _energy: gain * gain,
      });
    }
  }
  return candidates;
}

function solveReflectionsValidated(source, listener, colliders, options) {
  if (options.maxPaths === 0 || options.reflectionEnergyBudget === 0) return { paths: [], totalReflectionEnergy: 0 };
  const candidates = [];
  for (const collider of colliders) candidates.push(...candidatesForCollider(source, listener, collider, options.maxDistance, colliders));
  candidates.sort((a, b) => b._energy - a._energy || a.id.localeCompare(b.id));
  const selected = candidates.slice(0, options.maxPaths);
  const rawEnergy = selected.reduce((sum, path) => sum + path._energy, 0);
  const scale = rawEnergy > options.reflectionEnergyBudget
    ? Math.sqrt(options.reflectionEnergyBudget / rawEnergy)
    : 1;
  let totalReflectionEnergy = 0;
  const paths = selected.map((candidate) => {
    const gain = candidate.gain * scale;
    totalReflectionEnergy += gain * gain;
    const { _energy, ...path } = candidate;
    return { ...path, gain };
  });
  return { paths, totalReflectionEnergy };
}

/**
 * Return bounded first-order image-source candidates for yaw-only acoustic boxes.
 * Material absorption is an explicit unmeasured assumption, never a measured value.
 */
export function solveEarlyReflections(scene, sourceWorld, listenerWorld, options = {}) {
  const source = validatePoint(sourceWorld, 'sourceWorld');
  const listener = validatePoint(listenerWorld, 'listenerWorld');
  const limits = validateOptions(options);
  const { colliders } = normalizeColliders(scene);
  return solveReflectionsValidated(source, listener, colliders, limits).paths;
}

/**
 * Query approximate direct visibility and first-order reflections in canonical metres.
 * No renderer, DOM, WebAudio, Three.js, or network dependency is used.
 */
export function queryAcoustics(scene, sourceWorld, listenerWorld, options = {}) {
  const source = validatePoint(sourceWorld, 'sourceWorld');
  const listener = validatePoint(listenerWorld, 'listenerWorld');
  const limits = validateOptions(options);
  const { colliders, warnings } = normalizeColliders(scene);
  const directDistance = distance(source, listener);
  if (!Number.isFinite(directDistance)) throw new TypeError('sourceWorld and listenerWorld are too far apart to represent a finite distance.');
  const occluded = segmentIsBlocked(source, listener, colliders);
  const freeFieldGain = 1 / Math.max(1, directDistance); // 1 m reference distance; simple inverse-distance amplitude.
  const gain = occluded ? freeFieldGain * BLOCKED_DIRECT_GAIN : freeFieldGain;
  const cutoffHz = occluded ? BLOCKED_DIRECT_CUTOFF_HZ : CLEAR_DIRECT_CUTOFF_HZ;
  const directPath = occluded ? null : {
    id: 'direct',
    order: 0,
    points: [pointObject(source), pointObject(listener)],
    distance: directDistance,
    delaySeconds: directDistance / SPEED_OF_SOUND_MPS,
    gain: freeFieldGain,
    cutoffHz,
    approximation: 'direct-segment-box-visibility',
  };
  const reflectionResult = solveReflectionsValidated(source, listener, colliders, limits);
  const diffraction = occluded ? {
    status: 'not-implemented',
    implemented: false,
    note: 'Edge diffraction is not implemented; only the coarse blocked-direct attenuation placeholder is reported.',
  } : null;
  return {
    direct: !occluded,
    directPath,
    occluded,
    distance: directDistance,
    delaySeconds: directDistance / SPEED_OF_SOUND_MPS,
    gain,
    cutoffHz,
    reflections: reflectionResult.paths,
    paths: reflectionResult.paths,
    totalReflectionEnergy: reflectionResult.totalReflectionEnergy,
    diffraction,
    warnings,
    limits: { ...limits, maxColliders: MAX_COLLIDERS },
    speedOfSoundMps: SPEED_OF_SOUND_MPS,
    approximation: 'yaw-only box geometry; unmeasured material assumptions; not a wave solver',
  };
}
