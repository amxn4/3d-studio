/**
 * Box / segment geometry primitives.
 *
 * Ported 1:1 from ORBE `acoustic_diffraction.js` and `reflection_geometry.js`.
 * Pure functions, no globals, no `three`.
 *
 * Coordinate convention: +Y up, -Z forward, right-handed, metres.
 *
 * Box shapes accepted everywhere:
 *  - Axis aligned:            `{ min:[x,y,z], max:[x,y,z] }`
 *  - Rotated about Y:         `{ center:[x,y,z], localMin:[x,y,z], localMax:[x,y,z], rotationY:rad, min?:…, max?:… }`
 * The `localMin`/`localMax` form is tested in box-local space; `min`/`max`
 * are then ignored by the intersection test (same as the original code).
 */

import { add, clamp, dist, len, scale, sub } from './vec.js';

/** World point -> box-local point (rotates by -rotationY around Y, then translates). */
export const local = (p, w) => {
  if (!w.center) return p;
  const d = sub(p, w.center);
  const rot = w.rotationY || 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [c * d[0] - s * d[2], d[1], s * d[0] + c * d[2]];
};

/** Box-local point -> world point. */
export const world = (p, w) => {
  if (!w.center) return p;
  const rot = w.rotationY || 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [w.center[0] + c * p[0] + s * p[2], w.center[1] + p[1], w.center[2] - s * p[0] + c * p[2]];
};

/**
 * Does the segment a->b intersect the box?
 *
 * The segment is shortened by a tiny epsilon at the *far* end so that a source
 * embedded in, or exactly on, a solid does not cast a fake occlusion. The
 * near endpoint is kept (deliberate: a speaker inside a wall must still be
 * considered blocked for its own reflections).
 */
export function segmentHitsBox(a, b, box) {
  let pA = a;
  let pB = b;
  let bMin = box.min;
  let bMax = box.max;
  if (box.center && box.localMin && box.localMax) {
    pA = local(a, box);
    pB = local(b, box);
    bMin = box.localMin;
    bMax = box.localMax;
  }
  if (!bMin || !bMax) return false;

  const delta = sub(pB, pA);
  const length = len(delta);
  if (length < 0.0001) return false;

  let lo = 0;
  let hi = 1 - Math.min(0.002 / length, 0.001);

  for (let k = 0; k < 3; k++) {
    if (Math.abs(delta[k]) < 1e-10) {
      if (pA[k] < bMin[k] || pA[k] > bMax[k]) return false;
      continue;
    }
    let t1 = (bMin[k] - pA[k]) / delta[k];
    let t2 = (bMax[k] - pA[k]) / delta[k];
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    lo = Math.max(lo, t1);
    hi = Math.min(hi, t2);
    if (lo > hi) return false;
  }
  return hi >= 0 && lo <= hi;
}

/** True if ANY box occludes the segment a->b. */
export function segmentOccluded(a, b, solids) {
  if (!solids || solids.length === 0) return false;
  return solids.some((box) => segmentHitsBox(a, b, box));
}

/**
 * Occlusion test on a segment shortened by `eps` at BOTH ends.
 * Used to avoid false self-hits on edge vertices of the very box being diffracted around.
 */
export function openSegmentOccluded(a, b, solids, eps = 0.02) {
  const delta = sub(b, a);
  const d = len(delta);
  if (d <= eps * 2) return false;
  const pA = add(a, scale(delta, eps / d));
  const pB = sub(b, scale(delta, eps / d));
  return segmentOccluded(pA, pB, solids);
}

/** Ranges that intersect the box surface, used by the image-source solver. */
export function boxBounds(box) {
  if (box.center && box.localMin && box.localMax) {
    return { min: box.localMin, max: box.localMax, isLocal: true };
  }
  return { min: box.min, max: box.max, isLocal: false };
}

/** The 12 edges of a box, as world-space segments `{p1, p2, box}`. */
export function getBoxEdges(box) {
  let min = box.min;
  let max = box.max;
  if (box.center && box.localMin && box.localMax) {
    min = box.localMin;
    max = box.localMax;
  }
  if (!min || !max) return [];

  const c = [
    [min[0], min[1], min[2]],
    [max[0], min[1], min[2]],
    [min[0], max[1], min[2]],
    [max[0], max[1], min[2]],
    [min[0], min[1], max[2]],
    [max[0], min[1], max[2]],
    [min[0], max[1], max[2]],
    [max[0], max[1], max[2]],
  ];

  const edgeIndices = [
    [0, 2], [1, 3], [4, 6], [5, 7],
    [2, 3], [3, 7], [7, 6], [6, 2],
    [0, 1], [1, 5], [5, 4], [4, 0],
  ];

  const rotated = !!(box.center && box.localMin && box.localMax);
  return edgeIndices.map(([i1, i2]) => {
    let p1 = c[i1];
    let p2 = c[i2];
    if (rotated) {
      p1 = world(p1, box);
      p2 = world(p2, box);
    }
    return { p1, p2, box };
  });
}

/**
 * Push a diffraction point outward from the box centre so the two rays clear
 * both faces. Amount is 0.08 m plus 0.6x the box's smallest dimension.
 */
export function nudgeOutward(p, box) {
  let bCenter = box.center;
  let bMin = box.min;
  let bMax = box.max;
  if (box.center && box.localMin && box.localMax) {
    bMin = box.localMin;
    bMax = box.localMax;
  }
  if (!bCenter && bMin && bMax) {
    bCenter = scale(add(bMin, bMax), 0.5);
  }
  if (!bCenter || !bMin || !bMax) return p;
  const boxThickness = Math.min(
    Math.abs(bMax[0] - bMin[0]),
    Math.abs(bMax[1] - bMin[1]),
    Math.abs(bMax[2] - bMin[2]),
  );
  const dir = sub(p, bCenter);
  const length = len(dir);
  if (length < 1e-6) return p;
  const nudge = 0.08 + 0.6 * boxThickness;
  return add(p, scale(dir, nudge / length));
}

/**
 * Point on segment A-B minimising dist(S,P)+dist(P,L) via ternary search.
 * 24 iterations, exactly as in the original.
 */
export function findEdgeDiffractionPoint(S, L, A, B) {
  let low = 0;
  let high = 1;
  const BA = sub(B, A);
  for (let i = 0; i < 24; i++) {
    const m1 = low + (high - low) / 3;
    const m2 = high - (high - low) / 3;
    const p1 = add(A, scale(BA, m1));
    const p2 = add(A, scale(BA, m2));
    const d1 = dist(S, p1) + dist(p1, L);
    const d2 = dist(S, p2) + dist(p2, L);
    if (d1 < d2) {
      high = m2;
    } else {
      low = m1;
    }
  }
  const tOpt = (low + high) / 2;
  return add(A, scale(BA, tOpt));
}

/** Squared distance, handy for cheap comparisons. */
export const distSq = (a, b) => {
  const d0 = a[0] - b[0];
  const d1 = a[1] - b[1];
  const d2 = a[2] - b[2];
  return d0 * d0 + d1 * d1 + d2 * d2;
};

export { clamp };
