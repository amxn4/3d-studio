import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalWorldToOwnerSpherical,
  createOwnerAudioBridge,
  DEFAULT_OWNER_ACOUSTICS,
  OWNER_AUDIO_UNIT_MAPPING,
  projectCanonicalSceneToOwnerEmitters,
  type CanonicalScene,
} from '../src/audio/ownerAudioBridge.ts';

function scene(): CanonicalScene {
  return {
    sceneId: 'bridge-test', revision: 2, duration: 10,
    units: { distance: 'm', time: 's', angle: 'rad' },
    nodes: [
      { id: 'anchor', transform: { position: { x: 3, y: 1.45, z: -4 } } },
      { id: 'disabled', enabled: false, transform: { position: { x: 100, y: 0, z: 0 } } },
    ],
    timeline: { timebase: 'seconds', tracks: [
      { id: 'tl-1', sourceIds: ['asset-source'], level: 0.5, muted: false, solo: false, automation: [{ t: 0, v: 0 }, { t: 10, v: 1 }] },
      { id: 'tl-2', sourceIds: ['generated-source'], level: 1, muted: true, solo: false },
    ] },
    audioSources: [
      { id: 'asset-source', name: 'Verified audio', kind: 'sound', source: { kind: 'asset', assetRef: 'asset-a' }, spatial: { mode: 'point', nodeId: 'anchor', spread: 12 }, timeline: { start: 2, end: 8 }, gain: 0.5 },
      { id: 'generated-source', name: 'Rain', kind: 'sound', source: { kind: 'generated', generator: 'rain' }, spatial: { mode: 'point', position: { x: 0, y: 1.45, z: -2 } }, timeline: { start: 0 }, gain: 1 },
      { id: 'missing-anchor', source: { kind: 'generated', generator: 'birds' }, spatial: { mode: 'point', nodeId: 'disabled' }, timeline: { start: 0 }, gain: 1 },
    ],
  };
}

test('maps canonical metres and right-handed -Z pose to owner spherical degrees/metres', async () => {
  assert.deepEqual(canonicalWorldToOwnerSpherical({ x: 3, y: 1.45, z: -4 }), {
    azimuth: 36.86989764584402, elevation: 0, distance: 5,
  });
  await assert.rejects(projectCanonicalSceneToOwnerEmitters({ ...scene(), units: { distance: 'ft' } }), /expects metres/);
});

test('exports acoustic defaults and requires a verified decoded owner buffer', async () => {
  assert.equal(OWNER_AUDIO_UNIT_MAPPING.canonicalAngle, 'radians');
  assert.equal(OWNER_AUDIO_UNIT_MAPPING.ownerAzimuthElevation, 'degrees');
  assert.equal(OWNER_AUDIO_UNIT_MAPPING.ownerDistance, 'metres');
  assert.equal(DEFAULT_OWNER_ACOUSTICS.masterGainDb, -1.5);
  assert.equal(DEFAULT_OWNER_ACOUSTICS.hrtfModel, 'SOFA / KU100');
  const sourceScene = scene();
  const result = await projectCanonicalSceneToOwnerEmitters(sourceScene, {
    assetResolver: async () => ({ available: true, customAudioKey: 'owner-buffer-key' }),
    verifyDecodedBuffer: async key => key === 'owner-buffer-key',
  });
  const audio = result.emitters.find(emitter => emitter.id === 'asset-source')!;
  assert.equal(audio.customAudioKey, 'owner-buffer-key');
  assert.equal(audio.azimuth, 36.86989764584402);
  assert.equal(audio.distance, 5);
  assert.equal(audio.gainDb, -6.020599913279624);
  assert.equal(audio.groupId, 'grp-ambience');
  assert.equal(audio.spread, 12);
  assert.equal(result.emitters.find(emitter => emitter.id === 'missing-anchor'), undefined);

  const unverified = await projectCanonicalSceneToOwnerEmitters(sourceScene, {
    strictAssets: false,
    assetResolver: async () => ({ available: true, customAudioKey: 'not-in-owner-map' }),
    verifyDecodedBuffer: async () => false,
  });
  const muted = unverified.emitters.find(emitter => emitter.id === 'asset-source')!;
  assert.equal(muted.muted, true);
  assert.equal(muted.customAudioKey, undefined);
  assert.ok(unverified.unresolved.some(item => item.sourceId === 'asset-source'));
});

test('maps source group, timeline window, modifiers and lifecycle only on explicit calls', async () => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  // test-only structural fake
  const engine = {
    async start(...args: unknown[]) { calls.push({ method: 'start', args }); },
    syncEmitters(...args: unknown[]) { calls.push({ method: 'sync', args }); },
    stop() { calls.push({ method: 'stop', args: [] }); },
  } as unknown as Parameters<typeof createOwnerAudioBridge>[0];
  const adapter = createOwnerAudioBridge(engine, {
    assetResolver: async () => ({ available: true, customAudioKey: 'decoded' }),
    verifyDecodedBuffer: async () => true,
    bpm: 100,
  });
  const callAt = (i: number) => calls[i] as { method: string; args: unknown[] };
  assert.deepEqual(calls, []);
  const notStarted = await adapter.sync(scene(), { elapsedSeconds: 3 });
  assert.equal(notStarted.active, false);
  assert.equal(notStarted.active ? null : notStarted.reason, 'not-started');
  assert.deepEqual(calls, []);

  const started = await adapter.start(scene(), { elapsedSeconds: 3 });
  assert.equal(callAt(0).method, 'start');
  assert.deepEqual(started.emitters.map(emitter => emitter.id), ['asset-source', 'generated-source']);
  assert.equal(started.emitters[0].groupId, 'grp-ambience');
  assert.equal(started.emitters[1].groupId, 'grp-fx');
  assert.equal(started.modifiers['grp-ambience'].muted, false);
  assert.equal(started.modifiers['grp-fx'].muted, true);
  assert.equal(started.modifiers['grp-ambience'].gain, 0.5 * 1.45 * (0.4 + 0.3 * 0.9));

  await adapter.sync(scene(), { elapsedSeconds: 9 });
  assert.equal(callAt(1).method, 'sync');
  const synced = callAt(1).args[0] as Array<{ id: string }>;
  assert.deepEqual(synced.map(emitter => emitter.id), ['generated-source']);
  assert.equal(adapter.status().active, true);
  assert.equal(adapter.stop(), true);
  assert.equal(adapter.stop(), false);
  assert.equal(callAt(2).method, 'stop');
  adapter.dispose();
  assert.equal(adapter.status().disposed, true);
});
