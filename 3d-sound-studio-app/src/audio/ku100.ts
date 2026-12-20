/**
 * KU100 binaural rendering.
 *
 * Loads the same measured HRIR dataset the 3D Sound Studio server uses
 * (`HRIR_L2702.sofa`, 2702 directions, 2 ears, 128 taps at 48 kHz), converted to
 * a compact binary at build time. For a source direction we pick the nearest
 * measured direction and convolve the mono signal with that pair of impulse
 * responses — a real binaural render, not the browser's generic HRTF.
 *
 * Conventions: our azimuth is degrees with 0 = front and +90 = right. The KU100
 * dataset counts azimuth counter-clockwise, so the lookup negates it, exactly as
 * the reference renderer does.
 */

export interface Ku100Dataset {
  positions: number;
  ears: number;
  taps: number;
  sampleRate: number;
  azimuths: Float32Array;
  elevations: Float32Array;
  /** Interleaved [position][ear][tap] as normalised floats. */
  irs: Float32Array;
}

let cache: Ku100Dataset | null = null;
let loading: Promise<Ku100Dataset> | null = null;

/** Load and decode the HRIR asset once; repeated calls share the result. */
export async function loadKu100(url = '/hrir/ku100.bin'): Promise<Ku100Dataset> {
  if (cache) return cache;
  if (loading) return loading;
  loading = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`KU100 asset not available (${response.status}).`);
    const buffer = await response.arrayBuffer();
    const view = new DataView(buffer);
    const headerLength = view.getUint32(0, true);
    const header = JSON.parse(
      new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)),
    ) as { positions: number; ears: number; taps: number; sampleRate: number };
    if (header.positions !== 2702 || header.taps !== 128) {
      throw new Error('Unexpected KU100 asset layout.');
    }

    let offset = 4 + headerLength;
    const azimuths = new Float32Array(buffer.slice(offset, offset + header.positions * 4));
    offset += header.positions * 4;
    const elevations = new Float32Array(buffer.slice(offset, offset + header.positions * 4));
    offset += header.positions * 4;
    const raw = new Int16Array(buffer.slice(offset));
    const irs = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) irs[i] = raw[i] / 32768;

    cache = {
      positions: header.positions,
      ears: header.ears,
      taps: header.taps,
      sampleRate: header.sampleRate,
      azimuths,
      elevations,
      irs,
    };
    return cache;
  })();
  return loading;
}

/** Nearest measured direction for an azimuth/elevation pair, in degrees. */
export function nearestDirection(
  data: Ku100Dataset,
  azimuthDeg: number,
  elevationDeg: number,
): number {
  // KU100 azimuth is counter-clockwise, our azimuth is clockwise.
  const targetAz = ((-azimuthDeg % 360) + 360) % 360;
  const targetEl = Math.max(-90, Math.min(90, elevationDeg));
  const targetElRad = (targetEl * Math.PI) / 180;

  let best = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < data.positions; i += 1) {
    const azRad = (data.azimuths[i] * Math.PI) / 180;
    const elRad = (data.elevations[i] * Math.PI) / 180;
    // Dot product of the two unit directions: cheaper and correct across the
    // azimuth wrap, unlike a naive difference of angles.
    const score =
      Math.cos(elRad) * Math.cos(targetElRad) * Math.cos(azRad - (targetAz * Math.PI) / 180) +
      Math.sin(elRad) * Math.sin(targetElRad);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/**
 * Build one ear's impulse response buffer for a direction.
 *
 * The dataset is 48 kHz; a browser context may run at 44.1 kHz, and a convolver
 * rejects a buffer whose sample rate differs. So the IR is resampled with linear
 * interpolation to whatever rate the context uses.
 */
export function buildIrrBuffer(
  ctx: BaseAudioContext,
  data: Ku100Dataset,
  directionIndex: number,
  ear: 0 | 1,
): AudioBuffer {
  const base = (directionIndex * data.ears + ear) * data.taps;
  const ctxRate = ctx.sampleRate;

  if (Math.abs(ctxRate - data.sampleRate) < 1) {
    const buffer = ctx.createBuffer(1, data.taps, ctxRate);
    const target = buffer.getChannelData(0);
    for (let i = 0; i < data.taps; i += 1) target[i] = data.irs[base + i];
    return buffer;
  }

  const ratio = ctxRate / data.sampleRate;
  const outLength = Math.max(1, Math.round(data.taps * ratio));
  const buffer = ctx.createBuffer(1, outLength, ctxRate);
  const target = buffer.getChannelData(0);
  for (let i = 0; i < outLength; i += 1) {
    const sourcePos = i / ratio;
    const i0 = Math.floor(sourcePos);
    const i1 = Math.min(data.taps - 1, i0 + 1);
    const frac = sourcePos - i0;
    const a = i0 < data.taps ? data.irs[base + i0] : 0;
    const b = data.irs[base + i1];
    target[i] = a + (b - a) * frac;
  }
  return buffer;
}

/**
 * Binaural chain for one source: mono input is convolved with the left and the
 * right HRIR and merged into stereo.
 */
export function createBinauralPair(
  ctx: BaseAudioContext,
  data: Ku100Dataset,
  directionIndex: number,
): { input: AudioNode; output: AudioNode; dispose: () => void } {
  const input = ctx.createGain();
  const left = ctx.createConvolver();
  const right = ctx.createConvolver();
  left.normalize = false;
  right.normalize = false;
  left.buffer = buildIrrBuffer(ctx, data, directionIndex, 0);
  right.buffer = buildIrrBuffer(ctx, data, directionIndex, 1);

  const merger = ctx.createChannelMerger(2);
  input.connect(left);
  input.connect(right);
  left.connect(merger, 0, 0);
  right.connect(merger, 0, 1);

  return {
    input,
    output: merger,
    dispose: () => {
      for (const node of [input, left, right, merger]) {
        try {
          node.disconnect();
        } catch {
          // already disconnected
        }
      }
    },
  };
}
