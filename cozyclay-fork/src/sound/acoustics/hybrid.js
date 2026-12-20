/**
 * Frequency-dependent edge / open-door shadow model.
 *
 * Ported 1:1 from ORBE `game_hybrid_wave.js` (`shadowBands`, `edgePathBands`,
 * `findPortalPath`, `findHybridPath`).
 *
 * This is an EMPIRICAL three-band screen approximation. It is not a
 * wave-equation solution and not a measured transfer function.
 *
 * Bands are fixed at 125 / 1000 / 4000 Hz. Gains are linear amplitudes.
 */

import { SPEED_OF_SOUND } from './constants.js';
import { openSegmentOccluded, segmentOccluded } from './geometry.js';
import { solveDiffraction } from './diffraction.js';
import { dist } from './vec.js';

/** Band centre frequencies used by the shadow model (Hz). */
export const SHADOW_BANDS_HZ = [125, 1000, 4000];

/**
 * Three-band amplitude gains for a single screen with `excessPath` metres of
 * detour and `cornerCount` corners.
 *
 * Fresnel number `N = 2*excess*f/c`; loss `10*log10(3 + 20*N)` dB, plus a flat
 * 3.5 dB per extra corner. Amplitude = `10^(-lossDb/20)`.
 *
 * @param {number} excessPath  metres
 * @param {number} [cornerCount=1]
 * @returns {number[]} three linear amplitude gains (125, 1000, 4000 Hz)
 */
export function shadowBands(excessPath, cornerCount = 1) {
  const excess = Math.max(0, excessPath);
  const extra = Math.max(0, cornerCount - 1) * 3.5;
  return SHADOW_BANDS_HZ.map((f) => {
    const fresnel = (2 * excess * f) / SPEED_OF_SOUND;
    const lossDb = 10 * Math.log10(3 + 20 * fresnel) + extra;
    return Math.pow(10, -lossDb / 20);
  });
}

/**
 * Band gains for a solved diffraction path.
 *
 * For a 2-corner path each knife edge gets its own geometric excess and the two
 * amplitude responses MULTIPLY (successive obstacles), rather than treating two
 * barriers as one screen.
 *
 * @param {{cornerCount:number, excessPath:number, waypoints:number[][]}} path
 * @returns {number[]} three linear amplitude gains
 */
export function edgePathBands(path) {
  if (path.cornerCount !== 2) return shadowBands(path.excessPath, 1);
  const [s, p1, p2, l] = path.waypoints;
  const first = Math.max(0, dist(s, p1) + dist(p1, p2) - dist(s, p2));
  const second = Math.max(0, dist(p1, p2) + dist(p2, l) - dist(p1, l));
  const a = shadowBands(first);
  const b = shadowBands(second);
  return a.map((v, i) => v * b[i]);
}

/** Portal point of a room, or null when the room has no open, finite entrance. */
export function portalPoint(room) {
  const e = room?.entrance;
  if (!e || !e.open) return null;
  if (!Number.isFinite(e.x) || !Number.isFinite(e.z)) return null;
  // Doorway height is hard-coded to 1.65 m in the original engine.
  return [e.x, 1.65, e.z];
}

const distinctRooms = (a, b) => !a || !b || a.id !== b.id;

/**
 * Path through the open doorways of two rooms.
 *
 * Both passages must be explicitly open; a room without a modelled opening is
 * NOT silently treated as sound-transmitting.
 *
 * @returns {null | {
 *   kind:'portal', waypoints:number[][], cornerCount:number,
 *   totalPath:number, excessPath:number, delay:number
 * }}
 */
export function findPortalPath(source, listener, sourceRoom, listenerRoom, solids) {
  if (!distinctRooms(sourceRoom, listenerRoom)) return null;
  const a = sourceRoom ? portalPoint(sourceRoom) : null;
  const b = listenerRoom ? portalPoint(listenerRoom) : null;
  if ((sourceRoom && !a) || (listenerRoom && !b) || (!a && !b)) return null;

  const interior = [
    source,
    ...(a ? [a] : []),
    ...(b && (!a || dist(a, b) > 0.05) ? [b] : []),
    listener,
  ];

  for (let i = 0; i < interior.length - 1; i++) {
    if (openSegmentOccluded(interior[i], interior[i + 1], solids, 0.035)) return null;
  }

  const total = interior.slice(1).reduce((sum, p, i) => sum + dist(interior[i], p), 0);
  const direct = dist(source, listener);
  if (total > 90 || total < 0.02) return null;

  return {
    kind: 'portal',
    waypoints: interior,
    cornerCount: interior.length - 2,
    totalPath: total,
    excessPath: Math.max(0.001, total - direct),
    delay: total / SPEED_OF_SOUND,
  };
}

/**
 * Best non-direct path when the straight line is blocked.
 *
 * Order of preference: an explicit open portal, then a geometric edge path.
 * Returns null when the direct line is clear or nothing usable was found.
 *
 * @returns {null | object} path with `kind` ('portal' | 'edge') and `bands`
 */
export function findHybridPath(source, listener, solids, sourceRoom, listenerRoom) {
  const boxes = solids || [];
  if (!segmentOccluded(source, listener, boxes)) return null;

  // Explicit open portals take precedence over a geometric corner of the same wall.
  const portal = findPortalPath(source, listener, sourceRoom, listenerRoom, solids);
  if (portal) return { ...portal, bands: shadowBands(portal.excessPath, portal.cornerCount) };

  const search = solveDiffraction(source, listener, solids, {
    maxPaths: 2,
    enableTransmission: false,
  });
  const path = search.paths.find((p) => p.cornerCount > 0);
  return path ? { ...path, kind: 'edge', bands: edgePathBands(path) } : null;
}

/**
 * Room lookup for a source and a listener.
 *
 * The original read the gameplay global (`roomAt(game, …)`). Here the caller
 * supplies a `roomAt(position) => room|null` resolver instead.
 *
 * @param {(p:number[]) => object|null} roomAt
 * @param {number[]} source
 * @param {number[]} listener
 * @returns {[object|null, object|null]} [sourceRoom, listenerRoom]
 */
export function sourceAndListenerRooms(roomAt, source, listener) {
  if (typeof roomAt !== 'function') return [null, null];
  return [roomAt(source), roomAt(listener)];
}
