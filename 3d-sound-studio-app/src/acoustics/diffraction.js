/**
 * Geometric edge diffraction around axis-aligned / Y-rotated boxes.
 *
 * Ported 1:1 from ORBE `acoustic_diffraction.js`. Finds the shortest 1-corner
 * and 2-corner finite-edge paths when the direct line of sight is blocked, and
 * derives a lowpass cutoff plus an amplitude gain from the excess path length.
 *
 * This is a knife-edge / excess-path approximation. It is NOT UTD, NOT a
 * boundary-element solution, and NOT a measured transfer function.
 *
 * Units: metres in, Hz out (`cutoffHz`), seconds out (`delay`), linear
 * amplitude gains out (`gain`, `diffractionGain`, `transmissionGain`).
 */

import { SPEED_OF_SOUND } from './constants.js';
import { add, clamp, dist, scale } from './vec.js';
import {
  findEdgeDiffractionPoint,
  getBoxEdges,
  nudgeOutward,
  openSegmentOccluded,
  segmentHitsBox,
  segmentOccluded,
} from './geometry.js';

/**
 * Cutoff + amplitude for a given excess path.
 *
 * - cutoff: `c / (3.2 * excess + 0.015)`, clamped to [150, 18500] Hz.
 * - diffraction amplitude: `1 / (1 + 2.2*sqrt(excess))`, clamped to [0.02, 0.95].
 * - wall transmission: `10^(-lossDb/20)` (or 0 when disabled).
 * - combined: `hypot(diffraction, transmission)`, clamped to [0.01, 1].
 *
 * @param {number} excessPath   extra path length vs. the straight line, metres
 * @param {number} directDist   straight-line distance, metres (unused numerically, kept for API parity)
 * @param {object} [options]
 * @param {number} [options.transmissionLossDb=25]
 * @param {boolean} [options.enableTransmission=true]
 */
export function calculateDiffractionAcoustics(excessPath, directDist, options = {}) {
  const { transmissionLossDb = 25, enableTransmission = true } = options;

  if (excessPath <= 0.0001) {
    return { cutoffHz: 20000, diffractionGain: 1.0, transmissionGain: 1.0, combinedGain: 1.0 };
  }

  const cutoffHz = clamp(SPEED_OF_SOUND / (3.2 * excessPath + 0.015), 150, 18500);
  const diffractionGain = clamp(1.0 / (1.0 + 2.2 * Math.sqrt(excessPath)), 0.02, 0.95);
  const transmissionGain = enableTransmission ? Math.pow(10, -transmissionLossDb / 20) : 0;
  const combinedGain = clamp(Math.hypot(diffractionGain, transmissionGain), 0.01, 1.0);

  return { cutoffHz, diffractionGain, transmissionGain, combinedGain };
}

/**
 * Main diffraction solver.
 *
 * @param {number[]} source
 * @param {number[]} listener
 * @param {object[]} solids
 * @param {object} [options]
 * @param {number}  [options.maxPaths=2]
 * @param {number}  [options.transmissionLossDb=22]
 * @param {boolean} [options.enableTransmission=true]
 * @returns {{
 *   occluded:boolean, directDistance:number, primaryPath:object,
 *   paths:object[], effectiveGain:number, effectiveLowpassHz:number, delay:number
 * }}
 */
export function solveDiffraction(source, listener, solids, options = {}) {
  const { maxPaths = 2, transmissionLossDb = 22, enableTransmission = true } = options;
  const boxes = solids || [];
  const directDistance = dist(source, listener);
  const isOccluded = segmentOccluded(source, listener, boxes);

  if (!isOccluded) {
    return {
      occluded: false,
      directDistance,
      primaryPath: {
        waypoints: [source, listener],
        cornerCount: 0,
        totalPath: directDistance,
        excessPath: 0,
        delay: directDistance / SPEED_OF_SOUND,
        cutoffHz: 20000,
        gain: 1.0,
      },
      paths: [],
      effectiveGain: 1.0,
      effectiveLowpassHz: 20000,
      delay: directDistance / SPEED_OF_SOUND,
    };
  }

  // Only the first two boxes actually on the line of sight contribute edges.
  const occludingBoxes = boxes.filter((box) => segmentHitsBox(source, listener, box)).slice(0, 2);
  const candidateEdges = [];
  for (const box of occludingBoxes) candidateEdges.push(...getBoxEdges(box));

  const valid1CornerPaths = [];

  for (const edge of candidateEdges) {
    const rawP = findEdgeDiffractionPoint(source, listener, edge.p1, edge.p2);
    const P = nudgeOutward(rawP, edge.box);

    const leg1Blocked = openSegmentOccluded(source, P, boxes);
    const leg2Blocked = openSegmentOccluded(P, listener, boxes);

    if (!leg1Blocked && !leg2Blocked) {
      const pathDist = dist(source, P) + dist(P, listener);
      const excessPath = Math.max(0.001, pathDist - directDistance);
      const acoustics = calculateDiffractionAcoustics(excessPath, directDistance, {
        transmissionLossDb,
        enableTransmission,
      });

      valid1CornerPaths.push({
        waypoints: [source, P, listener],
        cornerCount: 1,
        totalPath: pathDist,
        excessPath,
        delay: pathDist / SPEED_OF_SOUND,
        cutoffHz: acoustics.cutoffHz,
        gain: acoustics.combinedGain,
        diffractionGain: acoustics.diffractionGain,
        transmissionGain: acoustics.transmissionGain,
      });
    }
  }

  valid1CornerPaths.sort((a, b) => a.totalPath - b.totalPath);
  let selectedPaths = valid1CornerPaths.slice(0, maxPaths);

  if (selectedPaths.length < maxPaths && candidateEdges.length > 1) {
    const valid2CornerPaths = [];
    for (let i = 0; i < candidateEdges.length; i++) {
      for (let j = i + 1; j < candidateEdges.length; j++) {
        const e1 = candidateEdges[i];
        const e2 = candidateEdges[j];
        if (e1.box === e2.box) continue; // two distinct obstacles

        const midE2 = scale(add(e1.p1, e1.p2), 0.5);

        // Relax both edge points jointly instead of aiming the first at a fixed
        // midpoint of the second: the least-time route can move on both edges.
        let P1 = nudgeOutward(findEdgeDiffractionPoint(source, midE2, e1.p1, e1.p2), e1.box);
        let P2 = nudgeOutward(findEdgeDiffractionPoint(P1, listener, e2.p1, e2.p2), e2.box);
        const originalP1 = P1;
        const originalP2 = P2;
        for (let k = 0; k < 1; k++) {
          const q1 = nudgeOutward(findEdgeDiffractionPoint(source, P2, e1.p1, e1.p2), e1.box);
          const q2 = nudgeOutward(findEdgeDiffractionPoint(q1, listener, e2.p1, e2.p2), e2.box);
          if (
            dist(source, q1) + dist(q1, q2) + dist(q2, listener) >
            dist(source, P1) + dist(P1, P2) + dist(P2, listener) + 0.00001
          ) break;
          P1 = q1;
          P2 = q2;
        }

        const passable = (a, b) =>
          !openSegmentOccluded(source, a, boxes) &&
          !openSegmentOccluded(a, b, boxes) &&
          !openSegmentOccluded(b, listener, boxes);

        // Keep the old valid detour if the shorter stationary-point estimate
        // passes through some other solid in the scene.
        if (!passable(P1, P2) && passable(originalP1, originalP2)) {
          P1 = originalP1;
          P2 = originalP2;
        }

        if (passable(P1, P2)) {
          const pathDist = dist(source, P1) + dist(P1, P2) + dist(P2, listener);
          const excessPath = Math.max(0.001, pathDist - directDistance);
          const acoustics = calculateDiffractionAcoustics(excessPath, directDistance, {
            transmissionLossDb,
            enableTransmission,
          });

          valid2CornerPaths.push({
            waypoints: [source, P1, P2, listener],
            cornerCount: 2,
            totalPath: pathDist,
            excessPath,
            delay: pathDist / SPEED_OF_SOUND,
            cutoffHz: acoustics.cutoffHz,
            gain: acoustics.combinedGain,
            diffractionGain: acoustics.diffractionGain,
            transmissionGain: acoustics.transmissionGain,
          });
        }
      }
    }
    valid2CornerPaths.sort((a, b) => a.totalPath - b.totalPath);
    if (selectedPaths.length === 0) {
      selectedPaths = valid2CornerPaths.slice(0, maxPaths);
    } else if (valid2CornerPaths.length > 0) {
      selectedPaths.push(...valid2CornerPaths.slice(0, maxPaths - selectedPaths.length));
    }
  }

  // Fallback when the obstacle fully encloses the source/listener with no
  // geometric detour: assume a fixed 0.8 m shadow depth.
  if (selectedPaths.length === 0) {
    const fallbackExcessPath = 0.8;
    const acoustics = calculateDiffractionAcoustics(fallbackExcessPath, directDistance, {
      transmissionLossDb,
      enableTransmission,
    });
    selectedPaths = [
      {
        waypoints: [source, listener],
        cornerCount: 0,
        totalPath: directDistance + fallbackExcessPath,
        excessPath: fallbackExcessPath,
        delay: (directDistance + fallbackExcessPath) / SPEED_OF_SOUND,
        cutoffHz: acoustics.cutoffHz,
        gain: acoustics.combinedGain,
        diffractionGain: acoustics.diffractionGain,
        transmissionGain: acoustics.transmissionGain,
      },
    ];
  }

  const primary = selectedPaths[0];
  return {
    occluded: true,
    directDistance,
    primaryPath: primary,
    paths: selectedPaths,
    effectiveGain: primary.gain,
    effectiveLowpassHz: primary.cutoffHz,
    delay: primary.delay,
  };
}

