/**
 * First-order finite-box image-source acoustics.
 *
 * Ported 1:1 from ORBE `reflection_geometry.js`. The numeric behaviour is
 * unchanged: same absorption table handling, same grazing-edge weight, same
 * specular factor, same aggregate energy budget.
 *
 * Units: metres in, seconds out (`delay`), linear amplitude gains out (`gain`).
 * `lowDb` / `highDb` are dB RELATIVE to the mid band, meant for shelf filters.
 *
 * Approximations (see README.md): single bounce only, perfectly specular
 * reflection off a finite box facet with a clearance-based edge weight, and a
 * fabricated absorption table. This is NOT wave-based acoustics.
 */

import { MATERIAL_BANDS, SCATTERING, SPEED_OF_SOUND } from './constants.js';
import { boxBounds, local, segmentHitsBox, world } from './geometry.js';
import { dist, freeField } from './vec.js';

/**
 * Resolve a wall's six-band absorption vector.
 * `wall.absorption` may be 6 bands (used directly) or a legacy 3-band vector
 * (duplicated into 6: [a0,a0,a1,a1,a2,a2]).
 */
export function absorptionBands(wall) {
  const raw = wall.absorption || MATERIAL_BANDS[wall.material] || MATERIAL_BANDS.masonry;
  if (raw.length === 6) return raw;
  return [raw[0], raw[0], raw[1], raw[1], raw[2], raw[2]];
}

/**
 * Solve first-order reflections of `source` off every reflective box in
 * `solids`, as seen from `listener`.
 *
 * @param {number[]} source      source position [x,y,z], metres
 * @param {number[]} listener    listener position [x,y,z], metres
 * @param {object[]} solids      boxes; only `reflective === true` ones reflect.
 *                               `{min,max}` or `{center,localMin,localMax,rotationY}`,
 *                               plus `material`, optional `absorption[6]`, `id`.
 * @param {object}   [options]
 * @param {number}   [options.limit=4]        max taps kept (highest gain first)
 * @param {number}   [options.maxPath=90]     max total path length, metres
 * @param {number}   [options.budgetRatio=0.42] aggregate energy budget fraction
 * @returns {Array<{
 *   id:string, bounce:number[], path:number, delay:number, gain:number,
 *   edgeWeight:number, specular:number, lowDb:number, highDb:number,
 *   material:string, sixBandGains:number[], pressureScale:number
 * }>}
 */
export function solveReflections(source, listener, solids, options = {}) {
  const { limit = 4, maxPath = 90, budgetRatio = 0.42 } = options;
  const found = [];
  if (!solids) return [];

  for (let i = 0; i < solids.length; i++) {
    const original = solids[i];
    if (!original.reflective) continue;

    const S = original.center ? local(source, original) : source;
    const L = original.center ? local(listener, original) : listener;
    const wall = original.center
      ? { ...original, min: original.localMin, max: original.localMax }
      : original;
    if (!wall.min || !wall.max) continue;

    for (let axis = 0; axis < 3; axis++) {
      for (const side of [-1, 1]) {
        const value = side < 0 ? wall.min[axis] : wall.max[axis];
        // Both endpoints must be on the same side of the facet, with 2 mm grace.
        if ((S[axis] - value) * side <= 0.002 || (L[axis] - value) * side <= 0.002) continue;

        const image = S.slice();
        image[axis] = 2 * value - S[axis];
        const denominator = L[axis] - image[axis];
        if (Math.abs(denominator) < 1e-9) continue;

        const t = (value - image[axis]) / denominator;
        if (t <= 0 || t >= 1) continue;

        let bounce = image.map((v, k) => v + t * (L[k] - v));
        // The bounce must land inside the finite facet.
        if (bounce.some((v, k) => k !== axis && (v < wall.min[k] - 0.00001 || v > wall.max[k] + 0.00001))) continue;

        const bounceLocal = bounce.slice();
        if (original.center) bounce = world(bounce, original);

        const path = dist(source, bounce) + dist(bounce, listener);
        if (path > maxPath || path < 0.02) continue;

        // Both legs are tested against every solid, so a bounce hidden behind
        // another wall is discarded.
        if (
          solids.some(
            (other) => segmentHitsBox(source, bounce, other) || segmentHitsBox(listener, bounce, other),
          )
        ) continue;

        const bands = absorptionBands(wall);
        const alpha = bands.map((a) => Math.max(0, Math.min(0.98, a)));
        // Energy absorption -> pressure reflection coefficient.
        const sixBandGains = alpha.map((a) => Math.sqrt(1 - a));
        const reflection = [
          (sixBandGains[0] + sixBandGains[1]) * 0.5,
          (sixBandGains[2] + sixBandGains[3]) * 0.5,
          (sixBandGains[4] + sixBandGains[5]) * 0.5,
        ];
        const attenuation = freeField(path);

        // A small facet, or a bounce grazing the facet boundary, must not act
        // like an infinite perfect mirror.
        const clearance = Math.min(
          ...[0, 1, 2]
            .filter((k) => k !== axis)
            .map((k) => Math.max(0, Math.min(bounceLocal[k] - wall.min[k], wall.max[k] - bounceLocal[k]))),
        );
        const edgeWeight = Math.min(1, Math.sqrt(clearance / (0.13 + 0.035 * path)));
        const specular = Math.sqrt(1 - (SCATTERING[wall.material] ?? SCATTERING.masonry));

        found.push({
          id: `${String(wall.id ?? i)}:${axis}:${side}`,
          bounce,
          path,
          delay: path / SPEED_OF_SOUND,
          gain: attenuation * reflection[1] * specular * edgeWeight,
          edgeWeight,
          specular,
          lowDb: 20 * Math.log10(reflection[0] / reflection[1]),
          highDb: 20 * Math.log10(reflection[2] / reflection[1]),
          material: wall.material || 'masonry',
          sixBandGains,
        });
      }
    }
  }

  // Perceptual safety budget: cap the aggregate energy of early echoes relative
  // to the unoccluded free-field direct sound. Not a measured calibration.
  const chosen = found.sort((a, b) => b.gain - a.gain).slice(0, limit);
  const sum = chosen.reduce((total, p) => total + p.gain, 0);
  const budget = freeField(dist(source, listener)) * Math.max(0, Math.min(1, budgetRatio));
  // Also protects against correlated paths that would add in pressure.
  const scaleFactor = sum > budget && budget >= 0 ? budget / sum : 1;
  return chosen.map((p) => ({ ...p, gain: p.gain * scaleFactor, pressureScale: scaleFactor }));
}
