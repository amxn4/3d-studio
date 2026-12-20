/* World Studio audio: the real 3D Sound Studio SpatialAudioEngine (KU100/HRTF)
   driven by a character-head (or bust) microphone and per-object sound sources. */
import { SpatialAudioEngine } from '../audio/spatialAudioEngine';
import { INITIAL_ACOUSTICS } from '../data/presets';
import type { RoomAcoustics, SpatialEmitter, SynthTimbre } from '../types/studio';

export interface ListenerPose {
  x: number; y: number; z: number;
  yawDeg: number;       // world facing, 0 = +Z, +90 = +X (scene convention)
}

export interface WorldSound {
  id: string;
  name: string;
  color: string;
  timbre: SynthTimbre;
  baseFreq: number;
  gainDb: number;
  getPosition: () => { x: number; y: number; z: number };
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export class WorldAudio {
  public engine = new SpatialAudioEngine();
  public started = false;
  public ku100 = false;
  public acoustics: RoomAcoustics = {
    ...INITIAL_ACOUSTICS,
    roomSize: 0.26,
    reverbTime: 0.34,
    absorption: 'Offen',
    reverbSize: 24,
    airAbsorption: 34,
    hrtfModel: 'SOFA / KU100',
    masterGainDb: 2.5,
  };
  private lastElapsed = 0;

  async start(): Promise<boolean> {
    if (this.started) return this.ku100;
    try {
      this.ku100 = await this.engine.setKu100(true);
    } catch {
      this.ku100 = false;
    }
    await this.engine.start([], this.acoustics, 120);
    this.started = true;
    return this.ku100;
  }

  stop(): void {
    this.engine.stop();
    this.started = false;
  }

  dispose(): void {
    this.engine.dispose();
    this.started = false;
  }

  /** Push listener + relative emitter positions into the engine every frame. */
  sync(listener: ListenerPose, sounds: WorldSound[], muted: Record<string, boolean>, elapsed: number): void {
    if (!this.started) return;
    const yawRad = (listener.yawDeg * Math.PI) / 180;
    const emitters: SpatialEmitter[] = [];
    let seed = 1;
    for (const s of sounds) {
      seed += 1;
      const p = s.getPosition();
      const dx = p.x - listener.x, dy = p.y - listener.y, dz = p.z - listener.z;
      const dist = Math.max(0.3, Math.hypot(dx, dy, dz));
      // local frame of the microphone: forward = (sin yaw, cos yaw), right = (cos yaw, -sin yaw)
      const fwd = dx * Math.sin(yawRad) + dz * Math.cos(yawRad);
      const right = dx * Math.cos(yawRad) - dz * Math.sin(yawRad);
      const azimuth = clamp((Math.atan2(right, fwd) * 180) / Math.PI, -180, 180);
      const elevation = clamp((Math.asin(clamp(dy / dist, -1, 1)) * 180) / Math.PI, -85, 85);
      emitters.push({
        id: s.id,
        groupId: 'grp-world',
        kind: 'sound',
        name: s.name,
        badge: 'BNR/HRTF',
        color: s.color,
        azimuth,
        elevation,
        distance: dist,
        gainDb: muted[s.id] ? -48 : s.gainDb,
        spread: 22,
        motion: 'static',
        motionSpeed: 0,
        muted: Boolean(muted[s.id]),
        solo: false,
        timbre: s.timbre,
        baseFreq: s.baseFreq,
        seed,
      });
    }
    // The engine internal frame: yaw 180 = looking +Z, listener kept at origin.
    // Directions are already relative to the microphone, so the listener pose is neutral.
    this.acoustics.headYawDeg = 180;
    this.acoustics.headPitchDeg = 0;
    this.engine.setListenerPose({ yawDeg: 180, pitchDeg: 0, x: 0, y: 1.45, z: 0 });
    this.engine.syncEmitters(emitters, this.acoustics, elapsed);
    this.lastElapsed = elapsed;
  }
}
