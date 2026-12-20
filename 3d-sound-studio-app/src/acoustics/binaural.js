/**
 * Independent left/right geometrical ears (compatibility mode).
 *
 * Ported 1:1 from ORBE `game_binaural_ears.js`. Instead of one HRTF panner the
 * engine casts two independent rays from two virtual ear positions, applies its
 * own blockage test, its own distance gain and its own head-shadow filter.
 *
 * Approximations: the head is two points 0.175 m apart on the listener's right
 * axis, the torso and pinna are absent, and blockage is a binary ray test with a
 * fixed 0.18 leak. This is NOT a measured HRTF / BRIR.
 *
 * Units: metres in; gains linear; delays seconds; cutoffs Hz.
 */

import { EAR_HALF_SPACING, SPEED_OF_SOUND } from './constants.js';
import { segmentOccluded } from './geometry.js';
import { solveReflections } from './reflection.js';
import { headShadow } from './headShadow.js';
import { dot, dist, normalize, sub } from './vec.js';

/** Ear positions in world space: [left, right]. */
export function earPositions(listenerPosition, basis, earSpacing = EAR_HALF_SPACING) {
  const [x, y, z] = listenerPosition;
  const r = basis.right;
  return [
    [x - r[0] * earSpacing, y - r[1] * earSpacing, z - r[2] * earSpacing],
    [x + r[0] * earSpacing, y + r[1] * earSpacing, z + r[2] * earSpacing],
  ];
}

/** Distance gain used on the dry ear path (identical formula to the original). */
const earDistanceGain = (d) => (d <= 1.6 ? 1 : 1.6 / (1.6 + 1.05 * (d - 1.6)));

/**
 * Compute one ear's direct path.
 *
 * `cutoff` = `min(cabinCutoff, blocked ? 1100 : shadow.cutoff)`.
 * `gain`   = `distanceGain * (blocked ? 0.18 : 1) * shadow.gain * cabinGain / sqrt(2)`
 *
 * @param {object} args
 * @param {number[]} args.source
 * @param {number[]} args.ear
 * @param {number[]} args.listenerPosition  head centre, for the arrival angle
 * @param {object} args.basis               listener orientation
 * @param {0|1} args.side                   0 = left, 1 = right
 * @param {object[]} [args.blockers]
 * @param {number} [args.cabinCutoff=20000]
 * @param {number} [args.cabinGain=1]
 * @returns {{side:number, delay:number, gain:number, cutoff:number,
 *   blocked:boolean, headShadow:number, angle:number}}
 */
export function computeEar({
  source,
  ear,
  listenerPosition,
  basis,
  side,
  blockers = [],
  cabinCutoff = 20000,
  cabinGain = 1,
}) {
  const d = Math.max(0.03, dist(ear, source));
  const blocked = segmentOccluded(source, ear, blockers);
  // Arrival angle on the listener's right axis drives the head shadow.
  const angle = dot(normalize(sub(source, listenerPosition)), basis.right);
  const shadow = headShadow(angle, side);
  const cutoff = Math.min(cabinCutoff, blocked ? 1100 : shadow.cutoff);
  const amp = (earDistanceGain(d) * (blocked ? 0.18 : 1) * shadow.gain * cabinGain) / Math.sqrt(2);
  return {
    side,
    delay: Math.min(1.95, d / SPEED_OF_SOUND),
    gain: amp,
    cutoff,
    blocked,
    headShadow: shadow.amount,
    angle,
  };
}

/**
 * Full binaural solve: two dry ears plus one early reflection per ear.
 *
 * Reflection gain is `path.gain / sqrt(2) * cabinGain` (the /sqrt(2) keeps the
 * two-ear sum from doubling energy versus the mono path).
 *
 * @param {object} args
 * @param {number[]} args.source
 * @param {number[]} args.listenerPosition
 * @param {object} args.basis
 * @param {object[]} [args.solids]     reflective geometry for early taps
 * @param {object[]} [args.blockers]   occluders for the dry path
 * @param {object}   [args.options]
 * @param {number}   [args.options.earSpacing=0.0875]
 * @param {number}   [args.options.cabinCutoff=20000]
 * @param {number}   [args.options.cabinGain=1]
 * @param {boolean}  [args.options.reflections=true]
 * @param {number}   [args.options.budgetRatio=0.42]
 * @param {boolean}  [args.options.indoor=false]
 * @returns {{ears:object[], early:object[], earPositions:number[][]}}
 */
export function solveBinaural({
  source,
  listenerPosition,
  basis,
  solids = [],
  blockers = [],
  options = {},
}) {
  const {
    earSpacing = EAR_HALF_SPACING,
    cabinCutoff = 20000,
    cabinGain = 1,
    reflections = true,
    budgetRatio = 0.42,
    indoor = false,
  } = options;

  const positions = earPositions(listenerPosition, basis, earSpacing);
  const ears = [];
  const early = [];

  for (let side = 0; side < 2; side++) {
    const ear = positions[side];
    ears.push(
      computeEar({
        source,
        ear,
        listenerPosition,
        basis,
        side,
        blockers,
        cabinCutoff,
        cabinGain,
      }),
    );

    if (!reflections) continue;
    const paths = solveReflections(source, ear, solids, {
      limit: 1,
      maxPath: 90,
      budgetRatio: indoor ? 0.72 : budgetRatio,
    });
    const path = paths[0] || null;
    early.push(
      path
        ? {
            side,
            id: path.id,
            bounce: path.bounce,
            delay: path.delay,
            gain: (path.gain / Math.sqrt(2)) * cabinGain,
            lowDb: path.lowDb,
            highDb: path.highDb,
            material: path.material,
          }
        : null,
    );
  }

  return { ears, early, earPositions: positions, cabinCutoff, cabinGain };
}
