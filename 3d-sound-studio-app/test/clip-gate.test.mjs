import test from 'node:test';
import assert from 'node:assert/strict';
import { combineLanes, isInsideClips, laneGain } from '../src/audio/clipGate.ts';

test('no clips means the lane always sounds', () => {
  assert.equal(isInsideClips([], 5), true);
  assert.equal(isInsideClips(undefined, 5), true);
});

test('playhead outside every clip is silent', () => {
  const regions = [{ from: 0, to: 18 }, { from: 22.5, to: 30 }];
  assert.equal(isInsideClips(regions, 5), true);
  assert.equal(isInsideClips(regions, 20), false, 'the gap 18..22.5 must be silent');
  assert.equal(isInsideClips(regions, 25), true);
  assert.equal(isInsideClips(regions, 30), true);
});

test('lane gain is zero outside a clip', () => {
  const regions = [{ from: 2, to: 4 }];
  assert.equal(laneGain(regions, 3, 0.8), 0.8);
  assert.equal(laneGain(regions, 6, 0.8), 0);
});

test('two lanes average instead of maximising', () => {
  const merged = combineLanes([
    { gain: 1.0, muted: false, solo: false },
    { gain: 0.0, muted: true, solo: false },
  ]);
  assert.equal(merged.gain, 0.5, 'a silent lane must not be overridden by a loud one');
  assert.equal(merged.muted, false);
});

test('a single out-of-clip lane goes silent', () => {
  const merged = combineLanes([{ gain: 0, muted: true, solo: false }]);
  assert.equal(merged.muted, true);
  assert.equal(merged.gain, 0);
});

test('solo on any lane wins', () => {
  const merged = combineLanes([
    { gain: 0.5, muted: false, solo: false },
    { gain: 0.5, muted: false, solo: true },
  ]);
  assert.equal(merged.solo, true);
});
