/**
 * Diffuse late reverberation: synthetic impulse response + send gain.
 *
 * Ported 1:1 from ORBE `game_room_late.js` (impulse generator) and
 * `game_room_physics.js` (RT60). The generated IR is a decorated noise burst
 * with three exponential decays (350 Hz low band, 3.5 kHz high band and the
 * residual). It is NOT a measured room impulse response and NOT a convolution
 * with real geometry.
 *
 * Units: seconds, Hz, linear amplitude. Sample arrays are Float32 data.
 */

import { LATE_SEND_MAX, PORTAL_COUPLING_MAX, SPEED_OF_SOUND } from './constants.js';

const LN1000 = 6.907755; // ln(1000): 60 dB in natural-log units

/**
 * Deterministic reverb impulse response.
 *
 * @param {object} args
 * @param {number[]} args.rt60          three RT60 values (low/mid/high), seconds
 * @param {number}   [args.sampleRate=48000]
 * @param {number}   [args.seed=72643]
 * @param {number}   [args.preDelay=0.022]  seconds
 * @param {number}   [args.bloom=0.035]     seconds of fade-in
 * @param {number}   [args.lengthScale=1.07] length multiplier on max RT60
 * @param {number}   [args.tailPad=0.045]   extra seconds
 * @param {number}   [args.amplitude=0.028] output scale
 * @returns {{sampleRate:number, length:number, channels:Float32Array[]}}
 */
export function makeReverbImpulse({
  rt60,
  sampleRate = 48000,
  seed = 72643,
  preDelay = 0.022,
  bloom = 0.035,
  lengthScale = 1.07,
  tailPad = 0.045,
  amplitude = 0.028,
}) {
  const ts = Array.isArray(rt60) && rt60.length >= 3 ? rt60.slice(0, 3) : [0.5, 0.5, 0.5];
  const sr = Math.max(1, Math.floor(sampleRate));
  const N = Math.ceil(sr * (Math.max(...ts) * lengthScale + tailPad));
  const lo = 1 - Math.exp((-2 * Math.PI * 350) / sr);
  const mi = 1 - Math.exp((-2 * Math.PI * 3500) / sr);
  // The original keeps one PRNG stream running across both channels, so the
  // left/right noise is decorrelated but reproducible.
  let state = seed >>> 0;
  const channels = [];

  for (let ch = 0; ch < 2; ch++) {
    let l = 0;
    let m = 0;
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const noise = (state / 4294967296) * 2 - 1;
      l += lo * (noise - l);
      m += mi * (noise - m);
      const time = i / sr - preDelay;
      if (time < 0) continue;
      const r = Math.min(1, time / bloom);
      out[i] =
        amplitude *
        Math.sqrt(48000 / sr) *
        r *
        (l * Math.exp((-LN1000 * time) / ts[0]) +
          (m - l) * Math.exp((-LN1000 * time) / ts[1]) +
          (noise - m) * Math.exp((-LN1000 * time) / ts[2]));
    }
    channels.push(out);
  }

  return { sampleRate: sr, length: N, channels };
}

/**
 * Send gain into the late-reverb bus.
 *
 * `amount = min(0.18, 0.095 * coupling / (1 + distance/9))`, multiplied by the
 * caller's enable flag (outside a room the send is 0).
 *
 * @param {object} args
 * @param {number} [args.coupling=0]     portal coupling in [0, 1]
 * @param {number} args.distance         source->listener distance, metres
 * @param {boolean} [args.inRoom=true]   false outdoors / mutes the send
 * @param {boolean} [args.enabled=true]
 * @returns {number} linear send gain in [0, 0.18]
 */
export function lateReverbSend({ coupling = 0, distance = 0, inRoom = true, enabled = true }) {
  if (!enabled || !inRoom) return 0;
  const c = Math.max(0, Math.min(1, coupling));
  const d = Math.max(0, distance);
  return Math.min(LATE_SEND_MAX, (0.095 * c) / (1 + d / 9));
}

/**
 * Coupling for a hallway/portal passage: `min(0.6, 0.75/(1+path/14))`.
 *
 * @param {number} totalPath  metres
 * @returns {number}
 */
export function portalPathCoupling(totalPath) {
  return Math.min(PORTAL_COUPLING_MAX, 0.75 / (1 + Math.max(0, totalPath) / 14));
}

/**
 * Retain time for an old room tail before its nodes are released,
 * `min(5200, max(rt60)*1100 + 250)` ms. Returned in milliseconds.
 *
 * @param {number[]} rt60
 * @returns {number}
 */
export function roomTailRetainMs(rt60) {
  return Math.min(5200, Math.max(...rt60) * 1100 + 250);
}

/**
 * Direct-path delay in seconds, clamped to a Web Audio `createDelay(2)` buffer.
 * @param {number} distance metres
 * @returns {number} seconds
 */
export function directDelay(distance) {
  return Math.min(1.95, distance / SPEED_OF_SOUND);
}
