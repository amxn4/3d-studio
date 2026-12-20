export type LowerViewMode = 'timeline' | 'prompt' | 'film';

export type CameraPreset = 'perspective' | 'top' | 'side' | 'listener';

export type SceneEnvironmentId = 'studio' | 'forest' | 'ocean' | 'rain' | 'cave';

export type OrbStateMode = 0 | 1 | 2 | 3; // 0: idle, 1: listen, 2: think, 3: speak

export type HrtfModel = 'SOFA / KU100' | 'KEMAR' | 'Objekt';

export type AcousticAbsorption = 'Rigid' | 'Weich' | 'Offen';

export type MotionPattern = 'static' | 'orbit' | 'figure8' | 'pendulum';

export type SynthTimbre =
  | 'sub'
  | 'pad'
  | 'arp'
  | 'texture'
  | 'choir'
  | 'pulse'
  | 'birds'
  | 'water'
  | 'rain'
  | 'wind'
  | 'fire'
  | 'thunder';

export type EmitterKind = 'sound' | 'character';

/** One position keyframe on the spatial path (timeline), in owner degrees/metres. */
export interface SpatialKeyframe {
  /** Seconds on the timeline. */
  t: number;
  azimuth: number;
  elevation: number;
  distance: number;
}

export interface SpatialEmitter {
  id: string;
  groupId: string;
  kind: EmitterKind;
  name: string;
  role?: string;
  avatarUrl?: string;
  badge: 'BNR/HRTF' | 'OBJ';
  color: string;
  /** Azimuth in degrees (-180 to 180) */
  azimuth: number;
  /** Elevation in degrees (-90 to 90) */
  elevation: number;
  /** Radial distance in meters (0.5 to 20.0) */
  distance: number;
  /** Gain in dB (-48 to +6) */
  gainDb: number;
  /** Spread width 0..100 */
  spread: number;
  motion: MotionPattern;
  motionSpeed: number;
  muted: boolean;
  solo: boolean;
  timbre: SynthTimbre;
  baseFreq: number;
  seed: number;
  /** Optional audio file key when imported from disk */
  customAudioKey?: string;
  /** Position over time. When set, these override the static az/el/distance. */
  spatialPath?: SpatialKeyframe[];
  /** Timeline start of this source in seconds (3D Sound Studio `offset`). */
  startOffsetSec?: number;
  /** Hard stop in seconds. Undefined = play until the scene ends. */
  endSec?: number;
  /** Loop the audio until the end of the path (3D Sound Studio `loop`). */
  loop?: boolean;
  /** Trim from the start of the audio file, seconds. */
  trimInSec?: number;
  /** Trim from the end of the audio file, seconds. */
  trimOutSec?: number;
  /** Fade-out length at the very end, seconds. */
  fadeOutSec?: number;
  /** Pause the audio while the object is not moving (3D Sound Studio motion gate). */
  motionOnly?: boolean;
  /** Distance below which the object counts as standing still (metres). */
  motionThreshold?: number;
  /** Source kind for the panel: synthesised, imported file, or speech. */
  sourceType?: 'synth' | 'file' | 'tts';
  /** Object this one follows (position derives from the parent + offset). */
  follow?: { parentId: string; offset: { x: number; y: number; z: number } } | null;
  /** Motion axis for the motion gate: full 3D or ground plane only. */
  motionAxis?: '3d' | 'ground';
  /** Effect chain, mirroring the 3D Sound Studio orb.fx catalogue. */
  fx?: OrbFx;
  /** Choreography preset that generates a movement path. */
  orch?: OrbitChoreo | null;
}

export type ChoreoPreset = 'orbit' | 'pendel' | 'spin' | 'kreis' | 'statisch';

/** Auto-generated movement, replacing a hand-drawn path while active. */
export interface OrbitChoreo {
  preset: ChoreoPreset;
  speed: number;
  radius: number;
  amp: number;
  dip: number;
}

/** Effect chain around a single source. All fields optional. */
export interface OrbFx {
  reverb?: { room: RoomPreset; wet: number };
  underwater?: { t0: number; t1: number; depth: number };
  earCup?: { t0: number; t1: number; duck: number; hz: number };
  thought?: { amount: number };
  material?: { mode: MaterialMode };
  stereoBias?: { side: 'L' | 'R'; t0: number; t1: number; depth: number };
  lowpassSweep?: { t0: number; t1: number; fromHz: number; toHz: number };
}

export type RoomPreset = 'dom' | 'hall' | 'kino' | 'tunnel' | 'small' | 'wood';
export type MaterialMode = 'telephone' | 'door' | 'cloth';

export interface EmitterGroup {
  id: string;
  name: string;
  open: boolean;
  color: string;
}

export interface RoomAcoustics {
  doppler: number; // 0..1
  roomSize: number; // 0..1
  reverbTime: number; // 0..1
  width: number; // 0..1
  elevScatter: number; // 0..1
  lfeSend: number; // 0..1
  hrtfModel: HrtfModel;
  absorption: AcousticAbsorption;
  /** Listener head rotation in degrees (-180 to 180) */
  headYawDeg: number;
  headPitchDeg: number;
  /** Normalized aliases for Web Audio engine compatibility */
  reverbSize: number; // 0..100
  airAbsorption: number; // 0..100
  dopplerAmount: number; // 0..100
  masterGainDb: number;
}

export interface TimelineRegion {
  from: number;
  to: number;
  label: string;
}

export interface AutomationKeyframe {
  t: number; // seconds 0..TIMELINE_DURATION
  v: number; // normalized 0..1 (0 = bottom, 1 = top)
}

export interface TimelineTrack {
  id: string;
  name: string;
  color: string;
  /** Emitter ids that actually play on this track. Empty = track has no sources. */
  sourceIds?: string[];
  /** Derived seed for the drawn waveform; recomputed from bound sources. */
  waveSeed?: number;
  level: number;
  muted: boolean;
  solo: boolean;
  bypass: boolean;
  seed: number;
  regions: TimelineRegion[];
  automation: AutomationKeyframe[];
}

export interface PromptVariant {
  n: number;
  /** Real generated clip (ElevenLabs). Absent while generation is running or failed. */
  audioBlob?: Blob;
  /** Real peak waveform decoded from the generated clip (0..1 per bar). */
  audioBars?: number[];
  /** 'pending' while ElevenLabs works, 'ready' once the clip exists, 'error' on failure. */
  audioState?: 'pending' | 'ready' | 'error';
  name: string;
  description: string;
  dur: string;
  durationSec: number;
  bars: number[];
  timbre: SynthTimbre;
  baseFreq: number;
  color: string;
  seed: number;
}

export interface SoundLibraryItem {
  id: string;
  name: string;
  category: 'Wald & Natur' | 'Wetter & Wasser' | 'Stadt & Raum' | 'Charaktere';
  kind: EmitterKind;
  timbre: SynthTimbre;
  baseFreq: number;
  color: string;
  defaultAzimuth: number;
  defaultElevation: number;
  defaultDistance: number;
  motion: MotionPattern;
  durationLabel: string;
  role?: string;
}

export interface StudioPreset {
  id: string;
  name: string;
  format: string;
  description: string;
  bpm: number;
  acoustics: RoomAcoustics;
  emitters: SpatialEmitter[];
}
