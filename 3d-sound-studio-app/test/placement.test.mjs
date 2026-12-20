import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlacement, describePose } from '../src/agent/placement.ts';

const room = { widthM: 12, depthM: 10, heightM: 3 };
const sources = [{ id: 'fire', name: 'Feuer', pose: { azimuth: 0, elevation: 0, distance: 2 } }];

test('"vor mir" resolves to azimuth 0', () => {
  const r = resolvePlacement({ anchor: { kind: 'listener' }, side: 'front', gapM: 4 }, { room, sources });
  assert.equal(r.pose.azimuth, 0);
  assert.equal(r.pose.distance, 4);
});

test('"hinter mir" resolves to azimuth 180', () => {
  const r = resolvePlacement({ anchor: { kind: 'listener' }, side: 'back', gapM: 4 }, { room, sources });
  assert.equal(r.pose.azimuth, 180);
});

test('"rechts" is +90 and "links" is -90', () => {
  assert.equal(resolvePlacement({ anchor: { kind: 'listener' }, side: 'right' }, { room, sources }).pose.azimuth, 90);
  assert.equal(resolvePlacement({ anchor: { kind: 'listener' }, side: 'left' }, { room, sources }).pose.azimuth, -90);
});

test('an unheard source id returns null instead of guessing', () => {
  assert.equal(resolvePlacement({ anchor: { kind: 'source', id: 'nope' } }, { room, sources }), null);
});

test('gap next to another source adds to its distance', () => {
  const r = resolvePlacement({ anchor: { kind: 'source', id: 'fire' }, gapM: 2 }, { room, sources });
  assert.equal(r.pose.distance, 4);
  assert.match(r.description, /Feuer/);
});

test('wall placement sits inside the room, not behind it', () => {
  const r = resolvePlacement({ anchor: { kind: 'wall', wall: 'front' }, gapM: 1 }, { room, sources });
  // half of the smaller side is 5 m; one metre in front of it => 4 m
  assert.equal(r.pose.distance, 4);
});

test('a very small room warns instead of silently producing nonsense', () => {
  const r = resolvePlacement({ anchor: { kind: 'wall', wall: 'front' }, gapM: 0 }, { room: { widthM: 1, depthM: 1, heightM: 1 }, sources });
  assert.ok(r.warnings.length > 0);
});

test('an out-of-range distance is clamped AND reported', () => {
  // The cap is 20 m, so the "loses point character" branch is unreachable by
  // design. What must happen instead: the clamp is announced, never silent.
  const r = resolvePlacement({ anchor: { kind: 'listener' }, side: 'front', gapM: 80 }, { room, sources });
  assert.equal(r.pose.distance, 20);
  assert.ok(r.warnings.some((w) => /begrenzt/.test(w)), 'clamping must be reported');
});

test('behind warns about localisation', () => {
  const r = resolvePlacement({ anchor: { kind: 'listener' }, side: 'back', gapM: 3 }, { room, sources });
  assert.ok(r.warnings.some((w) => /geortet/.test(w)));
});

test('describePose turns numbers back into words', () => {
  assert.match(describePose({ azimuth: 0, elevation: 0, distance: 3 }), /vorne.*3\.0 m.*Ohrhöhe/);
  assert.match(describePose({ azimuth: 180, elevation: 20, distance: 8 }), /hinten.*über Ohrhöhe/);
});

test('elevation stays clamped for absurd heights', () => {
  const r = resolvePlacement({ anchor: { kind: 'listener' }, side: 'front', heightM: 999 }, { room, sources });
  assert.ok(r.pose.elevation <= 90);
});
