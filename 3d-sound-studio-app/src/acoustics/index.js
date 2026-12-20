/**
 * Public entry point: `computeSpatialAcoustics`.
 *
 * This is the single call the React/Three app needs. It runs the ported ORBE
 * geometric chain in one pass and returns plain data — no Web Audio nodes, no
 * `three` objects, no gameplay globals.
 *
 * Coordinate convention: +Y up, -Z forward, right-handed, metres.
 *
 * NOT full-wave simulation. Every number below comes from
 *  - first-order image-source reflections off finite boxes,
 *  - a knife-edge excess-path diffraction estimate,
 *  - an empirical three-band screen model,
 *  - Sabine RT60 with a fabricated absorption table.
 * See README.md for the full list of approximations.
 */

import { EDGE_MATERIALS, SPEED_OF_SOUND } from './constants.js';
import { computeOcclusion, closestOccluderMaterial, materialOcclusion } from './occlusion.js';
import { findHybridPath } from './hybrid.js';
import { solveReflections } from './reflection.js';
import { solveBinaural } from './binaural.js';
import { lateReverbSend, portalPathCoupling } from './lateReverb.js';
import { portalCoupling } from './room.js';
import { headShadow as headShadowFor } from './headShadow.js';
import {
  clamp,
  dot,
  listenerBasis,
  normalize,
  panFromDirection,
  sub,
  toVec3,
} from './vec.js';

/**
 * Normalise the `rooms` argument.
 *
 * Accepts either a bare array of solids, or an object:
 * `{ solids, blockers, reflective, sourceRoom, listenerRoom, indoor, roomAt }`.
 * Solids without geometry are dropped (a wall with no box cannot occlude).
 */
function normalizeRooms(rooms) {
  if (Array.isArray(rooms)) {
    const solids = rooms.filter(Boolean).filter((s) => (s.min && s.max) || (s.center && s.localMin));
    return { solids, blockers: solids, indoor: false, sourceRoom: null, listenerRoom: null, roomAt: null };
  }
  const o = rooms || {};
  const solids = (o.solids || o.colliders || []).filter(Boolean).filter(
    (s) => (s.min && s.max) || (s.center && s.localMin),
  );
  // `blockers` may exclude things that reflect but must not occlude.
  const blockersRaw = o.blockers || solids;
  const blockers = blockersRaw.filter(Boolean).filter(
    (s) => (s.min && s.max) || (s.center && s.localMin),
  );
  return {
    solids,
    blockers,
    indoor: !!o.indoor,
    sourceRoom: o.sourceRoom || null,
    listenerRoom: o.listenerRoom || null,
    roomAt: typeof o.roomAt === 'function' ? o.roomAt : null,
  };
}

/** Convert a reflection tap into a stereo-ready descriptor. */
function describeTap(tap, listenerPosition, basis) {
  const dir = normalize(sub(tap.bounce, listenerPosition));
  const pan = panFromDirection(dir, basis);
  // Equal-power law; the original used a PannerNode, this is its L/R equivalent.
  const theta = ((pan + 1) * Math.PI) / 4;
  return {
    id: tap.id,
    bounce: tap.bounce,
    pathLength: tap.path,
    delaySeconds: tap.delay,
    gain: tap.gain,
    pan,
    leftGain: Math.cos(theta),
    rightGain: Math.sin(theta),
    lowDb: tap.lowDb,
    highDb: tap.highDb,
    edgeWeight: tap.edgeWeight,
    specular: tap.specular,
    material: tap.material,
    sixBandGains: tap.sixBandGains,
    pressureScale: tap.pressureScale,
  };
}

/**
 * @param {object} args
 * @param {object} args.listener
 *   `{ position:[x,y,z], quaternion?:[x,y,z,w], yaw?:number, right?/forward?/up?:[x,y,z] }`
 * @param {object} args.source
 *   `{ position:[x,y,z], voiceYaw?:number, cabinGain?:number, cabinCutoff?:number, material?:string }`
 * @param {object|object[]} args.rooms
 *   Array of solids, or `{ solids, blockers, sourceRoom, listenerRoom, indoor, roomAt }`.
 * @param {object} [args.headShadow]
 *   `{ enabled?:boolean, earSpacing?:number, includeEarlyReflections?:boolean }`
 * @param {object} [args.options]
 *   `{ reflectionLimit=4, maxPath=90, budgetRatio, diffraction:{maxPaths,transmissionLossDb,enableTransmission} }`
 * @returns {{
 *   occlusion: object, diffraction: object, reflections: object,
 *   lateReverb: object, ears: object, source: object, distance: number,
 *   speedOfSound: number, approximations: string[]
 * }}
 */
export function computeSpatialAcoustics(args = {}) {
  const listener = args.listener || {};
  const source = args.source || {};
  const headShadowOpts = args.headShadow || {};
  const options = args.options || {};

  const listenerPosition = toVec3(listener.position, [0, 0, 0]);
  const sourcePosition = toVec3(source.position, [0, 0, 0]);
  const basis = listenerBasis(listener);
  const { solids, blockers, indoor, sourceRoom, listenerRoom, roomAt } = normalizeRooms(args.rooms);

  const distance = Math.hypot(
    sourcePosition[0] - listenerPosition[0],
    sourcePosition[1] - listenerPosition[1],
    sourcePosition[2] - listenerPosition[2],
  );

  // --- 1. Occlusion of the direct path (three-probe ray test) ---------------
  const occlusion = computeOcclusion({
    source: sourcePosition,
    listener: listenerPosition,
    solids: blockers,
  });
  const occluderMaterial = closestOccluderMaterial(sourcePosition, listenerPosition, blockers);
  const biased = materialOcclusion(occlusion.occlusion, occluderMaterial);

  // --- 2. Diffraction / portal path (only when the direct line is blocked) --
  let diffraction = {
    active: false,
    kind: null,
    bands: [0, 0, 0],
    midGain: 0,
    lowDb: 0,
    highDb: 0,
    delaySeconds: 0,
    excessPath: 0,
    cornerCount: 0,
    totalPath: 0,
    waypoints: [],
    arrivalPoint: null,
    materialGain: occluderMaterial ? occluderMaterial.gain : EDGE_MATERIALS.masonry.gain,
    materialCutoff: occluderMaterial ? occluderMaterial.hz : EDGE_MATERIALS.masonry.hz,
  };

  const path = findHybridPath(
    sourcePosition,
    listenerPosition,
    blockers,
    sourceRoom,
    listenerRoom,
  );

  if (path) {
    const bands = path.bands || [0, 0, 0];
    const mid = bands[1] ?? 0;
    // Head shadow only dulls the HIGH band of the diffracted arrival.
    const shadowAmount = headShadowOpts.enabled === false
      ? 0
      : (() => {
          const arrival = path.waypoints?.[path.waypoints.length - 2];
          if (!arrival) return 0;
          const dir = normalize(sub(arrival, listenerPosition));
          // Worst ear is the shadowed one; report the shadow of the far side.
          const angle = dot(dir, basis.right);
          return Math.max(headShadowFor(angle, 0).amount, headShadowFor(angle, 1).amount);
        })();
    const high = (bands[2] ?? 0) * (1 - 0.28 * shadowAmount);
    const safeDb = (a, b) => 20 * Math.log10(Math.max(0.001, a) / Math.max(0.001, b));
    const freeField = (d) => Math.min(1, 1.6 / (1.6 + 1.05 * Math.max(0, d - 1.6)));

    diffraction = {
      active: true,
      kind: path.kind,
      bands: bands.slice(0, 3),
      midGain: mid,
      lowDb: safeDb(bands[0], mid),
      highDb: safeDb(high, mid),
      delaySeconds: path.delay,
      excessPath: path.excessPath,
      cornerCount: path.cornerCount,
      totalPath: path.totalPath,
      waypoints: path.waypoints,
      arrivalPoint: path.waypoints?.[path.waypoints.length - 2] || null,
      materialGain: occluderMaterial ? occluderMaterial.gain : EDGE_MATERIALS.masonry.gain,
      materialCutoff: occluderMaterial ? occluderMaterial.hz : EDGE_MATERIALS.masonry.hz,
      // Same cap as the original edge-diffraction gain: an edge must never be
      // louder than a nearby direct source.
      gain: Math.min(
        0.29,
        freeField(path.totalPath) * mid * (headShadowOpts.compatibilityMode ? 1 / Math.sqrt(2) : 1),
      ),
      shadowAmount,
    };
  }

  // --- 3. First-order reflection taps --------------------------------------
  const reflectionLimit = Number.isFinite(options.reflectionLimit) ? options.reflectionLimit : 4;
  const budgetRatio = Number.isFinite(options.budgetRatio) ? options.budgetRatio : indoor ? 0.72 : 0.42;
  const taps = solveReflections(sourcePosition, listenerPosition, solids, {
    limit: reflectionLimit,
    maxPath: Number.isFinite(options.maxPath) ? options.maxPath : 90,
    budgetRatio,
  });
  const reflections = {
    taps: taps.map((t) => describeTap(t, listenerPosition, basis)),
    count: taps.length,
    aggregateGain: taps.reduce((s, t) => s + t.gain, 0),
    budgetRatio,
  };

  // --- 4. Late reverb send --------------------------------------------------
  const coupling = path?.kind === 'portal'
    ? portalPathCoupling(path.totalPath)
    : portalCoupling(sourceRoom, listenerRoom, sourcePosition);
  const lateSend = lateReverbSend({
    coupling,
    distance,
    inRoom: indoor || !!listenerRoom,
    enabled: options.lateReverb !== false,
  });
  const lateReverb = {
    send: lateSend,
    coupling,
    rt60: (listenerRoom && listenerRoom.rt60) || [0, 0, 0],
    portalPath: path?.kind === 'portal' ? { totalPath: path.totalPath } : null,
  };

  // --- 5. Independent ears (compatibility mode) ----------------------------
  const earEnabled = headShadowOpts.enabled !== false;
  const binaural = solveBinaural({
    source: sourcePosition,
    listenerPosition,
    basis,
    solids,
    blockers,
    options: {
      earSpacing: Number.isFinite(headShadowOpts.earSpacing)
        ? headShadowOpts.earSpacing
        : undefined,
      cabinCutoff: Number.isFinite(source.cabinCutoff) ? source.cabinCutoff : 20000,
      cabinGain: Number.isFinite(source.cabinGain) ? Number(source.cabinGain) : 1,
      reflections: earEnabled && headShadowOpts.includeEarlyReflections !== false,
      budgetRatio,
      indoor,
    },
  });

  const ears = {
    enabled: earEnabled,
    left: earEnabled ? binaural.ears[0] : null,
    right: earEnabled ? binaural.ears[1] : null,
    positions: binaural.earPositions,
    early: binaural.early,
    // Convenience: linear gains only, for callers that just want two numbers.
    leftGain: earEnabled ? binaural.ears[0].gain : 0,
    rightGain: earEnabled ? binaural.ears[1].gain : 0,
    interauralDb: earEnabled
      ? 20 * Math.log10(Math.max(1e-9, binaural.ears[0].gain) / Math.max(1e-9, binaural.ears[1].gain))
      : 0,
  };

  // --- 6. Source radiation (voice directivity), when a yaw is supplied ------
  let radiation = null;
  if (Number.isFinite(source.voiceYaw)) {
    const dx = listenerPosition[0] - sourcePosition[0];
    const dz = listenerPosition[2] - sourcePosition[2];
    const d = Math.max(0.001, Math.hypot(dx, dz));
    const yaw = source.voiceYaw;
    const dotv = clamp((Math.sin(yaw) * dx + Math.cos(yaw) * dz) / d, -1, 1);
    const forward = (1 + dotv) * 0.5;
    radiation = {
      gain: 0.35 + 0.65 * forward,
      cutoff: Math.max(1800, Math.min(18000, 18000 * Math.exp(-2.3 * (1 - forward)))),
      angleDegrees: (Math.acos(dotv) * 180) / Math.PI,
    };
  }

  return {
    distance,
    speedOfSound: SPEED_OF_SOUND,
    directDelaySeconds: Math.min(1.95, distance / SPEED_OF_SOUND),
    occlusion: {
      ...occlusion,
      materialBiasedGain: biased.gain,
      materialBiasedCutoff: biased.cutoff,
      occluderMaterial: occluderMaterial || null,
    },
    diffraction,
    reflections,
    lateReverb,
    ears,
    radiation,
    approximations: [
      'Geometric (ray/image-source) model, not full-wave simulation.',
      'Material absorption values are assumed, not measured.',
      'Single-bounce reflections only; no higher-order or diffuse scattering.',
      'Diffraction is a knife-edge excess-path estimate, not UTD or BEM.',
      'Head shadow is a bounded approximation, not a personal HRTF.',
      'Late reverb is a synthetic noise IR from Sabine RT60, not a measured response.',
    ],
  };
}

export default computeSpatialAcoustics;

// Convenience re-exports so app code can import everything from one place.
export { makeRoom, roomParameters, pointInRoom, portalCoupling } from './room.js';
export { solveReflections, absorptionBands } from './reflection.js';
export { solveDiffraction, calculateDiffractionAcoustics } from './diffraction.js';
export {
  shadowBands,
  edgePathBands,
  findPortalPath,
  findHybridPath,
  sourceAndListenerRooms,
  portalPoint,
} from './hybrid.js';
export {
  makeReverbImpulse,
  lateReverbSend,
  portalPathCoupling,
  roomTailRetainMs,
  directDelay,
} from './lateReverb.js';
export { headShadow, voiceRadiation } from './headShadow.js';
export { computeOcclusion, closestOccluderMaterial, materialOcclusion } from './occlusion.js';
export { solveBinaural, computeEar, earPositions } from './binaural.js';
export {
  segmentHitsBox,
  segmentOccluded,
  openSegmentOccluded,
  getBoxEdges,
  local,
  world,
  findEdgeDiffractionPoint,
  nudgeOutward,
} from './geometry.js';
export {
  SPEED_OF_SOUND,
  MATERIAL_BANDS,
  MATERIALS,
  SCATTERING,
  EDGE_MATERIALS,
  ROOM_ABSORPTION,
  EAR_HALF_SPACING,
} from './constants.js';
export { listenerBasis, freeField, dist, panFromDirection, toVec3 } from './vec.js';
