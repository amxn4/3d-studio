import test from 'node:test';
import assert from 'node:assert/strict';
import {
  importMovieScene,
  importStudioScene,
  importGameSnapshot,
  ownerSpatialEmittersToScene,
} from './index.js';
import { validateScene } from '../../../3d-sound-studio-engine/src/schema.js';

const fixtureTime = '2026-01-02T03:04:05.000Z';

test('legacy import adapters are re-exported from the isolated bridge', () => {
  assert.equal(typeof importMovieScene, 'function');
  assert.equal(typeof importStudioScene, 'function');
  assert.equal(typeof importGameSnapshot, 'function');
  assert.equal(importMovieScene({ objects: [] }).scene.nodes.length, 0);
  assert.equal(importStudioScene({ orbs: [] }).scene.audioSources.length, 0);
  assert.equal(importGameSnapshot({ entities: [] }).scene.nodes.length, 0);
});

test('SpatialEmitter conversion applies verified owner degrees convention and physical metres', () => {
  const emitters = [
    { id: 'front', name: 'Front', azimuth: 0, elevation: 0, distance: 2, gainDb: 0 },
    { id: 'right', azimuth: 90, elevation: 0, distance: 4, gainDb: -6 },
    { id: 'up', azimuth: 0, elevation: 90, distance: 3, gainDb: 6 },
    { id: 'back', azimuth: 180, elevation: 0, distance: 5, gainDb: -48 },
  ];
  const { scene, report } = ownerSpatialEmittersToScene({ emitters, sceneId: 'coordinates' });
  const position = (id) => scene.nodes.find((node) => node.extensions.ownerStudio.emitterId === id).transform.position;
  assert.deepEqual(position('front'), { x: 0, y: 0, z: -2 });
  assert.ok(Math.abs(position('right').x - 4) < 1e-12);
  assert.ok(Math.abs(position('right').z) < 1e-12);
  assert.deepEqual(position('up'), { x: 0, y: 3, z: 0 });
  assert.ok(Math.abs(position('back').z - 5) < 1e-12);
  assert.ok(Math.abs(scene.audioSources[1].gain - (10 ** (-6 / 20))) < 1e-12);
  assert.equal(scene.audioSources[3].gain, 10 ** (-48 / 20));
  assert.ok(report.coordinateAssumptions[0].includes('positive azimuth points +X'));
  assert.deepEqual(validateScene(scene), []);
});

test('SpatialEmitter conversion preserves UI metadata and separates node/source identity', () => {
  const input = {
    emitters: [{
      id: 'voice/1', groupId: 'group-a', kind: 'character', name: 'Guide', role: 'narrator',
      avatarUrl: 'https://assets.example/avatar.png', badge: 'BNR/HRTF', color: '#ab12ef',
      azimuth: 25, elevation: 10, distance: 7, gainDb: -3.5, spread: 42,
      motion: 'orbit', motionSpeed: 1.25, muted: true, solo: false,
      timbre: 'choir', baseFreq: 220, seed: 9, customAudioKey: 'buffer-key', extraUiFlag: true,
    }],
    groups: [{ id: 'group-a', name: 'Voices', open: false, color: '#123456' }],
    tracks: [{ id: 'track-a', name: 'Dialogue', color: '#fff', level: 0.7, muted: false, solo: true, bypass: false, seed: 3, regions: [{ from: 1, to: 4, label: 'Line' }], automation: [{ t: 2, v: 0.3 }] }],
    acoustics: { hrtfModel: 'KEMAR', headYawDeg: 12, masterGainDb: -2, localExtra: 'keep' },
    sceneId: 'owner-scene',
    name: 'Owner scene',
    createdAt: fixtureTime,
  };
  const before = JSON.stringify(input);
  const { scene, report } = ownerSpatialEmittersToScene(input);
  const audio = scene.audioSources[0];
  assert.equal(JSON.stringify(input), before, 'adapter must not mutate React-owned values');
  assert.notEqual(audio.id, audio.spatial.nodeId);
  assert.equal(audio.spatial.nodeId, scene.nodes[0].id);
  assert.equal(audio.source.kind, 'asset');
  assert.equal(scene.assets[0].status, 'unverified');
  assert.equal(scene.assets[0].metadata.ownerStudio.requiresHostBufferResolver, true);
  assert.equal(audio.muted, true);
  assert.equal(audio.solo, false);
  assert.equal(audio.gain, 10 ** (-3.5 / 20));
  assert.equal(audio.extensions.ownerStudio.groupId, 'group-a');
  assert.equal(audio.extensions.ownerStudio.timbre, 'choir');
  assert.equal(audio.extensions.ownerStudio.seed, 9);
  assert.equal(audio.extensions.ownerStudio.originalEmitter.extraUiFlag, true);
  assert.equal(scene.extensions.ownerStudio.groups[0].open, false);
  assert.equal(scene.extensions.ownerStudio.tracks[0].regions[0].label, 'Line');
  assert.equal(scene.environment.extensions.ownerStudio.acoustics.localExtra, 'keep');
  assert.equal(scene.createdAt, fixtureTime);
  assert.deepEqual(validateScene(scene), []);
  assert.ok(report.warnings.some((warning) => warning.includes('routing was not inferred')));
});

test('generated recipes, owner track data, scene IDs, and default timestamps are deterministic', () => {
  const data = {
    emitters: [{ id: 'synth', groupId: 'ambience', azimuth: -45, elevation: 15, distance: 8, gainDb: -12, motion: 'figure8', motionSpeed: 0.5, timbre: 'wind', baseFreq: 80, seed: 21 }],
    groups: [{ id: 'ambience', name: 'Ambience', open: true, color: 'blue' }],
    tracks: [{ id: 't1', regions: [{ from: 0, to: 10, label: 'Bed' }], automation: [{ t: 5, v: 1 }] }],
    acoustics: { roomSize: 0.8 },
    sceneId: 'stable-scene',
  };
  const first = ownerSpatialEmittersToScene(data);
  const second = ownerSpatialEmittersToScene(data);
  assert.deepEqual(first, second);
  assert.equal(first.scene.createdAt, '1970-01-01T00:00:00.000Z');
  assert.equal(first.scene.audioSources[0].source.kind, 'generated');
  assert.deepEqual(first.scene.audioSources[0].source.parameters, { timbre: 'wind', baseFreq: 80, seed: 21 });
  assert.equal(first.scene.audioSources[0].extensions.ownerStudio.motion, 'figure8');
  assert.equal(first.scene.timeline.tracks[0].sourceIds.length, 0, 'owner track contract has no emitter routing; do not guess it');
  assert.deepEqual(validateScene(first.scene), []);
});

test('duplicate UI IDs are disambiguated and non-finite values remain visible in extensions', () => {
  const { scene, report } = ownerSpatialEmittersToScene({
    sceneId: 'duplicate-fixture',
    emitters: [
      { id: 'same', azimuth: NaN, elevation: 0, distance: Infinity, gainDb: -Infinity },
      { id: 'same', azimuth: 0, elevation: 0, distance: 1, gainDb: 0 },
    ],
  });
  assert.notEqual(scene.nodes[0].id, scene.nodes[1].id);
  assert.notEqual(scene.audioSources[0].id, scene.audioSources[1].id);
  assert.equal(scene.audioSources[0].extensions.ownerStudio.originalEmitter.distance, 'Infinity');
  assert.equal(scene.audioSources[0].gain, 1);
  assert.ok(report.warnings.length >= 3);
  assert.deepEqual(validateScene(scene), []);
});
