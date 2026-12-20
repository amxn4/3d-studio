import type { MotionPattern } from '../types/studio';

export const LISTENER_HEIGHT = 1.45;

export interface CartesianCoords {
  x: number;
  y: number;
  z: number;
}

export function getAnimatedSpherical(
  azimuth: number,
  elevation: number,
  distance: number,
  motion: MotionPattern,
  motionSpeed: number,
  elapsedSeconds: number,
): { azimuth: number; elevation: number; distance: number } {
  if (motion === 'static' || elapsedSeconds === 0) {
    return { azimuth, elevation, distance };
  }

  const t = elapsedSeconds * motionSpeed;

  switch (motion) {
    case 'orbit': {
      const nextAz = ((azimuth + t * 26 + 180) % 360) - 180;
      const nextEl = Math.max(-45, Math.min(82, elevation + Math.sin(t * 0.9) * 6));
      return { azimuth: nextAz, elevation: nextEl, distance };
    }
    case 'figure8': {
      const nextAz = ((azimuth + Math.sin(t * 0.85) * 65 + 180) % 360) - 180;
      const nextEl = Math.max(-45, Math.min(82, elevation + Math.sin(t * 1.7) * 16));
      const nextDist = Math.max(0.8, Math.min(18, distance + Math.cos(t * 0.85) * 0.6));
      return { azimuth: nextAz, elevation: nextEl, distance: nextDist };
    }
    case 'pendulum': {
      const nextAz = ((azimuth + Math.sin(t * 1.1) * 40 + 180) % 360) - 180;
      return { azimuth: nextAz, elevation, distance };
    }
    default:
      return { azimuth, elevation, distance };
  }
}

/**
 * Maps real meters (0.5..20m) onto 3D stage scene radius (1.1..6.6 units)
 * so close and distant emitters remain cleanly visible inside the dome.
 */
export function metersToStageRadius(distanceMeters: number): number {
  // The reference clamps at 9 m; we allow much farther so an object can be
  // pushed out past the dome instead of hitting an invisible wall at the edge.
  const clamped = Math.max(0.3, Math.min(120, distanceMeters));
  return 0.85 + (clamped / 120) * 34.5;
}

export function stageRadiusToMeters(radius: number): number {
  const norm = Math.max(0, Math.min(1, (radius - 0.85) / 34.5));
  return Number((norm * 120).toFixed(1));
}

export function sphericalToWorld(
  azimuthDeg: number,
  elevationDeg: number,
  distanceMeters: number,
  listenerHeight = LISTENER_HEIGHT,
): CartesianCoords {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const r = metersToStageRadius(distanceMeters);
  const horiz = r * Math.cos(el);
  // Convention follows the reference engine: azimuth 0 = FRONT = +Z,
  // +90 = RIGHT = +X. The stage, the acoustic solver and the bust model all use
  // this basis, so picture and sound can never disagree.
  const x = horiz * Math.sin(az);
  const z = horiz * Math.cos(az);
  const y = Math.max(0.28, listenerHeight + r * Math.sin(el));
  return { x, y, z };
}

export function worldXZToAzimuthDistance(
  x: number,
  z: number,
): { azimuth: number; distance: number } {
  // Follow the pointer all the way, with no cap at the dome edge.
  const stageR = Math.max(0.85, Math.min(35.35, Math.hypot(x, z)));
  const distance = Math.max(0.3, Math.min(120, stageRadiusToMeters(stageR)));
  const azRad = Math.atan2(x, z);
  const azimuth = Math.round((azRad * 180) / Math.PI);
  return { azimuth, distance };
}

/**
 * Pose along a keyframe path at a given time.
 *
 * Follows the reference engine exactly: smoothstep between keys (ease-in-out,
 * C1-continuous at the keys, no overshoot), separate interpolation of azimuth,
 * elevation and distance, and no extrapolation past the first or last key.
 *
 * The stage and the audio engine both call this, so a keyframe can never put the
 * picture and the sound in different places.
 */
export function pathPoseAt(
  path: Array<{ t: number; azimuth: number; elevation: number; distance: number }> | undefined,
  timeSec: number,
  fallback: { azimuth: number; elevation: number; distance: number },
): { azimuth: number; elevation: number; distance: number } {
  if (!path || path.length === 0) return fallback;
  const sorted = [...path].sort((a, b) => a.t - b.t);
  if (timeSec <= sorted[0].t) {
    const first = sorted[0];
    return { azimuth: first.azimuth, elevation: first.elevation, distance: first.distance };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.t) {
    return { azimuth: last.azimuth, elevation: last.elevation, distance: last.distance };
  }
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.t && timeSec <= b.t) {
      const raw = (timeSec - a.t) / Math.max(1e-6, b.t - a.t);
      const f = raw * raw * (3 - 2 * raw);
      return {
        azimuth: a.azimuth + (b.azimuth - a.azimuth) * f,
        elevation: a.elevation + (b.elevation - a.elevation) * f,
        distance: a.distance + (b.distance - a.distance) * f,
      };
    }
  }
  return { azimuth: last.azimuth, elevation: last.elevation, distance: last.distance };
}

export function dbToLinear(db: number): number {
  if (db <= -47.5) return 0;
  return Math.pow(10, db / 20);
}
