/**
 * Small vector helpers. Vectors are plain `[x, y, z]` arrays in metres so the
 * module set stays framework agnostic (no `three` dependency).
 *
 * Coordinate convention used everywhere in this package: +Y up, -Z forward,
 * right-handed, units in metres. See README.md.
 */

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a, b) => len(sub(a, b));
export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
export const lerp = (a, b, t) => add(a, scale(sub(b, a), t));

export function normalize(a) {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0];
}

/** Accepts `[x,y,z]` or `{x,y,z}` (e.g. THREE.Vector3) and returns `[x,y,z]`. */
export function toVec3(p, fallback = [0, 0, 0]) {
  if (!p) return fallback.slice();
  if (Array.isArray(p)) return [Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0];
  if (typeof p === 'object') return [Number(p.x) || 0, Number(p.y) || 0, Number(p.z) || 0];
  return fallback.slice();
}

/**
 * Distance attenuation used by the original engine for reflections and
 * diffraction: flat inside 1.6 m, then a hyperbola that keeps falling.
 * Identical formula to `freeField` in reflection_geometry.js.
 */
export const freeField = (d) => Math.min(1, 1.6 / (1.6 + 1.05 * Math.max(0, d - 1.6)));

/**
 * Rotate a vector by a quaternion given as `[x, y, z, w]`.
 * Used to derive the listener basis from a camera quaternion without `three`.
 */
export function rotateByQuaternion(q, v) {
  if (!Array.isArray(q) || q.length !== 4) return v.slice();
  const [x, y, z, w] = q;
  const t = [
    2 * (y * v[2] - z * v[1]),
    2 * (z * v[0] - x * v[2]),
    2 * (x * v[1] - y * v[0]),
  ];
  return [
    v[0] + w * t[0] + (y * t[2] - z * t[1]),
    v[1] + w * t[1] + (z * t[0] - x * t[2]),
    v[2] + w * t[2] + (x * t[1] - y * t[0]),
  ];
}

/**
 * Listener orientation basis.
 *
 * Priority: explicit `right`/`forward`/`up` vectors, then `quaternion`
 * (`[x,y,z,w]`), then `yaw` (radians, 0 = looking down -Z).
 * Returns orthonormal-ish unit vectors `{right, forward, up}`.
 */
export function listenerBasis(listener = {}) {
  if (listener.right) {
    const right = normalize(toVec3(listener.right, [1, 0, 0]));
    const up = listener.up ? normalize(toVec3(listener.up, [0, 1, 0])) : [0, 1, 0];
    const forward = listener.forward
      ? normalize(toVec3(listener.forward, [0, 0, -1]))
      : normalize(cross(up, right));
    return { right, forward, up };
  }
  if (listener.quaternion) {
    return {
      right: normalize(rotateByQuaternion(listener.quaternion, [1, 0, 0])),
      forward: normalize(rotateByQuaternion(listener.quaternion, [0, 0, -1])),
      up: normalize(rotateByQuaternion(listener.quaternion, [0, 1, 0])),
    };
  }
  const yaw = Number.isFinite(listener.yaw) ? listener.yaw : 0;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { right: [c, 0, -s], forward: [-s, 0, -c], up: [0, 1, 0] };
}

/** Convert a horizontal (or full) direction into an equal-power stereo pan in [-1, 1]. */
export function panFromDirection(direction, basis) {
  const n = normalize(direction);
  if (len(n) < 1e-9) return 0;
  return clamp(dot(n, basis.right), -1, 1);
}
