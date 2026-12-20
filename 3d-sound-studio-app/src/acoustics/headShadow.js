/**
 * Head shadow (interaural level / high-frequency shadowing).
 *
 * Ported 1:1 from ORBE `game_head_shadow.js`. A smooth, bounded approximation
 * for the stereo compatibility path. It is NOT a measured HRTF and models no
 * elevation or pinna cues.
 *
 * @param {number} angle  source direction projected on the listener's right
 *                        axis, in [-1, 1] (1 = hard right, -1 = hard left)
 * @param {0|1} side      0 = left ear, 1 = right ear
 * @returns {{amount:number, cutoff:number, gain:number}}
 *   `amount` in [0,1] (0 = no shadow), `cutoff` in Hz, `gain` linear amplitude
 */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function headShadow(angle, side) {
  const a = Number.isFinite(angle) ? clamp(angle, -1, 1) : 0;
  // The far ear is the one on the opposite side of the incoming direction.
  const far = side === 0 ? Math.max(0, a) : Math.max(0, -a);
  const u = clamp((far - 0.04) / 0.84, 0, 1);
  const amount = u * u * (3 - 2 * u); // smoothstep
  return {
    amount,
    cutoff: 18500 * Math.exp(Math.log(5600 / 18500) * amount),
    gain: 1 - 0.22 * amount,
  };
}

/**
 * Source radiation pattern for a talking head: forward-facing mouth spectrum.
 * Ambience stays omnidirectional (callers simply skip this).
 *
 * Ported 1:1 from ORBE `game_source_radiation.js` (`voiceRadiation`).
 *
 * @param {number[]} source   source position [x,y,z]
 * @param {number[]} listener listener position [x,y,z]
 * @param {number} yaw        source facing yaw in radians (0 = +Z)
 * @returns {{gain:number, cutoff:number, angle:number}} gain linear, cutoff Hz, angle degrees
 */
export function voiceRadiation(source, listener, yaw) {
  const dx = listener[0] - source[0];
  const dz = listener[2] - source[2];
  const d = Math.max(0.001, Math.hypot(dx, dz));
  const dot = Math.max(-1, Math.min(1, (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / d));
  const forward = (1 + dot) * 0.5;
  return {
    gain: 0.35 + 0.65 * forward,
    cutoff: Math.max(1800, Math.min(18000, 18000 * Math.exp(-2.3 * (1 - forward)))),
    angle: (Math.acos(dot) * 180) / Math.PI,
  };
}
