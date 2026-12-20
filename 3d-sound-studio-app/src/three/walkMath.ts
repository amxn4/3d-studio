/** Pure walk/drive model — no React, no Three, unit testable. */
export interface WalkerState {
  x: number;
  z: number;
  /** Eye height above the floor in metres (jumping changes this). */
  y: number;
  /** Facing in degrees, 0 = −Z (front). */
  yawDeg: number;
  /** Present while sitting in a vehicle. */
  vehicle?: { speed: number } | null;
}

/**
 * Movement constants from the reference Game mode, so walking feels the same:
 * 5.3 m/s walk, 10.6 m/s run, jump 6 m/s against 16 m/s² gravity, eye height
 * 1.65 m.
 */
export interface Obstacle {
  x: number;
  z: number;
  radius: number;
}

/**
 * Push a position out of every obstacle circle it entered.
 * The walker radius is 0.29 m, taken from the reference engine.
 */
export function resolveObstacleCollision(
  x: number,
  z: number,
  obstacles: Obstacle[],
  walkerRadius = 0.29,
): { x: number; z: number; hit: boolean } {
  let outX = x;
  let outZ = z;
  let hit = false;
  for (const obstacle of obstacles) {
    const dx = outX - obstacle.x;
    const dz = outZ - obstacle.z;
    const distance = Math.hypot(dx, dz);
    const minDistance = obstacle.radius + walkerRadius;
    if (distance >= minDistance) continue;
    hit = true;
    if (distance < 1e-4) {
      outX = obstacle.x + minDistance;
    } else {
      outX = obstacle.x + (dx / distance) * minDistance;
      outZ = obstacle.z + (dz / distance) * minDistance;
    }
  }
  return { x: outX, z: outZ, hit };
}

/**
 * Vehicle handling from the reference Game mode: throttle +4 m/s², brake
 * 8 m/s², handbrake 15 m/s², rolling resistance 1.65, steer rate 0.26·speed,
 * speed window −3.2..8 m/s.
 */
export const DRIVE_TUNING = Object.freeze({
  throttle: 4,
  brake: 8,
  handbrake: 15,
  rolling: 1.65,
  steerPerSpeed: 0.26,
  minSpeed: -3.2,
  maxSpeed: 8,
  enterDistance: 3.4,
  exitMaxSpeed: 0.5,
});

export const WALK_TUNING = Object.freeze({
  walkSpeed: 5.3,
  runSpeed: 10.6,
  jumpVelocity: 6,
  gravity: 16,
  eyeHeight: 1.65,
  groundHeight: 1.45,
  doubleTapMs: 320,
});

