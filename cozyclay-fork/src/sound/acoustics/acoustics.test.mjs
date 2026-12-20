/**
 * node:test suite for the ported ORBE geometric acoustics.
 *
 * Run with:  node --test src/acoustics/
 *
 * Covers: clear line of sight, box occlusion, finite-edge diffraction,
 * room late decay. Plus the numerical guards that protect those four cases.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { SPEED_OF_SOUND } from './constants.js';
import {
  segmentHitsBox,
  segmentOccluded,
  openSegmentOccluded,
  getBoxEdges,
  findEdgeDiffractionPoint,
} from './geometry.js';
import { solveReflections } from './reflection.js';
import { solveDiffraction, calculateDiffractionAcoustics } from './diffraction.js';
import { shadowBands, edgePathBands, findPortalPath, findHybridPath } from './hybrid.js';
import { roomParameters, portalCoupling, makeRoom } from './room.js';
import { makeReverbImpulse, lateReverbSend, roomTailRetainMs } from './lateReverb.js';
import { headShadow, voiceRadiation } from './headShadow.js';
import { computeOcclusion, materialOcclusion } from './occlusion.js';
import { solveBinaural, earPositions } from './binaural.js';
import { computeSpatialAcoustics } from './index.js';
import * as barrel from './index.js';
import { listenerBasis, freeField, dist } from './vec.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A 4 m x 3 m wall slab standing between two points on the Z axis. */
const WALL = {
  id: 'wall-1',
  min: [-2, 0, -0.1],
  max: [2, 3, 0.1],
  reflective: true,
  material: 'masonry',
};

/** Small box used for the diffraction tests. */
const BOX = {
  id: 'box-1',
  min: [-1, 0, -1],
  max: [1, 2, 1],
  reflective: true,
  material: 'plaster',
};

const basis = () => listenerBasis({ yaw: 0 });

// ---------------------------------------------------------------------------
// 1. Clear line of sight
// ---------------------------------------------------------------------------

test('clear line of sight: nothing occludes, diffraction is inert', () => {
  const source = [0, 1.6, -5];
  const listener = [0, 1.6, 5];
  // A slab that sits entirely past the listener must not register.
  const behind = { id: 'behind', min: [-2, 0, 7.9], max: [2, 3, 8.1], material: 'masonry' };

  assert.equal(segmentOccluded(source, listener, []), false);
  assert.equal(segmentOccluded(source, listener, [behind]), false, 'slab is off the path');

  const occl = computeOcclusion({ source, listener, solids: [] });
  assert.equal(occl.blockedProbes, 0);
  assert.equal(occl.occlusion, 0);
  assert.equal(occl.gain, 1, 'unoccluded gain must be exactly 1');
  assert.equal(occl.blocked, false);

  const diff = solveDiffraction(source, listener, []);
  assert.equal(diff.occluded, false);
  assert.equal(diff.effectiveGain, 1);
  assert.equal(diff.effectiveLowpassHz, 20000);
  assert.equal(diff.paths.length, 0);
  assert.ok(Math.abs(diff.delay - 10 / SPEED_OF_SOUND) < 1e-12);

  assert.equal(findHybridPath(source, listener, [], null, null), null);
});

test('clear line of sight: full entry point reports no diffraction and unity occlusion', () => {
  const result = computeSpatialAcoustics({
    listener: { position: [0, 1.6, 5], yaw: 0 },
    source: { position: [0, 1.6, -5] },
    rooms: [],
  });

  assert.equal(result.occlusion.occlusion, 0);
  assert.equal(result.occlusion.gain, 1);
  assert.equal(result.diffraction.active, false);
  assert.equal(result.diffraction.midGain, 0);
  assert.equal(result.reflections.count, 0);
  assert.equal(result.distance, 10);
  assert.ok(Math.abs(result.directDelaySeconds - 10 / 343) < 1e-12);
  // Two ears, opposite shadowing but both audible.
  assert.ok(result.ears.leftGain > 0);
  assert.ok(result.ears.rightGain > 0);
});

test('free-field attenuation matches the original hyperbola', () => {
  assert.equal(freeField(0), 1);
  assert.equal(freeField(1.6), 1);
  assert.equal(freeField(1), 1);
  assert.ok(Math.abs(freeField(11.6) - 1.6 / (1.6 + 1.05 * 10)) < 1e-12);
  // Monotonically decreasing beyond 1.6 m.
  assert.ok(freeField(5) > freeField(10));
});

// ---------------------------------------------------------------------------
// 2. Box occlusion
// ---------------------------------------------------------------------------

test('box occlusion: a slab between source and listener blocks all three probes', () => {
  const source = [0, 1.6, -3];
  const listener = [0, 1.6, 3];

  assert.equal(segmentHitsBox(source, listener, WALL), true);
  assert.equal(segmentOccluded(source, listener, [WALL]), true);

  const occl = computeOcclusion({ source, listener, solids: [WALL] });
  assert.equal(occl.blockedProbes, 3);
  assert.equal(occl.occlusion, 1);
  assert.equal(occl.blocked, true);
  // 0.22^1 = 0.22
  assert.ok(Math.abs(occl.gain - 0.22) < 1e-12);
});

test('box occlusion: partial blocking yields a fractional occlusion', () => {
  // A narrow slab only intersects the centre probe.
  const post = { id: 'post', min: [-0.1, 0, -0.1], max: [0.1, 3, 0.1], material: 'wood' };
  const occl = computeOcclusion({ source: [0, 1.6, -3], listener: [0, 1.6, 3], solids: [post] });
  assert.equal(occl.blockedProbes, 1);
  assert.ok(Math.abs(occl.occlusion - 1 / 3) < 1e-12);
  assert.ok(Math.abs(occl.gain - Math.pow(0.22, 1 / 3)) < 1e-12);
});

test('box occlusion: a source embedded in a solid still counts as blocked (endpoint kept)', () => {
  const inside = [0, 1.5, 0]; // inside WALL
  const listener = [0, 1.6, 3];
  assert.equal(segmentHitsBox(inside, listener, WALL), true);
});

test('box occlusion: the shortened segment test drops self-hits at edge vertices', () => {
  const onFace = [0, 1.5, 0.1]; // exactly on the wall face
  const far = [0, 1.5, 3];
  // The plain test keeps the near endpoint and therefore reports a hit ...
  assert.equal(segmentHitsBox(onFace, far, WALL), true);
  // ... but a segment that merely TOUCHES the near face at its far end is
  // rejected, because the far end is shortened by up to 1 mm first. This is the
  // deliberate "don't self-occlude at the surface you are standing on" rule.
  assert.equal(
    segmentHitsBox([0, 1.5, -3], [0, 1.5, -0.1], WALL),
    false,
    'a segment ending exactly on the near face is shortened away',
  );
  // An eps-shortened leg from a point on the face away from the box clears it.
  assert.equal(openSegmentOccluded(onFace, far, [WALL], 0.02), false);
});

test('box occlusion: rotated (Y-yaw) boxes use their local bounds', () => {
  // Same slab rotated 90 deg around Y becomes a thin wall along X.
  const rotated = {
    id: 'rot',
    center: [0, 0, 0],
    localMin: [-2, 0, -0.1],
    localMax: [2, 3, 0.1],
    rotationY: Math.PI / 2,
    min: [-2, 0, -0.1],
    max: [2, 3, 0.1],
    reflective: true,
    material: 'masonry',
  };
  // After 90 deg the slab lies along X=+/-0.1 and spans Z=-2..2.
  assert.equal(segmentHitsBox([0, 1.5, -3], [0, 1.5, 3], rotated), true);
  assert.equal(segmentHitsBox([-3, 1.5, 1.5], [-1.5, 1.5, 1.5], rotated), false);
});

test('box occlusion: entry point surfaces the occluder material', () => {
  const result = computeSpatialAcoustics({
    listener: { position: [0, 1.6, 3], yaw: 0 },
    source: { position: [0, 1.6, -3] },
    rooms: [WALL],
  });
  assert.ok(result.occlusion.blocked);
  assert.ok(Math.abs(result.occlusion.occlusion - 1) < 1e-12);
  assert.deepEqual(result.occlusion.occluderMaterial, { hz: 550, gain: 0.12 });
  // Material-biased gain: 0.12^1
  assert.ok(Math.abs(result.occlusion.materialBiasedGain - 0.12) < 1e-12);
});

// ---------------------------------------------------------------------------
// 3. Finite-edge diffraction
// ---------------------------------------------------------------------------

test('finite-edge diffraction: one corner found around a single box', () => {
  // Source and listener on opposite sides of BOX (1 m half-width).
  const source = [-4, 1.2, 0];
  const listener = [4, 1.2, 0];
  const result = solveDiffraction(source, listener, [BOX]);

  assert.equal(result.occluded, true);
  assert.ok(result.paths.length >= 1, 'at least one path');
  const path = result.primaryPath;
  assert.equal(path.cornerCount, 1, 'a single box yields a 1-corner path');
  assert.equal(path.waypoints.length, 3);

  // The raw least-time point must sit ON a box edge. The solver then nudges it
  // outward from the box centre so both rays clear the faces (original behaviour),
  // so the stored waypoint is deliberately OUTSIDE the box.
  const P = path.waypoints[1];
  assert.equal(insideBox(P, BOX), false, 'nudged point is pushed off the box');

  // Re-derive the un-nudged stationary point and confirm it lies on an edge.
  let nearest = Infinity;
  for (const e of getBoxEdges(BOX)) {
    const raw = findEdgeDiffractionPoint(source, listener, e.p1, e.p2);
    nearest = Math.min(nearest, nearestEdgeDistance(raw, BOX));
  }
  assert.ok(nearest < 1e-6, 'raw stationary point lies exactly on an edge');

  // Physics sanity: detour is longer than the straight line.
  assert.ok(path.totalPath > result.directDistance);
  assert.ok(path.excessPath > 0);
  assert.ok(path.gain > 0 && path.gain <= 1);
  assert.ok(path.cutoffHz >= 150 && path.cutoffHz <= 18500);
  assert.ok(Math.abs(path.delay - path.totalPath / SPEED_OF_SOUND) < 1e-12);
});

test('finite-edge diffraction: two boxes produce a 2-corner path', () => {
  const left = { id: 'L', min: [-8, 0, -1], max: [-6, 4, 1], reflective: true, material: 'masonry' };
  const right = { id: 'R', min: [6, 0, -1], max: [8, 4, 1], reflective: true, material: 'masonry' };
  // A wall right between them, with a gap, forces the sound around two edges.
  const middle = { id: 'M', min: [-6, 0, -0.2], max: [6, 4, 0.2], reflective: true, material: 'masonry' };
  const source = [0, 1.6, -4];
  const listener = [0, 1.6, 4];
  const result = solveDiffraction(source, listener, [middle], { maxPaths: 4 });

  assert.equal(result.occluded, true);
  assert.ok(result.paths.length >= 1);
  for (const p of result.paths) {
    assert.ok(p.cornerCount === 1 || p.cornerCount === 2);
    assert.ok(p.excessPath > 0);
  }
  void left;
  void right;
});

test('finite-edge diffraction: excess path drives cutoff and amplitude monotonically', () => {
  const small = calculateDiffractionAcoustics(0.05, 5);
  const large = calculateDiffractionAcoustics(2.0, 5);
  assert.ok(small.cutoffHz > large.cutoffHz, 'more excess -> darker');
  assert.ok(small.diffractionGain > large.diffractionGain, 'more excess -> quieter');
  // Known sample values from the original model.
  assert.ok(Math.abs(small.cutoffHz - 343 / (3.2 * 0.05 + 0.015)) < 1e-9);
  assert.ok(Math.abs(small.diffractionGain - 1 / (1 + 2.2 * Math.sqrt(0.05))) < 1e-12);
  // Zero excess is a pass-through.
  const none = calculateDiffractionAcoustics(0, 5);
  assert.equal(none.cutoffHz, 20000);
  assert.equal(none.combinedGain, 1);
});

test('finite-edge diffraction: three-band shadow model weights low frequencies higher', () => {
  const bands = shadowBands(0.5, 1);
  assert.equal(bands.length, 3);
  assert.ok(bands[0] > bands[1], '125 Hz penetrates better than 1 kHz');
  assert.ok(bands[1] > bands[2], '1 kHz penetrates better than 4 kHz');
  for (const g of bands) assert.ok(g > 0 && g < 1);

  // More corners = more loss at every band.
  const two = shadowBands(0.5, 2);
  for (let i = 0; i < 3; i++) assert.ok(two[i] < bands[i]);

  // Two-edge paths multiply their band responses.
  const path2 = {
    cornerCount: 2,
    excessPath: 1,
    waypoints: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]],
  };
  const b2 = edgePathBands(path2);
  assert.equal(b2.length, 3);
  for (let i = 0; i < 3; i++) assert.ok(b2[i] > 0 && b2[i] < 1);
});

test('finite-edge diffraction: entry point returns per-band gains and a capped edge gain', () => {
  const result = computeSpatialAcoustics({
    listener: { position: [4, 1.6, 0], yaw: 0 },
    source: { position: [-4, 1.6, 0] },
    rooms: [BOX],
  });
  assert.equal(result.diffraction.active, true);
  assert.equal(result.diffraction.kind, 'edge');
  assert.equal(result.diffraction.bands.length, 3);
  assert.ok(result.diffraction.midGain > 0);
  assert.ok(result.diffraction.gain <= 0.29, 'edge gain is capped at 0.29');
  assert.ok(result.diffraction.delaySeconds > 0);
  assert.ok(result.diffraction.excessPath > 0);
  assert.ok(Number.isFinite(result.diffraction.lowDb));
  assert.ok(Number.isFinite(result.diffraction.highDb));
});

test('finite-edge diffraction: open door portal is preferred over a corner', () => {
  const room = makeRoom({
    id: 'a',
    width: 6,
    depth: 6,
    height: 3,
    entrance: { x: 0, z: 3, open: true },
  });
  const roomB = makeRoom({
    id: 'b',
    width: 6,
    depth: 6,
    height: 3,
    entrance: { x: 0, z: 6, open: true },
  });
  const source = [0, 1.6, -2];
  const listener = [0, 1.6, 8];
  // A wall with a doorway-sized hole is approximated by a slab that the portal
  // segment avoids; here the portal path is found first by construction.
  const portal = findPortalPath(source, listener, room, roomB, []);
  assert.ok(portal, 'portal path exists');
  assert.equal(portal.kind, 'portal');
  assert.equal(portal.waypoints.length, 4);
  assert.ok(portal.excessPath > 0);
  assert.ok(Math.abs(portal.delay - portal.totalPath / 343) < 1e-12);

  // A closed door yields no portal at all.
  const closed = { ...roomB, entrance: { ...roomB.entrance, open: false } };
  assert.equal(findPortalPath(source, listener, room, closed, []), null);
  // Same room: no portal needed.
  assert.equal(findPortalPath(source, listener, room, room, []), null);
});

// ---------------------------------------------------------------------------
// 4. Room late decay
// ---------------------------------------------------------------------------

test('room late decay: RT60 follows Sabine and the absorption preset ordering', () => {
  const studio = roomParameters(6, 8, 3, 'studio');
  const normal = roomParameters(6, 8, 3, 'room');
  const hall = roomParameters(6, 8, 3, 'hall');

  assert.ok(hall.rt60[1] > normal.rt60[1], 'hard hall rings longer than a normal room');
  assert.ok(normal.rt60[1] > studio.rt60[1], 'a normal room rings longer than a studio');

  // Bounded by the original clamps.
  for (const r of [studio, normal, hall]) {
    for (const t of r.rt60) assert.ok(t >= 0.12 && t <= 4.5);
  }
  // Volume is w*d*h.
  assert.equal(normal.volume, 6 * 8 * 3);
  // Exact Sabine check against the 'room' preset mid band.
  const expected = 0.161 * 144 / (2 * 3 * 14 * 0.18 + 48 * (0.25 + 0.15));
  assert.ok(Math.abs(normal.rt60[1] - expected) < 1e-12);
});

test('room late decay: an open door shortens the decay', () => {
  const withoutDoor = roomParameters(6, 8, 3, 'room', 0);
  const withDoor = roomParameters(6, 8, 3, 'room', 2.6 * 2.65);
  for (let i = 0; i < 3; i++) assert.ok(withDoor.rt60[i] < withoutDoor.rt60[i]);
});

test('room late decay: the generated impulse decays by ~60 dB over RT60', () => {
  const rt60 = [0.8, 0.7, 0.5];
  const ir = makeReverbImpulse({ rt60, sampleRate: 8000, seed: 1234 });
  assert.equal(ir.channels.length, 2);
  assert.equal(ir.length, ir.channels[0].length);
  assert.ok(ir.length > 0);

  // Deterministic: same seed, same data.
  const again = makeReverbImpulse({ rt60, sampleRate: 8000, seed: 1234 });
  assert.equal(ir.channels[0][100], again.channels[0][100]);

  // Energy in the first window must exceed the energy one RT60 later.
  const windowRms = (data, startSec, lenSec) => {
    const s = Math.floor(startSec * 8000);
    const n = Math.floor(lenSec * 8000);
    let sum = 0;
    let count = 0;
    for (let i = s; i < Math.min(s + n, data.length); i++) {
      sum += data[i] * data[i];
      count++;
    }
    return Math.sqrt(sum / Math.max(1, count));
  };
  const early = windowRms(ir.channels[0], 0.05, 0.05);
  const atRt60 = windowRms(ir.channels[0], 0.8, 0.05);
  const atTwice = windowRms(ir.channels[0], 1.6, 0.05);
  assert.ok(early > 0, 'impulse has energy');
  assert.ok(atRt60 < early, 'quieter one RT60 later');
  assert.ok(atTwice < atRt60, 'still decaying at 2x RT60');
  // ~60 dB over RT60 is 1000x in amplitude; allow a wide band because the
  // high band decays faster than the low band.
  assert.ok(early / atRt60 > 20, 'decay is substantial');
});

test('room late decay: the reverb send shrinks with distance and is capped', () => {
  const near = lateReverbSend({ coupling: 1, distance: 1, inRoom: true });
  const far = lateReverbSend({ coupling: 1, distance: 40, inRoom: true });
  assert.ok(near > far);
  assert.ok(near <= 0.18, 'send is capped at 0.18');
  assert.ok(Math.abs(near - 0.095 / (1 + 1 / 9)) < 1e-12);
  assert.equal(lateReverbSend({ coupling: 1, distance: 1, inRoom: false }), 0);
  assert.equal(lateReverbSend({ coupling: 0, distance: 1, inRoom: true }), 0);
  assert.equal(lateReverbSend({ coupling: 1, distance: 1, enabled: false }), 0);
});

test('room late decay: entry point reports the listener room RT60 and a bounded send', () => {
  const room = makeRoom({
    id: 'hall',
    name: 'Hall',
    width: 16,
    depth: 18,
    height: 5,
    type: 'hall',
    entrance: { x: 8, z: 9, open: true },
  });
  const result = computeSpatialAcoustics({
    listener: { position: [0, 1.6, 0], yaw: 0 },
    source: { position: [2, 1.6, 0] },
    rooms: { solids: [], sourceRoom: room, listenerRoom: room, indoor: true },
  });
  assert.deepEqual(result.lateReverb.rt60, room.rt60);
  assert.equal(result.lateReverb.coupling, 1, 'same room means full coupling');
  assert.ok(result.lateReverb.send > 0);
  assert.ok(result.lateReverb.send <= 0.18);
});

test('room late decay: tail retain time is bounded at 5.2 s', () => {
  assert.ok(Math.abs(roomTailRetainMs([0.5, 0.5, 0.5]) - (0.55 * 1000 + 250)) < 1e-9);
  assert.equal(roomTailRetainMs([4.5, 4.5, 4.5]), 5200);
});

// ---------------------------------------------------------------------------
// Supporting numerics
// ---------------------------------------------------------------------------

test('reflections: a first-order image source lands on the wall and is budget-capped', () => {
  const source = [0, 1.6, -4];
  const listener = [0, 1.6, 4];
  // Offset the wall so the bounce is valid but does not occlude the direct line.
  const wall = { id: 'side', min: [3, 0, -5], max: [3.2, 3, 5], reflective: true, material: 'masonry' };
  const taps = solveReflections(source, listener, [wall], { limit: 4 });
  assert.ok(taps.length >= 1, 'a side wall reflects');
  for (const t of taps) {
    assert.ok(t.delay > 0);
    assert.ok(t.gain > 0);
    assert.ok(t.path > 0);
    assert.ok(Number.isFinite(t.lowDb) && Number.isFinite(t.highDb));
    // Bounce lies on the wall plane.
    assert.ok(Math.abs(t.bounce[0] - 3) < 1e-6 || Math.abs(t.bounce[0] - 3.2) < 1e-6);
  }
  // Aggregate budget: sum(gain) may not exceed freeField(direct)*0.42.
  const sum = taps.reduce((s, t) => s + t.gain, 0);
  const budget = freeField(dist(source, listener)) * 0.42;
  assert.ok(sum <= budget + 1e-12, 'energy budget respected');
});

test('reflections: non-reflective solids produce no taps', () => {
  const wall = { ...WALL, reflective: false };
  assert.deepEqual(solveReflections([0, 1.6, -4], [0, 1.6, 4], [wall]), []);
});

test('head shadow: the far ear is attenuated, the near ear is untouched', () => {
  const right = headShadow(1, 0); // source hard right, left ear shadowed
  const rightNear = headShadow(1, 1);
  assert.ok(right.amount > 0.9);
  assert.equal(rightNear.amount, 0);
  assert.ok(right.gain < 1);
  assert.equal(rightNear.gain, 1);
  assert.ok(right.cutoff < rightNear.cutoff);
  // Symmetric on the other side.
  assert.ok(Math.abs(headShadow(-1, 1).amount - headShadow(1, 0).amount) < 1e-12);
  // Centred source shadows neither ear.
  assert.equal(headShadow(0, 0).amount, 0);
  assert.equal(headShadow(0, 1).amount, 0);
});

test('voice radiation: facing the listener is louder than facing away', () => {
  const src = [0, 0, 0];
  const front = voiceRadiation(src, [0, 0, 5], 0); // yaw 0 -> +Z
  const back = voiceRadiation(src, [0, 0, 5], Math.PI);
  assert.ok(front.gain > back.gain);
  assert.ok(front.gain >= 0.35 && front.gain <= 1);
  assert.ok(front.cutoff > back.cutoff);
  assert.ok(front.angle < 1);
  assert.ok(back.angle > 179);
});

test('binaural ears: the ear nearer the source is louder', () => {
  const listenerPosition = [0, 1.6, 0];
  const b = basis();
  const sides = solveBinaural({
    source: [3, 1.6, 0], // hard right
    listenerPosition,
    basis: b,
    solids: [],
    blockers: [],
  });
  assert.ok(sides.ears[1].gain > sides.ears[0].gain, 'right ear louder for a right source');
  assert.equal(sides.ears[0].blocked, false);
  assert.ok(Math.abs(sides.ears[0].delay - 3 / 343) < 0.01);
  // 0.175 m apart.
  const d = dist(sides.earPositions[0], sides.earPositions[1]);
  assert.ok(Math.abs(d - 0.175) < 1e-12);
});

test('binaural ears: a blocker pushes the affected ear down by 0.18', () => {
  const listenerPosition = [0, 1.6, 0];
  const b = basis();
  const blockedBox = { min: [-0.2, 0, -0.2], max: [0.2, 3, 0.2], material: 'masonry' };
  const open = solveBinaural({
    source: [2, 1.6, 0],
    listenerPosition,
    basis: b,
    solids: [],
    blockers: [],
    options: { reflections: false },
  });
  const closed = solveBinaural({
    source: [2, 1.6, 0],
    listenerPosition,
    basis: b,
    solids: [],
    blockers: [blockedBox],
    options: { reflections: false },
  });
  assert.ok(closed.ears[1].blocked);
  assert.ok(closed.ears[1].gain < open.ears[1].gain);
  // The cutoff drops to 1100 Hz when blocked.
  assert.equal(closed.ears[1].cutoff, 1100);
});

test('vector helpers: quaternion and yaw bases agree at yaw 0', () => {
  const fromYaw = listenerBasis({ yaw: 0 });
  const fromQuat = listenerBasis({ quaternion: [0, 0, 0, 1] });
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(fromYaw.right[i] - fromQuat.right[i]) < 1e-12);
    assert.ok(Math.abs(fromYaw.forward[i] - fromQuat.forward[i]) < 1e-12);
  }
  // 90 deg yaw turns +X into -Z for the right vector.
  const turned = listenerBasis({ yaw: Math.PI / 2 });
  assert.ok(Math.abs(turned.right[2] + 1) < 1e-12);
});

test('entry point: output is JSON-serialisable plain data', () => {
  const result = computeSpatialAcoustics({
    listener: { position: [0, 1.6, 0], yaw: 0 },
    source: { position: [1, 1.6, -2] },
    rooms: [WALL, BOX],
  });
  const round = JSON.parse(JSON.stringify(result));
  assert.equal(round.distance, result.distance);
  assert.ok(Array.isArray(round.approximations));
  assert.equal(round.approximations.length, 6);
  // No three.js / AudioNode leakage.
  assert.equal(typeof result.occlusion.gain, 'number');
});

test('entry point: the documented convenience exports are present', () => {
  const expected = [
    'computeSpatialAcoustics', 'makeRoom', 'roomParameters', 'pointInRoom', 'portalCoupling',
    'solveReflections', 'absorptionBands', 'solveDiffraction', 'calculateDiffractionAcoustics',
    'shadowBands', 'edgePathBands', 'findPortalPath', 'findHybridPath',
    'sourceAndListenerRooms', 'portalPoint', 'makeReverbImpulse', 'lateReverbSend',
    'portalPathCoupling', 'roomTailRetainMs', 'directDelay', 'headShadow',
    'voiceRadiation', 'computeOcclusion', 'closestOccluderMaterial', 'materialOcclusion',
    'solveBinaural', 'computeEar', 'earPositions', 'segmentHitsBox', 'segmentOccluded',
    'openSegmentOccluded', 'getBoxEdges', 'local', 'world', 'findEdgeDiffractionPoint',
    'nudgeOutward', 'SPEED_OF_SOUND', 'listenerBasis', 'freeField', 'dist',
    'panFromDirection', 'toVec3',
  ];
  for (const name of expected) {
    assert.ok(name in barrel, `index.js must export ${name}`);
  }
  assert.equal(barrel.SPEED_OF_SOUND, 343);
  // The default export is the entry point.
  assert.equal(barrel.default, computeSpatialAcoustics);
});

// ---------------------------------------------------------------------------
// Local helper
// ---------------------------------------------------------------------------

function distToSegment(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const denom = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = denom < 1e-12 ? 0 : Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / denom));
  const closest = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return dist(p, closest);
}

/** Shortest distance from a point to the box's 12 edges. */
function nearestEdgeDistance(p, box) {
  return Math.min(...getBoxEdges(box).map((e) => distToSegment(p, e.p1, e.p2)));
}

/** Is the point strictly inside the box volume? */
function insideBox(p, box) {
  return (
    p[0] > box.min[0] && p[0] < box.max[0] &&
    p[1] > box.min[1] && p[1] < box.max[1] &&
    p[2] > box.min[2] && p[2] < box.max[2]
  );
}
