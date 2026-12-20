import type {
  AmbientBedType,
  SoundOrbConfig,
  SoundSynthesisType,
  WorldAcousticsConfig,
} from '../types/world';

interface OrbAudioNode {
  id: string;
  panner: PannerNode;
  gainNode: GainNode;
  filterNode: BiquadFilterNode;
  oscillators: OscillatorNode[];
  sources: AudioBufferSourceNode[];
  timers: number[];
  synthesisType: SoundSynthesisType;
  baseFreq: number;
}

function createNoiseBuffer(ctx: AudioContext, seconds = 4, pink = true): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0;

  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    if (!pink) {
      data[i] = white * 0.5;
    } else {
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
  }
  return buffer;
}

function createImpulseResponse(ctx: AudioContext, decaySeconds: number): AudioBuffer {
  const duration = Math.max(0.4, Math.min(6, decaySeconds));
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.4);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

export class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private analyser: AnalyserNode | null = null;
  private meterData: Uint8Array<ArrayBuffer> | null = null;

  private pinkNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;

  private orbNodes = new Map<string, OrbAudioNode>();
  private bedSources: AudioBufferSourceNode[] = [];
  private bedOscs: OscillatorNode[] = [];
  private bedGainNode: GainNode | null = null;
  private bedTimers: number[] = [];

  private isEnabled = false;
  private masterVolume = 0.78;
  private currentAcoustics: WorldAcousticsConfig = {
    reverbDecay: 2.2,
    reverbMix: 0.35,
    ambientBedType: 'desert_wind',
    ambientBedGain: 0.25,
  };

  public get active(): boolean {
    return this.isEnabled && this.ctx?.state === 'running';
  }

  public async enable(): Promise<boolean> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.meterData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.dryBus = this.ctx.createGain();
      this.wetBus = this.ctx.createGain();
      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = createImpulseResponse(this.ctx, this.currentAcoustics.reverbDecay);

      this.dryBus.connect(compressor);
      this.wetBus.connect(this.convolver);
      this.convolver.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.pinkNoiseBuffer = createNoiseBuffer(this.ctx, 4, true);
      this.whiteNoiseBuffer = createNoiseBuffer(this.ctx, 3, false);
    }

    if (this.ctx.state === 'suspended') {
      await Promise.race([
        this.ctx.resume().catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 350)),
      ]);
    }
    this.isEnabled = true;
    this.setMasterVolume(this.masterVolume);
    return true;
  }

  public async disable(): Promise<void> {
    this.isEnabled = false;
    if (this.ctx && this.ctx.state === 'running') {
      await this.ctx.suspend();
    }
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.isEnabled ? this.masterVolume : 0,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public updateAcoustics(acoustics: WorldAcousticsConfig): void {
    const prevDecay = this.currentAcoustics.reverbDecay;
    const prevBed = this.currentAcoustics.ambientBedType;
    this.currentAcoustics = { ...acoustics };

    if (!this.ctx || !this.dryBus || !this.wetBus || !this.convolver) return;

    const wet = Math.max(0, Math.min(0.85, acoustics.reverbMix));
    this.wetBus.gain.setTargetAtTime(wet, this.ctx.currentTime, 0.08);
    this.dryBus.gain.setTargetAtTime(1 - wet * 0.4, this.ctx.currentTime, 0.08);

    if (Math.abs(prevDecay - acoustics.reverbDecay) > 0.25) {
      this.convolver.buffer = createImpulseResponse(this.ctx, acoustics.reverbDecay);
    }

    if (this.bedGainNode) {
      this.bedGainNode.gain.setTargetAtTime(acoustics.ambientBedGain, this.ctx.currentTime, 0.1);
    }
    if (prevBed !== acoustics.ambientBedType) {
      this.rebuildAmbientBed(acoustics.ambientBedType, acoustics.ambientBedGain);
    }
  }

  private clearAmbientBed(): void {
    for (const s of this.bedSources) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    for (const o of this.bedOscs) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // ignore
      }
    }
    for (const t of this.bedTimers) {
      window.clearInterval(t);
    }
    this.bedSources = [];
    this.bedOscs = [];
    this.bedTimers = [];
    if (this.bedGainNode) {
      this.bedGainNode.disconnect();
      this.bedGainNode = null;
    }
  }

  private rebuildAmbientBed(type: AmbientBedType, gainVal: number): void {
    this.clearAmbientBed();
    if (!this.ctx || !this.dryBus || !this.wetBus || !this.pinkNoiseBuffer) return;

    const ctx = this.ctx;
    const bedGain = ctx.createGain();
    bedGain.gain.value = gainVal;
    bedGain.connect(this.dryBus);
    bedGain.connect(this.wetBus);
    this.bedGainNode = bedGain;

    const noise = ctx.createBufferSource();
    noise.buffer = this.pinkNoiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();

    if (type === 'alpine_gale') {
      filter.type = 'bandpass';
      filter.frequency.value = 540;
      filter.Q.value = 2.4;
      lfo.frequency.value = 0.13;
      lfoGain.gain.value = 260;
    } else if (type === 'ocean_air') {
      filter.type = 'lowpass';
      filter.frequency.value = 480;
      filter.Q.value = 0.9;
      lfo.frequency.value = 0.11;
      lfoGain.gain.value = 240;
    } else if (type === 'cavern_rumble') {
      filter.type = 'lowpass';
      filter.frequency.value = 180;
      filter.Q.value = 1.6;
      lfo.frequency.value = 0.08;
      lfoGain.gain.value = 70;
    } else if (type === 'urban_hum') {
      filter.type = 'bandpass';
      filter.frequency.value = 220;
      filter.Q.value = 1.2;
      lfo.frequency.value = 0.09;
      lfoGain.gain.value = 40;
    } else if (type === 'forest_breeze' || type === 'night_crickets') {
      filter.type = 'bandpass';
      filter.frequency.value = type === 'night_crickets' ? 1450 : 720;
      filter.Q.value = type === 'night_crickets' ? 3.2 : 1.1;
      lfo.frequency.value = 0.18;
      lfoGain.gain.value = 180;
    } else {
      // desert_wind
      filter.type = 'bandpass';
      filter.frequency.value = 380;
      filter.Q.value = 1.5;
      lfo.frequency.value = 0.12;
      lfoGain.gain.value = 160;
    }

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    noise.connect(filter);
    filter.connect(bedGain);

    noise.start();
    lfo.start();
    this.bedSources.push(noise);
    this.bedOscs.push(lfo);

    if (type === 'night_crickets') {
      const timer = window.setInterval(() => {
        if (!this.isEnabled || !this.ctx || !this.bedGainNode) return;
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 3950 + Math.random() * 450;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.04, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
        osc.connect(g);
        g.connect(this.bedGainNode);
        osc.start(now);
        osc.stop(now + 0.2);
      }, 1150);
      this.bedTimers.push(timer);
    }
  }

  public syncWorld(orbs: SoundOrbConfig[], acoustics: WorldAcousticsConfig): void {
    this.currentAcoustics = { ...acoustics };
    if (!this.ctx) return;

    this.updateAcoustics(acoustics);
    this.rebuildAmbientBed(acoustics.ambientBedType, acoustics.ambientBedGain);

    // Clear existing orbs and rebuild cleanly
    for (const id of Array.from(this.orbNodes.keys())) {
      this.removeOrbNode(id);
    }
    for (const orb of orbs) {
      this.createOrbNode(orb);
    }
  }

  private removeOrbNode(id: string): void {
    const node = this.orbNodes.get(id);
    if (!node) return;
    for (const o of node.oscillators) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // ignore
      }
    }
    for (const s of node.sources) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        // ignore
      }
    }
    for (const t of node.timers) {
      window.clearInterval(t);
    }
    node.panner.disconnect();
    node.gainNode.disconnect();
    node.filterNode.disconnect();
    this.orbNodes.delete(id);
  }

  public createOrbNode(orb: SoundOrbConfig): void {
    if (!this.ctx || !this.dryBus || !this.wetBus || !this.pinkNoiseBuffer || !this.whiteNoiseBuffer) {
      return;
    }
    this.removeOrbNode(orb.id);

    const ctx = this.ctx;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3.5;
    panner.maxDistance = 68;
    panner.rolloffFactor = 1.1;

    panner.positionX.value = orb.x;
    panner.positionY.value = orb.yOffset;
    panner.positionZ.value = orb.z;

    const gainNode = ctx.createGain();
    gainNode.gain.value = orb.muted ? 0 : orb.gain;

    const filterNode = ctx.createBiquadFilter();
    filterNode.type = 'lowpass';
    filterNode.frequency.value = orb.filterCutoff;
    filterNode.Q.value = 1.2;

    filterNode.connect(gainNode);
    gainNode.connect(panner);
    panner.connect(this.dryBus);
    panner.connect(this.wetBus);

    const oscillators: OscillatorNode[] = [];
    const sources: AudioBufferSourceNode[] = [];
    const timers: number[] = [];

    switch (orb.synthesisType) {
      case 'harmonic_drone':
      case 'cyber_hum': {
        const ratios = orb.synthesisType === 'cyber_hum' ? [1, 1.5, 2.01] : [1, 1.498, 2];
        ratios.forEach((r, idx) => {
          const osc = ctx.createOscillator();
          osc.type = idx === 0 ? 'triangle' : orb.synthesisType === 'cyber_hum' ? 'sawtooth' : 'sine';
          osc.frequency.value = orb.baseFreq * r;
          const g = ctx.createGain();
          g.gain.value = idx === 0 ? 0.24 : 0.12;
          osc.connect(g);
          g.connect(filterNode);
          osc.start();
          oscillators.push(osc);
        });
        break;
      }

      case 'deep_horn_echo': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.value = Math.min(180, orb.baseFreq);
        osc2.frequency.value = Math.min(180, orb.baseFreq) * 1.5;

        const subGain = ctx.createGain();
        subGain.gain.value = 0.22;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.18;
        const lfoAmp = ctx.createGain();
        lfoAmp.gain.value = 0.12;
        lfo.connect(lfoAmp);
        lfoAmp.connect(subGain.gain);

        osc1.connect(subGain);
        osc2.connect(subGain);
        subGain.connect(filterNode);
        osc1.start();
        osc2.start();
        lfo.start();
        oscillators.push(osc1, osc2, lfo);
        break;
      }

      case 'water_stream':
      case 'ocean_surf': {
        const src = ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuffer;
        src.loop = true;

        const bp = ctx.createBiquadFilter();
        bp.type = orb.synthesisType === 'ocean_surf' ? 'lowpass' : 'bandpass';
        bp.frequency.value = orb.synthesisType === 'ocean_surf' ? 520 : 1200;
        bp.Q.value = orb.synthesisType === 'ocean_surf' ? 0.8 : 1.5;

        const lfo = ctx.createOscillator();
        lfo.frequency.value = orb.synthesisType === 'ocean_surf' ? 0.15 : 0.85;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = orb.synthesisType === 'ocean_surf' ? 320 : 480;
        lfo.connect(lfoGain);
        lfoGain.connect(bp.frequency);

        const g = ctx.createGain();
        g.gain.value = 0.65;
        src.connect(bp);
        bp.connect(g);
        g.connect(filterNode);

        src.start();
        lfo.start();
        sources.push(src);
        oscillators.push(lfo);
        break;
      }

      case 'fire_crackle': {
        const rumble = ctx.createBufferSource();
        rumble.buffer = this.pinkNoiseBuffer;
        rumble.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 340;
        const g = ctx.createGain();
        g.gain.value = 0.45;
        rumble.connect(lp);
        lp.connect(g);
        g.connect(filterNode);
        rumble.start();
        sources.push(rumble);

        const timer = window.setInterval(() => {
          if (!this.isEnabled || !this.ctx || !this.whiteNoiseBuffer) return;
          if (Math.random() > 0.65) return;
          const now = this.ctx.currentTime;
          const burst = this.ctx.createBufferSource();
          burst.buffer = this.whiteNoiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 2200 + Math.random() * 2600;
          bp.Q.value = 3.0;
          const bg = this.ctx.createGain();
          bg.gain.setValueAtTime(0.001, now);
          bg.gain.linearRampToValueAtTime(0.28 + Math.random() * 0.25, now + 0.005);
          bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
          burst.connect(bp);
          bp.connect(bg);
          bg.connect(filterNode);
          burst.start(now, Math.random() * 1.5, 0.06);
        }, 140);
        timers.push(timer);
        break;
      }

      case 'chimes_crystal': {
        const pentatonic = [1, 1.125, 1.25, 1.5, 1.667, 2.0, 2.25];
        const timer = window.setInterval(() => {
          if (!this.isEnabled || !this.ctx) return;
          const now = this.ctx.currentTime;
          const ratio = pentatonic[Math.floor(Math.random() * pentatonic.length)];
          const osc = this.ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = Math.max(280, orb.baseFreq) * ratio;
          const cg = this.ctx.createGain();
          cg.gain.setValueAtTime(0.0001, now);
          cg.gain.linearRampToValueAtTime(0.24, now + 0.015);
          cg.gain.exponentialRampToValueAtTime(0.0001, now + 1.4);
          osc.connect(cg);
          cg.connect(filterNode);
          osc.start(now);
          osc.stop(now + 1.5);
        }, 880);
        timers.push(timer);
        break;
      }

      case 'percussion_pulse': {
        const timer = window.setInterval(() => {
          if (!this.isEnabled || !this.ctx) return;
          const now = this.ctx.currentTime;
          const osc = this.ctx.createOscillator();
          osc.type = 'sine';
          const root = Math.max(55, Math.min(180, orb.baseFreq));
          osc.frequency.setValueAtTime(root * 1.8, now);
          osc.frequency.exponentialRampToValueAtTime(root * 0.75, now + 0.18);
          const pg = this.ctx.createGain();
          pg.gain.setValueAtTime(0.001, now);
          pg.gain.linearRampToValueAtTime(0.36, now + 0.01);
          pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
          osc.connect(pg);
          pg.connect(filterNode);
          osc.start(now);
          osc.stop(now + 0.4);
        }, 720);
        timers.push(timer);
        break;
      }

      case 'bird_song': {
        const timer = window.setInterval(() => {
          if (!this.isEnabled || !this.ctx || Math.random() > 0.72) return;
          const now = this.ctx.currentTime;
          const osc = this.ctx.createOscillator();
          osc.type = 'sine';
          const startFreq = 1600 + Math.random() * 1400;
          osc.frequency.setValueAtTime(startFreq, now);
          osc.frequency.exponentialRampToValueAtTime(startFreq * 1.35, now + 0.07);
          osc.frequency.exponentialRampToValueAtTime(startFreq * 0.9, now + 0.16);
          const bg = this.ctx.createGain();
          bg.gain.setValueAtTime(0.001, now);
          bg.gain.linearRampToValueAtTime(0.16, now + 0.02);
          bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
          osc.connect(bg);
          bg.connect(filterNode);
          osc.start(now);
          osc.stop(now + 0.22);
        }, 950);
        timers.push(timer);
        break;
      }

      case 'wind_bed':
      default: {
        const src = ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuffer;
        src.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = Math.max(220, orb.baseFreq * 1.6);
        bp.Q.value = 2.2;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.22;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 180;
        lfo.connect(lfoGain);
        lfoGain.connect(bp.frequency);

        const g = ctx.createGain();
        g.gain.value = 0.7;
        src.connect(bp);
        bp.connect(g);
        g.connect(filterNode);
        src.start();
        lfo.start();
        sources.push(src);
        oscillators.push(lfo);
        break;
      }
    }

    this.orbNodes.set(orb.id, {
      id: orb.id,
      panner,
      gainNode,
      filterNode,
      oscillators,
      sources,
      timers,
      synthesisType: orb.synthesisType,
      baseFreq: orb.baseFreq,
    });
  }

  public updateOrbParams(orb: SoundOrbConfig): void {
    const node = this.orbNodes.get(orb.id);
    if (!node || !this.ctx) {
      if (this.ctx) this.createOrbNode(orb);
      return;
    }
    if (
      node.synthesisType !== orb.synthesisType ||
      Math.abs(node.baseFreq - orb.baseFreq) > 1
    ) {
      this.createOrbNode(orb);
      return;
    }
    const now = this.ctx.currentTime;
    node.gainNode.gain.setTargetAtTime(orb.muted ? 0 : orb.gain, now, 0.04);
    node.filterNode.frequency.setTargetAtTime(orb.filterCutoff, now, 0.05);
  }

  public updateOrbPosition(id: string, x: number, y: number, z: number): void {
    const node = this.orbNodes.get(id);
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    node.panner.positionX.setTargetAtTime(x, now, 0.03);
    node.panner.positionY.setTargetAtTime(y, now, 0.03);
    node.panner.positionZ.setTargetAtTime(z, now, 0.03);
  }

  public syncListener(
    posX: number,
    posY: number,
    posZ: number,
    fwdX: number,
    fwdY: number,
    fwdZ: number,
    upX: number,
    upY: number,
    upZ: number
  ): void {
    if (!this.ctx || !this.isEnabled) return;
    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;
    if (listener.positionX) {
      listener.positionX.setTargetAtTime(posX, now, 0.03);
      listener.positionY.setTargetAtTime(posY, now, 0.03);
      listener.positionZ.setTargetAtTime(posZ, now, 0.03);
      listener.forwardX.setTargetAtTime(fwdX, now, 0.03);
      listener.forwardY.setTargetAtTime(fwdY, now, 0.03);
      listener.forwardZ.setTargetAtTime(fwdZ, now, 0.03);
      listener.upX.setTargetAtTime(upX, now, 0.03);
      listener.upY.setTargetAtTime(upY, now, 0.03);
      listener.upZ.setTargetAtTime(upZ, now, 0.03);
    }
  }

  public getMeterLevel(): number {
    if (!this.analyser || !this.meterData || !this.isEnabled) return 0;
    this.analyser.getByteFrequencyData(this.meterData);
    let sum = 0;
    for (let i = 0; i < this.meterData.length; i++) {
      sum += this.meterData[i];
    }
    return Math.min(1, sum / (this.meterData.length * 140));
  }

  public dispose(): void {
    this.clearAmbientBed();
    for (const id of Array.from(this.orbNodes.keys())) {
      this.removeOrbNode(id);
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
