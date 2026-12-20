/**
 * Occlusion of the direct path.
 *
 * Ported from ORBE `game.js` `updateAudio` (the `spatialMetrics` block) and the
 * material override in `game_edge_diffraction.js`.
 *
 * Three parallel probe rays are cast at -0.22 / 0 / +0.22 m of the source's
 * world X axis; the blocked fraction drives an equal-power style gain and a
 * distance-plus-shadow lowpass. This is a ray-count heuristic, NOT a
 * transmission solver.
 *
 * Units: metres in; `gain` and `airGain` linear amplitude; `cutoff` Hz.
 */

import { EDGE_MATERIALS } from './constants.js';
import { segmentOccluded } from './geometry.js';
import { dist } from './vec.js';

/** Probe offsets along world X, in metres (original: `[-.22, 0, .22]`). */
export const OCCLUSION_PROBES = [-0.22, 0, 0.22];

/**
 * @param {object} args
 * @param {number[]} args.source
 * @param {number[]} args.listener
 * @param {object[]} [args.solids]
 * @param {number[]} [args.probes]
 * @returns {{
 *   distance:number, blockedProbes:number, occlusion:number,
 *   gain:number, cutoff:number, airGain:number, blocked:boolean
 * }}
 *   `occlusion` is the blocked fraction in [0, 1]; `gain` = 0.22^fraction.
 */
export function computeOcclusion({ source, listener, solids = [], probes = OCCLUSION_PROBES }) {
  const distance = dist(source, listener);
  let blockedProbes = 0;
  for (const side of probes) {
    const probe = [source[0] + side, source[1], source[2]];
    if (segmentOccluded(probe, listener, solids)) blockedProbes++;
  }
  const fraction = blockedProbes / probes.length;
  const airGain = Math.exp(-Math.max(0, distance - 2) / 55);
  const cutoff = Math.max(700, 19000 * Math.exp(-distance / 42) * (1 - 0.94 * fraction));
  return {
    distance,
    blockedProbes,
    occlusion: fraction,
    gain: Math.pow(0.22, fraction),
    cutoff,
    airGain,
    blocked: blockedProbes > 0,
  };
}

/**
 * Occluder material for the closest solid on the direct path.
 * Used to bias the occlusion lowpass toward the material's own corner frequency.
 *
 * @param {number[]} source
 * @param {number[]} listener
 * @param {object[]} solids
 * @returns {{hz:number, gain:number}|null} null when nothing blocks
 */
export function closestOccluderMaterial(source, listener, solids = []) {
  const hit = solids.find((x) => segmentOccluded(source, listener, [x]));
  if (!hit) return null;
  return EDGE_MATERIALS[hit.material] || EDGE_MATERIALS.masonry;
}

/**
 * Material-biased occlusion parameters (the non-compatibility branch of
 * `game_edge_diffraction.js`).
 *
 * @param {number} fraction  blocked fraction from `computeOcclusion`
 * @param {{hz:number, gain:number}} material  from `closestOccluderMaterial`
 * @returns {{gain:number, cutoff:number}}
 */
export function materialOcclusion(fraction, material) {
  const m = material || EDGE_MATERIALS.masonry;
  return {
    gain: Math.pow(m.gain, fraction),
    cutoff: m.hz + (1 - fraction) * 4500,
  };
}
