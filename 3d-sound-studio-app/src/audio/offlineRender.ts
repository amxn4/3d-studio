/**
 * Local offline mixdown.
 *
 * Renders the current scene to a WAV file in the browser using
 * OfflineAudioContext — no server, no paid service. The graph mirrors the live
 * one: one buffer source per object, HRTF panner, gain, master bus and limiter.
 *
 * Honest limits: only objects with a decoded audio buffer are rendered. Objects
 * that only have a synth voice are skipped and reported, because synthesising
 * them offline would be a different signal path than what you hear live.
 */
import type { RoomAcoustics, SpatialEmitter } from '../types/studio';
import { createBinauralPair, loadKu100, nearestDirection } from './ku100';
import { extractSamples, poseAtPath, renderPathBinaural } from './offlinePath';

export interface OfflineRenderOptions {
  emitters: SpatialEmitter[];
  acoustics: RoomAcoustics;
  durationSec: number;
  /** Decoded buffers keyed by the emitter's customAudioKey. */
  buffers: Map<string, AudioBuffer>;
  sampleRate?: number;
  /** Render with the measured KU100 dataset instead of the browser HRTF. */
  useKu100?: boolean;
}

export interface OfflineRenderResult {
  blob: Blob;
  renderedSec: number;
  renderedSources: number;
  skipped: string[];
  peak: number;
  /** Gain applied to reach −1.5 dBFS, in dB. */
  normalisationDb?: number;
  /** Which binaural renderer produced this file. */
  renderMode?: string;
}

/** Encode interleaved stereo float samples as 16-bit PCM WAV. */
function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const numChannels = channels.length;
  const numFrames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let frame = 0; frame < numFrames; frame += 1) {
    for (let channel = 0; channel < numChannels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channels[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/** Owner spherical pose -> canonical metres, right-handed, −Z forward. */
function toPosition(emitter: SpatialEmitter): { x: number; y: number; z: number } {
  const az = (emitter.azimuth * Math.PI) / 180;
  const el = (emitter.elevation * Math.PI) / 180;
  const horizontal = Math.cos(el) * emitter.distance;
  return {
    x: horizontal * Math.sin(az),
    y: 1.45 + emitter.distance * Math.sin(el),
    z: horizontal * Math.cos(az),
  };
}

export async function renderSceneToWav(options: OfflineRenderOptions): Promise<OfflineRenderResult> {
  const { emitters, acoustics, durationSec, buffers } = options;
  const sampleRate = options.sampleRate ?? 48000;
  const duration = Math.max(1, Math.min(120, durationSec));

  const ctx = new OfflineAudioContext(2, Math.ceil(sampleRate * duration), sampleRate);

  // Master bus mirrors the live chain: gain -> limiter -> destination.
  const masterGain = ctx.createGain();
  masterGain.gain.value = Math.max(
    0.05,
    Math.min(1.2, (0.55 * Math.pow(10, acoustics.masterGainDb / 20)) / Math.pow(10, -1.5 / 20)),
  );
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 6;
  limiter.ratio.value = 8;

  const reverbConvolver = ctx.createConvolver();
  const irLength = Math.max(1, Math.floor(sampleRate * 0.85));
  const ir = ctx.createBuffer(2, irLength, sampleRate);
  let seed = 1519;
  for (let channel = 0; channel < 2; channel += 1) {
    const data = ir.getChannelData(channel);
    for (let i = 0; i < irLength; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed / 4294967296) * 2 - 1;
      data[i] = noise * Math.pow(1 - i / irLength, 3) * 0.15;
    }
  }
  reverbConvolver.buffer = ir;
  const reverbSend = ctx.createGain();
  reverbSend.gain.value = 0.05;
  reverbSend.connect(reverbConvolver);
  reverbConvolver.connect(masterGain);

  masterGain.connect(limiter);
  limiter.connect(ctx.destination);

  const listener = ctx.listener;
  if (listener.forwardX) {
    const yaw = (acoustics.headYawDeg * Math.PI) / 180;
    const pitch = (acoustics.headPitchDeg * Math.PI) / 180;
    listener.positionX.value = 0;
    listener.positionY.value = 1.45;
    listener.positionZ.value = 0;
    listener.forwardX.value = Math.sin(yaw) * Math.cos(pitch);
    listener.forwardY.value = -Math.sin(pitch);
    listener.forwardZ.value = Math.cos(yaw) * Math.cos(pitch);
    listener.upX.value = 0;
    listener.upY.value = 1;
    listener.upZ.value = 0;
  }

  // KU100 mode: measured HRIRs replace the panner's generic HRTF.
  const ku100 = options.useKu100 ? await loadKu100().catch(() => null) : null;

  const skipped: string[] = [];
  let renderedSources = 0;

  for (const emitter of emitters) {
    if (emitter.muted) continue;
    const buffer = emitter.customAudioKey ? buffers.get(emitter.customAudioKey) : undefined;
    if (!buffer) {
      skipped.push(emitter.name);
      continue;
    }
    const startAt = Math.max(0, emitter.startOffsetSec ?? 0);
    if (startAt >= duration) {
      skipped.push(emitter.name);
      continue;
    }
    const endAt = Math.min(duration, emitter.endSec ?? duration);
    const playable = Math.max(0.05, endAt - startAt);

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const gain = ctx.createGain();
    const db = emitter.muted ? -48 : emitter.gainDb;
    gain.gain.value = Math.min(1, Math.pow(10, db / 20) * 0.9);

    const position = toPosition(emitter);
    // Distance attenuation is shared by both modes so the level stays comparable.
    const distanceGain =
      1.6 / (1.6 + 1.05 * Math.max(0, emitter.distance - 1.6));
    const distanceNode = ctx.createGain();
    distanceNode.gain.value = Math.min(1, distanceGain);

    source.connect(gain);
    gain.connect(distanceNode);

    if (ku100) {
      const hasPath = (emitter.spatialPath?.length ?? 0) > 1;
      if (hasPath) {
        // A moving source needs the HRIR to change over time. A convolver cannot
        // do that, so the block convolution runs here and its stereo result is
        // played into the same master bus as everything else.
        const samples = extractSamples(buffer, ctx.sampleRate, emitter, duration);
        const stereo = renderPathBinaural({
          samples,
          sampleRate: ctx.sampleRate,
          emitter,
          data: ku100,
        });
        const rendered = ctx.createBuffer(2, stereo.left.length, ctx.sampleRate);
        const leftData = rendered.getChannelData(0);
        const rightData = rendered.getChannelData(1);
        leftData.set(stereo.left);
        rightData.set(stereo.right);
        const moving = ctx.createBufferSource();
        moving.buffer = rendered;
        distanceNode.gain.value = 1; // distance is already applied per block
        moving.connect(distanceNode);
        distanceNode.connect(masterGain);
        const wet = ctx.createGain();
        wet.gain.value = 0.25;
        distanceNode.connect(wet);
        wet.connect(reverbSend);
        source.disconnect();
        moving.start(startAt);
      } else {
        const direction = nearestDirection(ku100, emitter.azimuth, emitter.elevation);
        const pair = createBinauralPair(ctx, ku100, direction);
        distanceNode.connect(pair.input);
        pair.output.connect(masterGain);
        const wet = ctx.createGain();
        wet.gain.value = 0.25;
        pair.output.connect(wet);
        wet.connect(reverbSend);
      }
    } else {
      const panner = ctx.createPanner();
      panner.panningModel = acoustics.hrtfModel === 'Objekt' ? 'equalpower' : 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 1.6;
      panner.maxDistance = 10000;
      panner.rolloffFactor = 1.05;
      panner.positionX.value = position.x;
      panner.positionY.value = position.y;
      panner.positionZ.value = position.z;
      distanceNode.connect(panner);
      panner.connect(masterGain);
      const wet = ctx.createGain();
      wet.gain.value = 0.25;
      panner.connect(wet);
      wet.connect(reverbSend);
    }

    // Loop only the rendered window so a long ambience does not stop early.
    source.loop = true;
    source.start(startAt);
    source.stop(startAt + playable);
    renderedSources += 1;
  }

  const rendered = await ctx.startRendering();

  const left = rendered.getChannelData(0);
  const right = rendered.getChannelData(1);
  let peak = 0;
  for (let i = 0; i < left.length; i += 1) {
    const value = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (value > peak) peak = value;
  }

  // Normalise the peak to −1.5 dBFS, exactly like the reference renderer does,
  // so an exported mix has a usable level instead of a quiet demo.
  const targetPeak = Math.pow(10, -1.5 / 20);
  const normGain = peak > 0 ? targetPeak / peak : 1;
  if (normGain !== 1) {
    for (let i = 0; i < left.length; i += 1) {
      left[i] = Math.max(-1, Math.min(1, left[i] * normGain));
      right[i] = Math.max(-1, Math.min(1, right[i] * normGain));
    }
  }

  return {
    blob: encodeWav([left, right], rendered.sampleRate),
    renderedSec: rendered.duration,
    renderedSources,
    skipped,
    peak,
    renderMode: ku100 ? 'KU100' : 'Browser-HRTF',
    normalisationDb: 20 * Math.log10(normGain),
  };
}
