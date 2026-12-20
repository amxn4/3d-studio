import type { PromptVariant, RoomAcoustics, SpatialEmitter, SynthTimbre } from './studioTypes';
import { dbToLinear, getAnimatedSpherical, LISTENER_HEIGHT, pathPoseAt, sphericalToWorld } from './spatialMath';
import type { SourceAcoustics } from './acousticBridge';
import { buildIrrBuffer, loadKu100, nearestDirection, type Ku100Dataset } from './ku100';
import type { MaterialMode, OrbFx, RoomPreset } from './studioTypes';

/**
 * Room presets for the per-source reverb, copied from the 3D Sound Studio catalogue:
 * RT60 in seconds plus the early tap delays that give each room its character.
 */
const ROOM_PRESETS: Record<RoomPreset, { rt60: number; wet: number; taps: number[] }> = {
  dom: { rt60: 4.5, wet: 0.42, taps: [0.09, 0.17, 0.31] },
  hall: { rt60: 1.8, wet: 0.38, taps: [0.05, 0.11] },
  kino: { rt60: 0.9, wet: 0.3, taps: [0.03] },
  tunnel: { rt60: 2.6, wet: 0.5, taps: [0.12, 0.24, 0.36, 0.48] },
  small: { rt60: 0.45, wet: 0.22, taps: [] },
  wood: { rt60: 0.7, wet: 0.25, taps: [0.02] },
};

/** Material colouring: high-pass, low-pass and overall damping. */
const MATERIALS: Record<MaterialMode, { hp: number; lp: number; gain: number }> = {
  telephone: { hp: 300, lp: 3300, gain: 0.9 },
  door: { hp: 0, lp: 700, gain: 0.65 },
  cloth: { hp: 0, lp: 2800, gain: 0.82 },
};

export interface TrackAudioModifier {
  muted: boolean;
  solo: boolean;
  gain: number;
}

interface VoiceNodes {
  gain: GainNode;
  panner: PannerNode;
  /** KU100 binaural path, used instead of the panner when measured HRIRs are on. */
  binaural?: {
    left: ConvolverNode;
    right: ConvolverNode;
    merger: ChannelMergerNode;
    distance: GainNode;
    directionIndex: number;
    lastSwapAt: number;
  };
  filter: BiquadFilterNode;
  analyser: AnalyserNode;
  /** Per-voice reverb send, so one source cannot set another's wet level. */
  reverbGain?: GainNode;
  /** Air-absorption gain stage (distance-dependent high-frequency damping). */
  airGain?: GainNode;
  /** Primary buffer source, used for the Doppler playback-rate shift. */
  sourceNode?: AudioBufferSourceNode;
  /** FX chain nodes (created lazily per source from orb.fx). */
  fx?: {
    hp: BiquadFilterNode;
    lp: BiquadFilterNode;
    wet: GainNode;
    duck: GainNode;
  };
  /** Source directivity stage (talking head radiation pattern). */
  radiationGain?: GainNode;
  radiationFilter?: BiquadFilterNode;
  /** Diffracted "around the corner" path: delay -> filter -> gain -> panner. */
  diffraction?: { delay: DelayNode; filter: BiquadFilterNode; gain: GainNode };
  /** Fixed pool of early-reflection slots (delay + gain + stereo pan). */
  taps: Array<{ delay: DelayNode; gain: GainNode; pan: StereoPannerNode }>;
  oscillators: OscillatorNode[];
  noiseSources: AudioBufferSourceNode[];
  lfo?: OscillatorNode;
  timbre: SynthTimbre;
  baseFreq: number;
  customKey?: string;
}

/**
 * Procedural HRTF Web Audio engine with domain-authentic nature & spatial synthesis
 * (birds, river water, rain, wind, fire, thunder, synths) and custom imported audio buffers.
 */
export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private customBuffers = new Map<string, AudioBuffer>();
  private voices = new Map<string, VoiceNodes>();
  private meterBuffer = new Uint8Array(64);
  private isPlaying = false;
  private stepTimer: number | null = null;
  private stepIndex = 0;
  private pendingListener: { yawDeg: number; pitchDeg: number; x?: number; y?: number; z?: number } | null = null;
  private lastListenerAt = 0;
  private ku100Data: Ku100Dataset | null = null;
  private ku100Wanted = false;
  /** Previous distance per source, for the Doppler pitch shift. */
  private lastDistance = new Map<string, { distance: number; at: number }>();
  /** Deterministic elevation scatter per source so it does not jitter per frame. */
  private elevationJitter = new Map<string, number>();
  /** Low-frequency send bus, driven by the LFE-Send knob. */
  private lfeSend: GainNode | null = null;
  private lfeFilter: BiquadFilterNode | null = null;
  /**
   * Per-source results from the ported 3D Sound Studio geometric acoustics. Empty means
   * "no room computed yet", and every source is treated as unobstructed.
   */
  private acoustics = new Map<string, SourceAcoustics>();

  /**
   * Move the listener head. The reference engine updates the Web Audio listener
   * from the camera at ~15 Hz; doing the same here means head turns actually
   * rotate the sound field instead of only redrawing the widget.
   */
  public setListenerPose(pose: { yawDeg: number; pitchDeg: number; x?: number; y?: number; z?: number }): void {
    if (!this.ctx) return;
    this.pendingListener = pose;
  }

  /** Apply the queued pose immediately (used by UI-driven head changes). */
  public refreshListener(force = true): void {
    if (force) this.lastListenerAt = 0;
    this.flushListener();
  }

  /** Applies a queued listener pose, throttled so ramps stay smooth. */
  private flushListener(): void {
    if (!this.ctx || !this.pendingListener) return;
    const now = this.ctx.currentTime;
    if (now - this.lastListenerAt < 0.065) return;
    this.lastListenerAt = now;
    const { yawDeg, pitchDeg, x = 0, y = LISTENER_HEIGHT, z = 0 } = this.pendingListener;
    this.pendingListener = null;
    const listener = this.ctx.listener;
    if (!listener.forwardX) return;
    const yaw = (yawDeg * Math.PI) / 180;
    const pitch = (pitchDeg * Math.PI) / 180;
    listener.positionX.setTargetAtTime(x, now, 0.04);
    listener.positionY.setTargetAtTime(y, now, 0.04);
    listener.positionZ.setTargetAtTime(z, now, 0.04);
    listener.forwardX.setTargetAtTime(Math.sin(yaw) * Math.cos(pitch), now, 0.04);
    listener.forwardY.setTargetAtTime(-Math.sin(pitch), now, 0.04);
    listener.forwardZ.setTargetAtTime(Math.cos(yaw) * Math.cos(pitch), now, 0.04);
    listener.upX.setTargetAtTime(0, now, 0.04);
    listener.upY.setTargetAtTime(1, now, 0.04);
    listener.upZ.setTargetAtTime(0, now, 0.04);
  }

  /** Master output node, so a recorder can capture the same audio you hear. */
  public getMasterDestination(): AudioNode | null {
    return this.masterGain;
  }

  /**
   * A MediaStream carrying the master mix, created in the engine's own
   * AudioContext. Audio nodes cannot be connected across contexts, so the
   * destination has to live here rather than in a separate recorder context.
   */
  public createRecordingStream(): MediaStream | null {
    if (!this.ctx || !this.masterGain) return null;
    try {
      const destination = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(destination);
      return destination.stream;
    } catch {
      return null;
    }
  }

  /**
   * Read-only view of the decoded buffers, so the offline renderer can reuse the
   * exact audio that is playing live instead of re-decoding files.
   */
  public getDecodedBuffers(): Map<string, AudioBuffer> {
    return new Map(this.customBuffers);
  }

  /**
   * Turn on the measured KU100 binaural renderer for live playback. Voices are
   * rebuilt because the spatializer changes shape, not just its parameters.
   */
  public async setKu100(enabled: boolean): Promise<boolean> {
    this.ku100Wanted = enabled;
    if (!enabled) {
      this.ku100Data = null;
      this.teardownVoices();
      return false;
    }
    try {
      this.ku100Data = await loadKu100();
    } catch {
      this.ku100Data = null;
      this.ku100Wanted = false;
      return false;
    }
    this.teardownVoices();
    return true;
  }

  public get ku100Active(): boolean {
    return this.ku100Wanted && this.ku100Data !== null;
  }

  /** Feed fresh acoustic results; the next sync applies them to the voices. */
  public setAcoustics(results: Record<string, SourceAcoustics> | null): void {
    if (!results) {
      this.acoustics.clear();
      return;
    }
    for (const [id, value] of Object.entries(results)) this.acoustics.set(id, value);
  }

  private ensureContext(acoustics?: RoomAcoustics): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.pinkNoiseBuffer = this.buildPinkNoiseBuffer(this.ctx, 4.0);
      this.setupMasterBus(
        acoustics ?? {
          doppler: 0.3,
          roomSize: 0.71,
          reverbTime: 0.58,
          width: 0.66,
          elevScatter: 0.38,
          lfeSend: 0.44,
          hrtfModel: 'SOFA / KU100',
          absorption: 'Rigid',
          headYawDeg: 0,
          headPitchDeg: 0,
          reverbSize: 58,
          airAbsorption: 28,
          dopplerAmount: 30,
          masterGainDb: -1.5,
        },
      );
    }
    return this.ctx;
  }

  public async registerAudioFile(file: File): Promise<{ key: string; durationSec: number }> {
    const ctx = this.ensureContext();
    const arr = await file.arrayBuffer();
    // Decoding can stall on a suspended context in some browsers. Decode in an
    // OfflineAudioContext (which never needs a user gesture) and fall back to the
    // live context only if that is unavailable.
    let decoded: AudioBuffer;
    try {
      const offline = new OfflineAudioContext(2, 1, ctx.sampleRate || 48000);
      decoded = await offline.decodeAudioData(arr.slice(0));
    } catch (error) {
      console.info('[audio] offline decode failed, trying live context', error);
      decoded = await ctx.decodeAudioData(arr);
    }
    const key = `custom-${Date.now()}-${file.name}`;
    this.customBuffers.set(key, decoded);
    return { key, durationSec: decoded.duration };
  }

  public async start(
    emitters: SpatialEmitter[],
    acoustics: RoomAcoustics,
    bpm: number,
  ): Promise<void> {
    const ctx = this.ensureContext(acoustics);
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.isPlaying = true;
    this.syncEmitters(emitters, acoustics, 0);
    this.startPulseLoop(emitters, bpm);
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.stepTimer !== null) {
      window.clearInterval(this.stepTimer);
      this.stepTimer = null;
    }
    this.teardownVoices();
  }

  public dispose(): void {
    this.stop();
    this.customBuffers.clear();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  private buildPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    }
    return buf;
  }

  private setupMasterBus(acoustics: RoomAcoustics): void {
    if (!this.ctx) return;

    this.masterGain = this.ctx.createGain();
    // No extra headroom cut here: the previous 0.45 factor alone cost ~7 dB and
    // made the whole app quieter than the reference engine.
    // Reference default is 0.55 on a 0..100 slider; keep the same headroom so
    // both engines sit at the same loudness for the same scene.
    this.masterGain.gain.value = Math.max(0.05, Math.min(1.2, 0.55 * dbToLinear(acoustics.masterGainDb) / dbToLinear(-1.5)));

    // Limiter matches the reference engine (-6 dB, ratio 8) so peaks stay safe
    // without squashing the body of the mix.
    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -6;
    compressor.knee.value = 6;
    compressor.ratio.value = 8;

    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 128;

    this.reverbConvolver = this.ctx.createConvolver();
    this.reverbConvolver.buffer = this.buildImpulseResponse(this.ctx, 0.85, 3);

    this.reverbSend = this.ctx.createGain();
    // Reference: 0.025 dry-room, rising to ~0.14 inside an actual room. The
    // geometric solver drives the value, so this is only the floor.
    this.reverbSend.gain.value = 0.05;

    this.reverbSend.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.masterGain);

    // LFE send: a low-passed parallel path into the master, so the LFE-Send
    // knob has an audible effect instead of being a dead control.
    this.lfeFilter = this.ctx.createBiquadFilter();
    this.lfeFilter.type = 'lowpass';
    this.lfeFilter.frequency.value = 120;
    this.lfeFilter.Q.value = 0.7;
    this.lfeSend = this.ctx.createGain();
    this.lfeSend.gain.value = 0;
    this.lfeFilter.connect(this.lfeSend);
    this.lfeSend.connect(this.masterGain);

    this.masterGain.connect(compressor);
    compressor.connect(this.masterAnalyser);
    this.masterAnalyser.connect(this.ctx.destination);

    const listener = this.ctx.listener;
    if (listener.positionX) {
      listener.positionX.value = 0;
      listener.positionY.value = LISTENER_HEIGHT;
      listener.positionZ.value = 0;
      listener.forwardX.value = 0;
      listener.forwardY.value = 0;
      listener.forwardZ.value = -1;
      listener.upX.value = 0;
      listener.upY.value = 1;
      listener.upZ.value = 0;
    }
  }

  /**
   * Deterministic impulse response, matching the reference engine: an LCG seeded
   * at 1519 gives a reproducible noise tail, so the same scene always sounds the
   * same and two sessions can be compared.
   */
  private buildImpulseResponse(ctx: AudioContext, duration: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * duration);
    const impulse = ctx.createBuffer(2, length, rate);
    let seed = 1519;
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const noise = (seed / 4294967296) * 2 - 1;
        const env = Math.pow(1 - i / length, decay);
        data[i] = noise * env * 0.15;
      }
    }
    return impulse;
  }

  private createVoice(emitter: SpatialEmitter): VoiceNodes | null {
    if (!this.ctx || !this.masterGain || !this.reverbSend) return null;

    const filter = this.ctx.createBiquadFilter();
    filter.type =
      emitter.timbre === 'water' || emitter.timbre === 'wind' || emitter.timbre === 'birds'
        ? 'bandpass'
        : emitter.timbre === 'rain' || emitter.timbre === 'fire'
          ? 'highpass'
          : 'lowpass';

    filter.frequency.value =
      emitter.timbre === 'sub' || emitter.timbre === 'thunder'
        ? 190
        : emitter.timbre === 'water'
          ? emitter.baseFreq || 520
          : emitter.timbre === 'wind'
            ? emitter.baseFreq || 410
            : emitter.timbre === 'rain'
              ? 1600
              : emitter.timbre === 'fire'
                ? 850
                : emitter.timbre === 'birds'
                  ? emitter.baseFreq || 2100
                  : 3200;
    filter.Q.value =
      emitter.timbre === 'wind'
        ? 3.8
        : emitter.timbre === 'water'
          ? 2.2
          : emitter.timbre === 'arp'
            ? 3.4
            : 1.1;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.0001;

    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 128;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.6;
    panner.maxDistance = 10000;
    panner.rolloffFactor = 1.05;

    const oscillators: OscillatorNode[] = [];
    const noiseSources: AudioBufferSourceNode[] = [];
    const now = this.ctx.currentTime;

    let primarySource: AudioBufferSourceNode | undefined;
    const customBuf = emitter.customAudioKey ? this.customBuffers.get(emitter.customAudioKey) : undefined;
    if (customBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = customBuf;
      // Loop only when the object asks for it; otherwise the clip plays once and
      // stops at its natural end.
      src.loop = emitter.loop !== false;
      src.connect(filter);
      // Trim start/end of the clip. Offsets are clamped so a bad value cannot
      // silence a source entirely.
      const trimIn = Math.max(0, Math.min(customBuf.duration * 0.95, emitter.trimInSec ?? 0));
      const trimOut = Math.max(0, Math.min(customBuf.duration - trimIn - 0.05, emitter.trimOutSec ?? 0));
      const playable = Math.max(0.05, customBuf.duration - trimIn - trimOut);
      src.start(now, trimIn);
      if (!src.loop) src.stop(now + playable);
      if (trimOut > 0 || trimIn > 0) {
        // Loop only the trimmed region: restarting from the trim point is handled
        // by the browser because loopStart/loopEnd are honoured on buffer sources.
        src.loopStart = trimIn;
        src.loopEnd = trimIn + playable;
      }
      noiseSources.push(src);
      primarySource = src;
      // Generated short clips are much quieter than the synth voices through the
      // same chain, so give them their own makeup gain to stay audible.
      filter.Q.value = 0.7;
      filter.frequency.value = 18000;
    } else {
      const addOsc = (type: OscillatorType, freq: number, detune = 0, gainMul = 1.0) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        og.gain.value = gainMul;
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime(detune, now);
        osc.connect(og);
        og.connect(filter);
        osc.start(now);
        oscillators.push(osc);
      };

      const addNoise = (gainVal = 1.0, rate = 1.0) => {
        if (!this.ctx || !this.pinkNoiseBuffer) return;
        const src = this.ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuffer;
        src.loop = true;
        src.playbackRate.value = rate;
        const ng = this.ctx.createGain();
        ng.gain.value = gainVal;
        src.connect(ng);
        ng.connect(filter);
        src.start(now, Math.random() * 2.5);
        noiseSources.push(src);
      };

      if (emitter.timbre === 'water') {
        addNoise(1.4, 1.0);
        addNoise(0.85, 1.38);
        addOsc('sine', Math.max(420, emitter.baseFreq * 1.4), 0, 0.14);
      } else if (emitter.timbre === 'rain') {
        addNoise(1.5, 1.25);
        addNoise(0.95, 0.85);
      } else if (emitter.timbre === 'wind') {
        addNoise(1.6, 0.72);
      } else if (emitter.timbre === 'fire') {
        addNoise(1.3, 1.45);
        addOsc('triangle', 85, 0, 0.25);
      } else if (emitter.timbre === 'thunder') {
        addNoise(1.3, 0.35);
        addOsc('sine', Math.max(38, emitter.baseFreq), 0, 0.65);
        addOsc('triangle', Math.max(52, emitter.baseFreq * 1.4), 8, 0.35);
      } else if (emitter.timbre === 'birds') {
        addOsc('sine', Math.max(1100, emitter.baseFreq), 0, 0.36);
        addOsc('triangle', Math.max(1650, emitter.baseFreq * 1.24), 12, 0.16);
      } else if (emitter.timbre === 'sub') {
        addOsc('sine', emitter.baseFreq);
        addOsc('triangle', emitter.baseFreq * 2, 4, 0.5);
      } else if (emitter.timbre === 'pad') {
        addOsc('triangle', emitter.baseFreq, -8, 0.5);
        addOsc('sine', emitter.baseFreq * 1.5, 6, 0.45);
        addOsc('sawtooth', emitter.baseFreq * 2, 11, 0.22);
      } else if (emitter.timbre === 'arp') {
        addOsc('sawtooth', emitter.baseFreq, -4, 0.45);
        addOsc('triangle', emitter.baseFreq * 1.005, 5, 0.45);
      } else if (emitter.timbre === 'choir') {
        addOsc('sine', emitter.baseFreq, -9, 0.55);
        addOsc('triangle', emitter.baseFreq * 1.25, 7, 0.38);
        addOsc('sine', emitter.baseFreq * 1.5, -3, 0.36);
      } else {
        addNoise(0.55, 0.9);
        addOsc('triangle', emitter.baseFreq, -12, 0.45);
        addOsc('sine', emitter.baseFreq * 2.01, 14, 0.35);
      }
    }

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value =
      emitter.timbre === 'wind'
        ? 0.22
        : emitter.timbre === 'water'
          ? 1.4
          : emitter.timbre === 'birds'
            ? 8.5
            : 0.32;
    lfoGain.gain.value =
      emitter.timbre === 'wind'
        ? 260
        : emitter.timbre === 'water'
          ? 240
          : emitter.timbre === 'birds'
            ? 420
            : 340;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(now);

    // Early reflections: a small pool of delay lines fed from the filtered
    // signal, each with its own gain and stereo position. The count is fixed so
    // voices never rebuild nodes on every sync; unused slots stay silent.
    const taps: Array<{ delay: DelayNode; gain: GainNode; pan: StereoPannerNode }> = [];
    for (let i = 0; i < 6; i += 1) {
      const delay = this.ctx.createDelay(0.7);
      delay.delayTime.value = 0.01 + i * 0.02;
      const tapGain = this.ctx.createGain();
      tapGain.gain.value = 0;
      const tapPan = this.ctx.createStereoPanner();
      tapPan.pan.value = 0;
      filter.connect(delay);
      delay.connect(tapGain);
      tapGain.connect(tapPan);
      tapPan.connect(this.masterGain);
      taps.push({ delay, gain: tapGain, pan: tapPan });
    }

    // Diffraction branch: a delayed, filtered copy arrives from the edge, which
    // makes a blocked source audible "around the corner" instead of vanishing.
    const diffDelay = this.ctx.createDelay(0.4);
    diffDelay.delayTime.value = 0.02;
    const diffFilter = this.ctx.createBiquadFilter();
    diffFilter.type = 'lowpass';
    diffFilter.frequency.value = 4000;
    const diffGain = this.ctx.createGain();
    diffGain.gain.value = 0;
    filter.connect(diffDelay);
    diffDelay.connect(diffFilter);
    diffFilter.connect(diffGain);
    diffGain.connect(analyser);

    const radiationFilter = this.ctx.createBiquadFilter();
    radiationFilter.type = 'lowpass';
    radiationFilter.frequency.value = 18000;
    const radiationGain = this.ctx.createGain();
    radiationGain.gain.value = 1;
    filter.connect(radiationFilter);
    radiationFilter.connect(radiationGain);

    // FX chain: material colouring (HP+LP), an ear-cup duck stage and a
    // per-source wet send. All neutral by default, so a source without fx
    // behaves exactly as before.
    const fxHp = this.ctx.createBiquadFilter();
    fxHp.type = 'highpass';
    fxHp.frequency.value = 20;
    const fxLp = this.ctx.createBiquadFilter();
    fxLp.type = 'lowpass';
    fxLp.frequency.value = 20000;
    const fxDuck = this.ctx.createGain();
    fxDuck.gain.value = 1;
    const fxWet = this.ctx.createGain();
    fxWet.gain.value = 0;
    filter.connect(fxHp);
    fxHp.connect(fxLp);
    fxLp.connect(fxDuck);
    fxDuck.connect(fxWet);
    if (this.reverbSend) fxWet.connect(this.reverbSend);

    const airGain = this.ctx.createGain();
    airGain.gain.value = 1;
    fxDuck.connect(airGain);
    airGain.connect(gain);
    gain.connect(analyser);
    const reverbGain = this.ctx.createGain();
    reverbGain.gain.value = 0.25;
    let binaural: VoiceNodes['binaural'];
    if (this.ku100Data) {
      // Measured HRIR convolution: two convolvers with their own impulse
      // responses, merged to stereo. Distance attenuation is applied with a gain
      // because a convolver has no distance model.
      const directionIndex = nearestDirection(this.ku100Data, emitter.azimuth, emitter.elevation);
      const left = this.ctx.createConvolver();
      const right = this.ctx.createConvolver();
      left.normalize = false;
      right.normalize = false;
      left.buffer = buildIrrBuffer(this.ctx, this.ku100Data, directionIndex, 0);
      right.buffer = buildIrrBuffer(this.ctx, this.ku100Data, directionIndex, 1);
      const merger = this.ctx.createChannelMerger(2);
      const distance = this.ctx.createGain();
      analyser.connect(left);
      analyser.connect(right);
      left.connect(merger, 0, 0);
      right.connect(merger, 0, 1);
      merger.connect(distance);
      distance.connect(this.masterGain);
      distance.connect(reverbGain);
      reverbGain.connect(this.reverbSend);
      binaural = { left, right, merger, distance, directionIndex, lastSwapAt: 0 };
    } else {
      analyser.connect(panner);
      panner.connect(this.masterGain);
      panner.connect(reverbGain);
      reverbGain.connect(this.reverbSend);
    }

    return {
      gain,
      panner,
      binaural,
      filter,
      analyser,
      reverbGain,
      airGain,
      sourceNode: primarySource,
      radiationGain,
      radiationFilter,
      fx: { hp: fxHp, lp: fxLp, wet: fxWet, duck: fxDuck },
      diffraction: { delay: diffDelay, filter: diffFilter, gain: diffGain },
      taps,
      oscillators,
      noiseSources,
      lfo,
      timbre: emitter.timbre,
      baseFreq: emitter.baseFreq,
      customKey: emitter.customAudioKey,
    };
  }

  private teardownVoices(): void {
    this.voices.forEach((voice) => {
      try {
        voice.oscillators.forEach((osc) => osc.stop());
        voice.noiseSources.forEach((ns) => ns.stop());
        voice.lfo?.stop();
        voice.gain.disconnect();
        voice.panner.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
    });
    this.voices.clear();
  }

  private startPulseLoop(emitters: SpatialEmitter[], bpm: number): void {
    if (this.stepTimer !== null) {
      window.clearInterval(this.stepTimer);
    }
    const intervalMs = Math.max(130, Math.round((60 / bpm / 2) * 1000));
    const arpScale = [1, 1.25, 1.5, 1.875, 1.5, 1.25, 1.125, 1.5];

    this.stepTimer = window.setInterval(() => {
      if (!this.ctx || !this.isPlaying) return;
      const now = this.ctx.currentTime;
      const ratio = arpScale[this.stepIndex % arpScale.length];
      this.stepIndex += 1;

      emitters.forEach((em) => {
        const voice = this.voices.get(em.id);
        if (!voice) return;
        if (voice.timbre === 'birds' && voice.oscillators[0]) {
          // Organic rhythmic bird chirp phrases
          if (Math.random() < 0.58) {
            const base = Math.max(1200, voice.baseFreq) * (0.88 + Math.random() * 0.34);
            voice.oscillators[0].frequency.setValueAtTime(base, now);
            voice.oscillators[0].frequency.exponentialRampToValueAtTime(base * 1.48, now + 0.065);
            voice.oscillators[0].frequency.exponentialRampToValueAtTime(base * 0.92, now + 0.14);
            if (voice.oscillators[1]) {
              voice.oscillators[1].frequency.setValueAtTime(base * 1.25, now);
              voice.oscillators[1].frequency.exponentialRampToValueAtTime(base * 1.62, now + 0.09);
            }
            voice.filter.frequency.setValueAtTime(base * 1.1, now);
          }
        } else if (voice.timbre === 'water' && voice.oscillators[0]) {
          const drop = 520 + Math.random() * 980;
          voice.oscillators[0].frequency.setTargetAtTime(drop, now, 0.05);
        } else if (voice.timbre === 'arp' && voice.oscillators[0]) {
          voice.oscillators[0].frequency.setTargetAtTime(voice.baseFreq * ratio, now, 0.03);
          if (voice.oscillators[1]) {
            voice.oscillators[1].frequency.setTargetAtTime(voice.baseFreq * ratio * 1.004, now, 0.03);
          }
          voice.filter.frequency.setValueAtTime(2800, now);
          voice.filter.frequency.exponentialRampToValueAtTime(750, now + 0.2);
        } else if ((voice.timbre === 'sub' || voice.timbre === 'thunder') && this.stepIndex % 2 === 0) {
          voice.filter.frequency.setValueAtTime(260, now);
          voice.filter.frequency.exponentialRampToValueAtTime(85, now + 0.35);
        }
      });
    }, intervalMs);
  }

  public updateBpm(emitters: SpatialEmitter[], bpm: number): void {
    if (this.isPlaying) {
      this.startPulseLoop(emitters, bpm);
    }
  }

  /**
   * Position of an emitter at a timeline second, taken from its keyframed
   * spatial path when present. Uses the reference smoothstep interpolation so a
   * source can travel across the timeline without abrupt direction changes.
   */
  private poseAt(emitter: SpatialEmitter, elapsedSeconds: number): {
    azimuth: number;
    elevation: number;
    distance: number;
  } {
    // One shared interpolation (smoothstep, like the reference) so the orb on
    // screen and the sound in the ears always agree.
    return pathPoseAt(emitter.spatialPath, elapsedSeconds, {
      azimuth: emitter.azimuth,
      elevation: emitter.elevation,
      distance: emitter.distance,
    });
  }

  public syncEmitters(
    emitters: SpatialEmitter[],
    acoustics: RoomAcoustics,
    elapsedSeconds: number,
    trackModifiers?: Record<string, TrackAudioModifier>,
  ): void {
    if (!this.ctx || !this.isPlaying) return;

    const now = this.ctx.currentTime;
    const anyEmitterSolo = emitters.some((e) => e.solo);
    const anyTrackSolo = trackModifiers ? Object.values(trackModifiers).some((m) => m.solo) : false;

    this.flushListener();
    const listener = this.ctx.listener;
    if (listener.forwardX) {
      const yaw = (acoustics.headYawDeg * Math.PI) / 180;
      const pitch = (acoustics.headPitchDeg * Math.PI) / 180;
      const fx = Math.sin(yaw) * Math.cos(pitch);
      const fy = -Math.sin(pitch);
      const fz = Math.cos(yaw) * Math.cos(pitch);
      listener.forwardX.setTargetAtTime(fx, now, 0.04);
      listener.forwardY.setTargetAtTime(fy, now, 0.04);
      listener.forwardZ.setTargetAtTime(fz, now, 0.04);
    }

    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        Math.max(0.05, Math.min(1.2, 0.55 * dbToLinear(acoustics.masterGainDb) / dbToLinear(-1.5))),
        now,
        0.05,
      );
    }
    if (this.lfeSend) {
      this.lfeSend.gain.setTargetAtTime(
        Math.max(0, Math.min(1, acoustics.lfeSend)) * 0.45,
        now,
        0.1,
      );
    }
    if (this.reverbSend) {
      const revAmount = Math.min(1, acoustics.roomSize * 0.55 + acoustics.reverbTime * 0.45);
      this.reverbSend.gain.setTargetAtTime(revAmount * 0.58, now, 0.08);
    }

    const activeIds = new Set(emitters.map((e) => e.id));
    for (const [id, voice] of this.voices.entries()) {
      if (!activeIds.has(id)) {
        try {
          voice.oscillators.forEach((o) => o.stop());
          voice.noiseSources.forEach((ns) => ns.stop());
          voice.lfo?.stop();
          voice.gain.disconnect();
        } catch {
          // ignore
        }
        this.voices.delete(id);
      }
    }

    const targetPanning: PanningModelType =
      acoustics.hrtfModel === 'Objekt' ? 'equalpower' : 'HRTF';

    for (const emitter of emitters) {
      let voice = this.voices.get(emitter.id);
      if (!voice || voice.timbre !== emitter.timbre || voice.customKey !== emitter.customAudioKey) {
        if (voice) {
          try {
            voice.oscillators.forEach((o) => o.stop());
            voice.noiseSources.forEach((ns) => ns.stop());
            voice.lfo?.stop();
            voice.gain.disconnect();
          } catch {
            // ignore
          }
          this.voices.delete(emitter.id);
        }
        const created = this.createVoice(emitter);
        if (!created) continue;
        voice = created;
        this.voices.set(emitter.id, voice);
      }

      if (!voice.binaural && voice.panner.panningModel !== targetPanning) {
        voice.panner.panningModel = targetPanning;
      }

      // Clip gating is per emitter. Keying it by group meant one lane's silence
      // muted every unrelated object that happened to share that group.
      const byEmitter = trackModifiers?.[`emitter:${emitter.id}`] ?? trackModifiers?.[emitter.groupId];
      const trMod = byEmitter;
      const trackAudible = trMod ? !trMod.muted && (!anyTrackSolo || trMod.solo) : true;
      const emitterAudible = !emitter.muted && (!anyEmitterSolo || emitter.solo);
      const audible = trackAudible && emitterAudible;
      const trGain = trMod ? trMod.gain : 1.0;

      // Real decoded clips sit lower in level than the synth voices, so they get
      // extra makeup gain; otherwise a freshly added sample is inaudible.
      const sampleBoost = voice.customKey ? 1.6 : 1.0;
      // Geometric acoustics from the ported 3D Sound Studio chain. Missing entries stay
      // fully open so a fresh session sounds identical to before.
      const geo = this.acoustics.get(emitter.id);
      const occlusionGain = geo ? Math.max(0, Math.min(1, geo.directGain)) : 1;
      // Timeline window: a source outside [startOffset, endSec] is silent, and a
      // fade-out tail ramps it down instead of cutting it hard.
      const startAt = emitter.startOffsetSec ?? 0;
      const endAt = emitter.endSec;
      const beforeStart = elapsedSeconds < startAt;
      const afterEnd = endAt !== undefined && elapsedSeconds >= endAt;
      let fadeFactor = 1;
      if (endAt !== undefined) {
        const fade = Math.max(0, emitter.fadeOutSec ?? 0.03);
        const remaining = endAt - elapsedSeconds;
        if (remaining <= fade && remaining > 0) {
          fadeFactor = Math.max(0, remaining / Math.max(0.001, fade));
        }
      }
      // Motion gate: hold the audio while the object stands still. A moving
      // object has a path; a static one is silent unless it follows a parent.
      const hasMovement =
        Boolean(emitter.spatialPath?.length) ||
        (emitter.motion !== 'static' && emitter.motionSpeed > 0) ||
        Boolean(emitter.follow?.parentId);
      const motionGate = emitter.motionOnly && !hasMovement ? 0 : 1;
      const windowGain = beforeStart || afterEnd ? 0 : fadeFactor * motionGate;

      const targetGain =
        audible
          ? dbToLinear(emitter.gainDb) * 0.9 * trGain * sampleBoost * occlusionGain * windowGain
          : 0.0001;
      voice.gain.gain.setTargetAtTime(targetGain, now, 0.04);

      // Occluded paths get a physical low-pass, which is what makes "behind a
      // wall" audible rather than merely quieter.
      // Diffracted arrival around the edge. Only active when the solver found a
      // path, so open space stays unaffected.
      if (voice.diffraction) {
        const diff = geo?.diffraction ?? null;
        const level = diff && audible ? Math.min(0.8, diff.gain) : 0;
        voice.diffraction.gain.gain.setTargetAtTime(level, now, 0.08);
        if (diff) {
          voice.diffraction.delay.delayTime.setTargetAtTime(
            Math.max(0.002, Math.min(0.35, diff.delaySeconds)),
            now,
            0.08,
          );
          voice.diffraction.filter.frequency.setTargetAtTime(
            Math.max(400, Math.min(18000, diff.cutoffHz)),
            now,
            0.08,
          );
        }
      }

      // Source directivity: a talking head radiates forward, so turning the
      // speaker away must dull and lower its voice.
      if (geo?.radiation && voice.radiationGain && voice.radiationFilter) {
        // Keep the radiation gain on its own stage so it cannot overwrite the
        // occlusion filter that was just set above.
        voice.radiationGain.gain.setTargetAtTime(
          Math.max(0.05, Math.min(1, geo.radiation.gain)),
          now,
          0.08,
        );
        voice.radiationFilter.frequency.setTargetAtTime(
          Math.max(600, Math.min(20000, geo.radiation.cutoffHz)),
          now,
          0.08,
        );
      }

      // Air absorption: high frequencies decay with distance. Reference law is
      // exp(-max(0,d-2)/55), applied as a separate gain stage.
      if (voice.airGain) {
        const distance = Math.max(0, geo ? Math.hypot(
          emitter.distance * Math.cos((emitter.elevation * Math.PI) / 180),
          emitter.distance * Math.sin((emitter.elevation * Math.PI) / 180),
        ) : emitter.distance);
        const air = Math.exp(-Math.max(0, distance - 2) / 55);
        voice.airGain.gain.setTargetAtTime(Math.max(0.05, Math.min(1, air)), now, 0.08);
      }

      if (geo) {
        const cutoff = Math.max(220, Math.min(20000, geo.cutoffHz));
        voice.filter.frequency.setTargetAtTime(cutoff, now, 0.08);
        voice.filter.Q.setTargetAtTime(0.7, now, 0.08);
      }
      // Early reflections become audible echoes: each tap gets its own delay,
      // gain and stereo position taken from the geometric solver.
      if (geo) {
        const tapList = geo.taps ?? [];
        for (let i = 0; i < voice.taps.length; i += 1) {
          const slot = voice.taps[i];
          const tap = tapList[i];
          if (!tap || !audible) {
            slot.gain.gain.setTargetAtTime(0, now, 0.05);
            continue;
          }
          slot.delay.delayTime.setTargetAtTime(
            Math.max(0.003, Math.min(0.65, tap.delaySeconds)),
            now,
            0.05,
          );
          slot.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, tap.pan)), now, 0.05);
          slot.gain.gain.setTargetAtTime(
            Math.max(0, Math.min(0.6, tap.gain * 0.55)) * occlusionGain,
            now,
            0.06,
          );
        }
      }

      // Each voice needs its own send: writing the shared node inside this loop
      // meant the last emitter won and every other source got its reverb level.
      if (geo && voice.reverbGain) {
        const send = Math.max(0, Math.min(1, geo.reverbSend));
        voice.reverbGain.gain.setTargetAtTime(send * 0.6, now, 0.12);
      }

      // ---- FX chain application (3D Sound Studio orb.fx catalogue) ----
      if (voice.fx) {
        const fx: OrbFx = emitter.fx ?? {};
        const { hp, lp, wet, duck } = voice.fx;

        // Material colouring.
        const mat = fx.material ? MATERIALS[fx.material.mode] : null;
        hp.frequency.setTargetAtTime(mat ? Math.max(20, mat.hp) : 20, now, 0.08);
        lp.frequency.setTargetAtTime(mat ? Math.min(20000, mat.lp) : 20000, now, 0.08);
        const matGain = mat ? mat.gain : 1;

        // Thought ("innere Stimme"): HP 180 / LP 5400 with a wet echo feel.
        const thought = fx.thought ? Math.max(0, Math.min(1, fx.thought.amount)) : 0;
        if (thought > 0) {
          hp.frequency.setTargetAtTime(180, now, 0.08);
          lp.frequency.setTargetAtTime(5400, now, 0.08);
        }

        // Ear cup: low-pass at hz with a sin() envelope across [t0,t1].
        let cupGain = 1;
        if (fx.earCup) {
          const { t0, t1, duck: duckAmount, hz } = fx.earCup;
          const span = Math.max(0.15, t1 - t0);
          const local = elapsedSeconds - t0;
          if (local >= 0 && local <= span) {
            const env = Math.sin((local / span) * Math.PI);
            lp.frequency.setTargetAtTime(
              Math.max(200, Math.min(16000, hz)),
              now,
              0.08,
            );
            cupGain = 1 - Math.max(0, Math.min(0.95, duckAmount)) * env;
          }
        }

        // Stereo bias / side duck: attenuate the opposite channel over time.
        let sideDuck = 1;
        if (fx.stereoBias) {
          const { t0, t1, depth } = fx.stereoBias;
          if (elapsedSeconds >= t0 && elapsedSeconds <= t1) {
            const span = Math.max(0.2, t1 - t0);
            const u = Math.max(0, Math.min(1, (elapsedSeconds - t0) / span));
            const env = u * u * (3 - 2 * u);
            sideDuck = 1 - Math.max(0, Math.min(1, depth)) * env;
          }
        }

        duck.gain.setTargetAtTime(matGain * cupGain * (0.35 + 0.65 * sideDuck), now, 0.08);

        // Per-source reverb: room preset sets RT60 character and wet level.
        const room = fx.reverb ? ROOM_PRESETS[fx.reverb.room] : null;
        const baseWet = geo ? Math.max(0, Math.min(1, geo.reverbSend)) * 0.4 : 0;
        const wetLevel = room
          ? Math.max(baseWet, Math.max(0, Math.min(0.85, fx.reverb!.wet)))
          : baseWet + thought * 0.3;
        wet.gain.setTargetAtTime(wetLevel, now, 0.12);
      }

      // Doppler: a rising/falling playback rate proportional to the radial
      // velocity. The knob scales it, so 0% is pitch-stable.
      if (voice.sourceNode && this.ctx) {
        const previous = this.lastDistance.get(emitter.id);
        const currentDistance = Math.max(0.01, emitter.distance);
        if (previous) {
          const dt = Math.max(1e-3, now - previous.at);
          const radialSpeed = (currentDistance - previous.distance) / dt; // m/s
          const factor =
            1 - (radialSpeed / 343) * Math.max(0, Math.min(1, acoustics.doppler));
          const clamped = Math.max(0.85, Math.min(1.18, factor));
          voice.sourceNode.playbackRate.setTargetAtTime(clamped, now, 0.05);
        }
        this.lastDistance.set(emitter.id, { distance: currentDistance, at: now });
      }

      // Follow: a coupled object inherits its parent's pose, so moving one
      // object carries the attached sound along instead of leaving it behind.
      const parent = emitter.follow?.parentId
        ? emitters.find((item) => item.id === emitter.follow?.parentId)
        : undefined;

      // Keyframed path wins over the generic motion pattern.
      const keyed = parent
        ? (() => {
            const parentPose = this.poseAt(parent, elapsedSeconds);
            const offset = emitter.follow?.offset;
            // Offsets are small nudges in degrees/metres, not a second path.
            return {
              azimuth: parentPose.azimuth + (offset?.x ?? 0),
              elevation: parentPose.elevation + (offset?.y ?? 0),
              distance: Math.max(0.3, parentPose.distance + (offset?.z ?? 0)),
            };
          })()
        : this.poseAt(emitter, elapsedSeconds);
      const animated =
        emitter.spatialPath && emitter.spatialPath.length > 0
          ? keyed
          : getAnimatedSpherical(
              emitter.azimuth,
              emitter.elevation,
              emitter.distance,
              emitter.motion,
              emitter.motionSpeed,
              elapsedSeconds,
            );
      // Elevation scatter: a small deterministic offset so sources do not all sit
      // on the exact same plane. Deterministic per id, never per frame.
      let scatter = this.elevationJitter.get(emitter.id);
      if (scatter === undefined) {
        let hash = 0;
        for (const ch of emitter.id) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
        scatter = (hash / 997) * 2 - 1;
        this.elevationJitter.set(emitter.id, scatter);
      }
      const scatteredElevation =
        animated.elevation + scatter * Math.max(0, Math.min(1, acoustics.elevScatter)) * 12;
      const pos = sphericalToWorld(
        animated.azimuth,
        Math.max(-85, Math.min(85, scatteredElevation)),
        animated.distance,
      );

      if (voice.binaural && this.ku100Data) {
        // Swap the HRIR pair when the source crosses into a different measured
        // direction. Throttled so a fast orbit does not rebuild buffers at frame
        // rate; the 40 ms window matches the reference renderer's chunk size.
        const direction = nearestDirection(this.ku100Data, animated.azimuth, animated.elevation);
        if (direction !== voice.binaural.directionIndex && now - voice.binaural.lastSwapAt > 0.04) {
          voice.binaural.left.buffer = buildIrrBuffer(this.ctx!, this.ku100Data, direction, 0);
          voice.binaural.right.buffer = buildIrrBuffer(this.ctx!, this.ku100Data, direction, 1);
          voice.binaural.directionIndex = direction;
          voice.binaural.lastSwapAt = now;
        }
        // Distance attenuation the convolver cannot provide.
        const distanceGain = Math.min(1, 1.6 / (1.6 + 1.05 * Math.max(0, animated.distance - 1.6)));
        voice.binaural.distance.gain.setTargetAtTime(distanceGain, now, 0.04);
      } else if (voice.panner.positionX) {
        voice.panner.positionX.setTargetAtTime(pos.x, now, 0.04);
        voice.panner.positionY.setTargetAtTime(pos.y, now, 0.04);
        voice.panner.positionZ.setTargetAtTime(pos.z, now, 0.04);
      }

      const airCutoff = Math.max(
        420,
        5600 - (acoustics.airAbsorption / 100) * animated.distance * 430,
      );
      if (
        emitter.timbre !== 'sub' &&
        emitter.timbre !== 'arp' &&
        emitter.timbre !== 'birds' &&
        emitter.timbre !== 'wind' &&
        emitter.timbre !== 'water'
      ) {
        voice.filter.frequency.setTargetAtTime(airCutoff, now, 0.08);
      }
    }
  }

  public async auditionVariant(variant: Pick<PromptVariant, 'seed' | 'timbre' | 'baseFreq'> | number, durationSec = 2.6): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (!this.masterGain) return;

    const timbre: SynthTimbre = typeof variant === 'number' ? 'pad' : variant.timbre;
    const baseFreq = typeof variant === 'number' ? 180 + variant * 65 : variant.baseFreq;
    const now = ctx.currentTime;

    const filt = ctx.createBiquadFilter();
    const env = ctx.createGain();
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(-0.45, now);
    pan.pan.linearRampToValueAtTime(0.45, now + durationSec);

    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.28, now + 0.14);
    env.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    filt.connect(env);
    env.connect(pan);
    pan.connect(this.masterGain);

    if (timbre === 'birds') {
      filt.type = 'bandpass';
      filt.frequency.value = baseFreq;
      filt.Q.value = 1.8;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      for (let k = 0; k < 5; k++) {
        const t0 = now + k * 0.45;
        const f = baseFreq * (0.9 + ((k * 37) % 10) * 0.035);
        osc.frequency.setValueAtTime(f, t0);
        osc.frequency.exponentialRampToValueAtTime(f * 1.46, t0 + 0.09);
        osc.frequency.exponentialRampToValueAtTime(f * 0.94, t0 + 0.22);
      }
      osc.connect(filt);
      osc.start(now);
      osc.stop(now + durationSec + 0.05);
      return;
    }

    if (timbre === 'water' || timbre === 'rain' || timbre === 'wind' || timbre === 'fire') {
      if (!this.pinkNoiseBuffer) return;
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      src.loop = true;
      src.playbackRate.value = timbre === 'rain' ? 1.25 : timbre === 'wind' ? 0.75 : 1.0;
      filt.type = timbre === 'rain' ? 'highpass' : 'bandpass';
      filt.frequency.setValueAtTime(baseFreq, now);
      filt.frequency.linearRampToValueAtTime(baseFreq * (timbre === 'wind' ? 1.6 : 1.15), now + durationSec * 0.6);
      filt.Q.value = timbre === 'wind' ? 3.5 : 1.6;
      src.connect(filt);
      src.start(now);
      src.stop(now + durationSec + 0.05);
      return;
    }

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = timbre === 'sub' || timbre === 'thunder' ? 'sine' : 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc1.frequency.exponentialRampToValueAtTime(baseFreq * (timbre === 'thunder' ? 0.75 : 1.25), now + durationSec * 0.6);
    osc2.frequency.setValueAtTime(baseFreq * 1.5, now);

    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(timbre === 'thunder' ? 280 : 1800, now);
    filt.Q.value = 1.8;

    osc1.connect(filt);
    osc2.connect(filt);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + durationSec + 0.05);
    osc2.stop(now + durationSec + 0.05);
  }

  public exportVariantWav(seedOrVariant: number | PromptVariant, title: string): void {
    const sampleRate = 44100;
    const duration = typeof seedOrVariant === 'number' ? 3.0 : Math.min(8, seedOrVariant.durationSec);
    const numSamples = Math.floor(sampleRate * duration);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    const seed = typeof seedOrVariant === 'number' ? seedOrVariant : seedOrVariant.seed;
    const baseFreq = typeof seedOrVariant === 'number' ? 180 + seed * 65 : seedOrVariant.baseFreq;
    const timbre = typeof seedOrVariant === 'number' ? 'pad' : seedOrVariant.timbre;

    let lp = 0;
    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      const env = Math.sin(Math.min(1, t / 0.15) * (Math.PI / 2)) * Math.exp(-t * 0.45);
      let sig = 0;
      if (timbre === 'birds') {
        const chirp = Math.sin(2 * Math.PI * (baseFreq + Math.sin(t * 16) * 320) * t);
        const burst = Math.max(0, Math.sin(t * 5.2));
        sig = chirp * burst * 0.65;
      } else if (timbre === 'water' || timbre === 'rain' || timbre === 'wind' || timbre === 'fire') {
        const white = Math.random() * 2 - 1;
        lp = lp * 0.86 + white * 0.14;
        sig = lp * 0.85 * (0.7 + 0.3 * Math.sin(t * 2.5));
      } else {
        sig =
          (Math.sin(2 * Math.PI * baseFreq * t) * 0.55 +
            Math.sin(2 * Math.PI * baseFreq * 1.5 * t) * 0.35) *
          env;
      }
      view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sig)) * 32767, true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'orbe-sound';
    a.download = `${slug}-v${seed}.wav`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  public sampleMeters(emitters: SpatialEmitter[], elapsedSeconds: number): {
    channels: Record<string, number>;
    master: number;
  } {
    const channels: Record<string, number> = {};
    const anySolo = emitters.some((e) => e.solo);

    if (!this.isPlaying || !this.ctx) {
      emitters.forEach((em) => {
        channels[em.id] = 0;
      });
      return { channels, master: 0 };
    }

    let masterSum = 0;
    let activeCount = 0;

    emitters.forEach((em, idx) => {
      const voice = this.voices.get(em.id);
      const audible = !em.muted && (!anySolo || em.solo);
      if (!audible) {
        channels[em.id] = 0;
        return;
      }

      let level = 0;
      if (voice) {
        voice.analyser.getByteTimeDomainData(this.meterBuffer);
        let sumSq = 0;
        for (let i = 0; i < this.meterBuffer.length; i++) {
          const norm = (this.meterBuffer[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / this.meterBuffer.length);
        level = Math.min(1, rms * 4.2 * Math.max(0.25, dbToLinear(em.gainDb)));
      }

      const wave = 0.08 * (0.5 + 0.5 * Math.sin(elapsedSeconds * (2.2 + idx * 0.45)));
      const combined = Math.min(1, Math.max(level, dbToLinear(em.gainDb) * (0.38 + wave)));
      channels[em.id] = combined;
      masterSum += combined;
      activeCount += 1;
    });

    const master = activeCount > 0 ? Math.min(1, (masterSum / activeCount) * 1.15) : 0;
    return { channels, master };
  }
}
