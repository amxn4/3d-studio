/**
 * Path-following convolution for the offline render.
 *
 * A convolver cannot change its impulse response over time, so a moving source
 * used to be rendered from one fixed direction. This module does what the
 * reference renderer does: it cuts the signal into blocks, convolves each block
 * with the HRIR of the direction at that moment, and overlap-adds the results
 * with a Hann window. The direction therefore follows the keyframe path.
 */
import type { SpatialEmitter } from '../types/studio';
import { nearestDirection, type Ku100Dataset } from './ku100';
import type { SpatialKeyframe } from '../types/studio';

/** Pose at a time along a keyframe path, same rule as the live engine. */
export function poseAtPath(
  emitter: SpatialEmitter,
  timeSec: number,
): { azimuth: number; elevation: number; distance: number } {
  const path = emitter.spatialPath;
  if (!path || path.length === 0) {
    return { azimuth: emitter.azimuth, elevation: emitter.elevation, distance: emitter.distance };
  }
  const sorted = [...path].sort((a, b) => a.t - b.t);
  if (timeSec <= sorted[0].t) return sorted[0];
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.t) return last;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.t && timeSec <= b.t) {
      const f = (timeSec - a.t) / Math.max(1e-6, b.t - a.t);
      return {
        azimuth: a.azimuth + (b.azimuth - a.azimuth) * f,
        elevation: a.elevation + (b.elevation - a.elevation) * f,
        distance: a.distance + (b.distance - a.distance) * f,
      };
    }
  }
  return last;
}

export interface PathConvolutionOptions {
  /** Mono samples of the source, already at the render sample rate. */
  samples: Float32Array;
  sampleRate: number;
  emitter: SpatialEmitter;
  data: Ku100Dataset;
  /** Block length in seconds; the reference uses 0.2. */
  blockSec?: number;
}

/**
 * Convolve a mono signal with a direction that follows the emitter's path.
 * Returns stereo channels of the same length as the input.
 */
export function renderPathBinaural(options: PathConvolutionOptions): {
  left: Float32Array;
  right: Float32Array;
} {
  const { samples, sampleRate, emitter, data } = options;
  const total = samples.length;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  if (total === 0) return { left, right };

  const blockSec = options.blockSec ?? 0.2;
  const block = Math.max(256, Math.round(blockSec * sampleRate));
  const hop = Math.round(block / 2);
  const taps = data.taps;
  const ratio = sampleRate / data.sampleRate;

  // Periodic Hann window; with 50 % overlap the windows sum to one, so
  // overlap-add reconstructs the signal without gain ripple.
  const window = new Float32Array(block);
  for (let i = 0; i < block; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / block);
  }

  // Resample the short IR once per block onto the render rate.
  const windowed = new Float32Array(block);
  const hL = new Float32Array(Math.max(1, Math.round(taps * ratio)));
  const hR = new Float32Array(hL.length);

  for (let start = 0; start < total; start += hop) {
    const midTime = (start + block / 2) / sampleRate;
    const pose = poseAtPath(emitter, midTime);
    const direction = nearestDirection(data, pose.azimuth, pose.elevation);
    const baseL = (direction * data.ears + 0) * taps;
    const baseR = (direction * data.ears + 1) * taps;

    // Nearest-neighbour resampling of a 128-tap IR is plenty at 44.1/48 kHz.
    for (let i = 0; i < hL.length; i += 1) {
      const src = Math.min(taps - 1, Math.round(i / ratio));
      hL[i] = data.irs[baseL + src];
      hR[i] = data.irs[baseR + src];
    }

    // Distance attenuation at the block's pose, consistent with the live engine.
    const distGain = Math.min(1, 1.6 / (1.6 + 1.05 * Math.max(0, pose.distance - 1.6)));

    for (let n = 0; n < block; n += 1) {
      const index = start + n;
      windowed[n] = index < total ? samples[index] * window[n] * distGain : 0;
    }

    // Direct convolution of the windowed block with both ears.
    for (let n = 0; n < block; n += 1) {
      const x = windowed[n];
      if (x === 0) continue;
      const out = start + n;
      const limit = Math.min(hL.length, total - out);
      for (let k = 0; k < limit; k += 1) {
        left[out + k] += x * hL[k];
        right[out + k] += x * hR[k];
      }
    }
  }

  return { left, right };
}

/**
 * Turn a source buffer into mono samples at the render rate, honouring the
 * emitter's window and loop setting.
 */
export function extractSamples(
  buffer: AudioBuffer,
  sampleRate: number,
  emitter: SpatialEmitter,
  durationSec: number,
): Float32Array {
  const frameCount = Math.max(0, Math.ceil(durationSec * sampleRate));
  const out = new Float32Array(frameCount);
  const channelCount = buffer.numberOfChannels;
  const sourceRate = buffer.sampleRate;
  const startAt = Math.max(0, emitter.startOffsetSec ?? 0);
  const endAt = Math.min(durationSec, emitter.endSec ?? durationSec);
  const loop = emitter.loop !== false;

  for (let i = 0; i < frameCount; i += 1) {
    const t = i / sampleRate;
    if (t < startAt || t > endAt) continue;
    // Position inside the clip, in source frames.
    let pos = (t - startAt) * sourceRate;
    if (pos >= buffer.length) {
      if (!loop) continue;
      pos = pos % buffer.length;
    }
    const i0 = Math.floor(pos);
    const i1 = Math.min(buffer.length - 1, i0 + 1);
    const frac = pos - i0;
    let value = 0;
    for (let c = 0; c < channelCount; c += 1) {
      const data = buffer.getChannelData(c);
      value += data[i0] + (data[i1] - data[i0]) * frac;
    }
    out[i] = value / channelCount;
  }
  return out;
}

export type { SpatialKeyframe };
