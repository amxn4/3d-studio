import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObstacleCollision, WALK_TUNING, DRIVE_TUNING } from '../src/three/walkMath.ts';

test('walker is pushed out of an obstacle circle', () => {
  const o = { x: 2, z: -3.46, radius: 0.35 };
  const r = resolveObstacleCollision(2.0, -3.46, [o]);
  assert.equal(r.hit, true);
  assert.ok(Math.abs(Math.hypot(r.x - o.x, r.z - o.z) - 0.64) < 1e-6);
});
test('free position untouched', () => {
  const r = resolveObstacleCollision(0, 0, [{ x: 2, z: -3.46, radius: 0.35 }]);
  assert.equal(r.hit, false);
  assert.equal(r.x, 0); assert.equal(r.z, 0);
});
test('exact centre does not divide by zero', () => {
  const r = resolveObstacleCollision(1, 1, [{ x: 1, z: 1, radius: 0.5 }]);
  assert.ok(Number.isFinite(r.x) && Number.isFinite(r.z));
  assert.ok(Math.hypot(r.x - 1, r.z - 1) >= 0.79 - 1e-6);
});
test('tuning matches the reference engine', () => {
  assert.equal(WALK_TUNING.walkSpeed, 5.3);
  assert.equal(WALK_TUNING.runSpeed, 10.6);
  assert.equal(WALK_TUNING.jumpVelocity, 6);
  assert.equal(WALK_TUNING.gravity, 16);
  assert.equal(DRIVE_TUNING.throttle, 4);
  assert.equal(DRIVE_TUNING.brake, 8);
  assert.equal(DRIVE_TUNING.handbrake, 15);
  assert.equal(DRIVE_TUNING.minSpeed, -3.2);
  assert.equal(DRIVE_TUNING.maxSpeed, 8);
});
