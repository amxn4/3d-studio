/**
 * Camera shots ("Filmregie") — a small shot list that can be played back as a
 * camera move and exported as JSON.
 *
 * Values follow the reference Game mode: at most 12 shots, each 0.5–30 s with a
 * field of view of 25–100°, positions within ±500 m.
 */
import type { CameraPreset } from '../types/studio';

export const SHOT_LIMITS = Object.freeze({
  maxShots: 12,
  minDurationSec: 0.5,
  maxDurationSec: 30,
  minFov: 25,
  maxFov: 100,
  maxPositionM: 500,
});

export interface CameraShot {
  id: string;
  name: string;
  /** Seconds this shot occupies in the sequence. */
  durationSec: number;
  /** Vertical field of view in degrees. */
  fov: number;
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  /** Optional preset this shot was captured from, for display. */
  preset?: CameraPreset;
}

/** Frame rate used when a shot list is turned into a video. */
export const SHOT_FPS = 30;

export function clampShot(shot: CameraShot): CameraShot {
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const clampPos = (v: number) => clamp(v, -SHOT_LIMITS.maxPositionM, SHOT_LIMITS.maxPositionM);
  return {
    ...shot,
    durationSec: Number(
      clamp(shot.durationSec, SHOT_LIMITS.minDurationSec, SHOT_LIMITS.maxDurationSec).toFixed(1),
    ),
    fov: Number(clamp(shot.fov, SHOT_LIMITS.minFov, SHOT_LIMITS.maxFov).toFixed(0)),
    position: { x: clampPos(shot.position.x), y: clampPos(shot.position.y), z: clampPos(shot.position.z) },
    target: { x: clampPos(shot.target.x), y: clampPos(shot.target.y), z: clampPos(shot.target.z) },
  };
}

/** Total length of the shot sequence. */
export function sequenceDuration(shots: CameraShot[]): number {
  return shots.reduce((sum, shot) => sum + shot.durationSec, 0);
}

/**
 * Camera pose at a given time in the sequence, linearly interpolated between
 * shot midpoints so the move never snaps.
 */
export function poseAtTime(
  shots: CameraShot[],
  timeSec: number,
): { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov: number } | null {
  if (shots.length === 0) return null;
  if (shots.length === 1) {
    const only = shots[0];
    return { position: only.position, target: only.target, fov: only.fov };
  }

  // Each shot owns its own slice; within a slice we ease from the previous shot's
  // pose to this one, so the sequence reads as one continuous move.
  const total = sequenceDuration(shots);
  const t = Math.max(0, Math.min(total, timeSec));
  let acc = 0;
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    if (t <= acc + shot.durationSec || i === shots.length - 1) {
      const local = Math.max(0, Math.min(1, (t - acc) / Math.max(1e-3, shot.durationSec)));
      const eased = local * local * (3 - 2 * local);
      const prev = shots[Math.max(0, i - 1)];
      const mix = (a: number, b: number) => a + (b - a) * eased;
      return {
        position: {
          x: mix(prev.position.x, shot.position.x),
          y: mix(prev.position.y, shot.position.y),
          z: mix(prev.position.z, shot.position.z),
        },
        target: {
          x: mix(prev.target.x, shot.target.x),
          y: mix(prev.target.y, shot.target.y),
          z: mix(prev.target.z, shot.target.z),
        },
        fov: mix(prev.fov, shot.fov),
      };
    }
    acc += shot.durationSec;
  }
  const last = shots[shots.length - 1];
  return { position: last.position, target: last.target, fov: last.fov };
}

/** Serialise the shot list in the same shape the reference engine exports. */
export function toStoryboardJson(shots: CameraShot[]): string {
  return JSON.stringify(
    {
      version: 'orbe-kamerashots/1',
      totalDurationSec: Number(sequenceDuration(shots).toFixed(2)),
      shots: shots.map((shot) => ({
        name: shot.name,
        duration: shot.durationSec,
        fov: shot.fov,
        position: [shot.position.x, shot.position.y, shot.position.z],
        target: [shot.target.x, shot.target.y, shot.target.z],
      })),
    },
    null,
    2,
  );
}
