import type { RoomAcoustics, SpatialEmitter, SynthTimbre } from '../types/studio';

/**
 * Browser-safe, app-local bridge to the owner's SpatialAudioEngine.
 * This file deliberately does not import the canonical engine package: only
 * explicit calls to start/sync/stop may cause Web Audio to be touched.
 */
export const DEFAULT_OWNER_ACOUSTICS: Readonly<RoomAcoustics> = Object.freeze({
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
});

export const OWNER_LISTENER_HEIGHT_M = 1.45;
/** Canonical vectors are metres (+Y up, -Z forward); owner positions stay metres while spherical angles are converted to degrees. */
export const OWNER_AUDIO_UNIT_MAPPING = Object.freeze({
  canonicalDistance: 'metres',
  ownerDistance: 'metres',
  canonicalAngle: 'radians',
  ownerAzimuthElevation: 'degrees',
  handedness: 'right-handed',
  upAxis: '+Y',
  forwardAxis: '-Z',
});
const GROUP_IDS = new Set(['grp-ambience', 'grp-characters', 'grp-fx', 'grp-dynamic']);
const PALETTE = ['#38bdf8', '#c084fc', '#f59e0b', '#f472b6', '#34d399', '#f87171'];
const SYNTH_RECIPES: Record<string, SynthTimbre> = {
  sub: 'sub', pad: 'pad', arp: 'arp', texture: 'pad', pulse: 'arp', choir: 'choir',
  birds: 'birds', water: 'water', rain: 'rain', wind: 'wind', fire: 'fire', thunder: 'thunder',
};
const DEFAULT_TRACK_GROUPS: Readonly<Record<string, string>> = Object.freeze({
  'track-ambience': 'grp-ambience',
  'track-characters': 'grp-characters',
  'track-fx': 'grp-fx',
  'track-main': 'grp-dynamic',
  'tl-1': 'grp-ambience',
  'tl-2': 'grp-fx',
  'tl-3': 'grp-dynamic',
});

export interface Vec3 { x: number; y: number; z: number }
export interface CanonicalAudioSource {
  id: string;
  name?: string;
  kind?: string;
  role?: string;
  source?: { kind?: string; generator?: string; parameters?: Record<string, unknown>; timbre?: string; assetRef?: string; uri?: string; bufferId?: string };
  spatial?: { mode?: 'point' | 'ambient' | 'directional'; nodeId?: string; position?: Vec3; spread?: number };
  timeline?: { start?: number; end?: number };
  trackId?: string;
  trackIds?: string[];
  groupId?: string;
  gain?: number;
  muted?: boolean;
  solo?: boolean;
  extensions?: { ownerUi?: Record<string, unknown> };
}
export interface CanonicalNode {
  id: string;
  enabled?: boolean;
  transform?: { position?: Vec3 };
  worldTransform?: { position?: Vec3 };
}
export interface CanonicalTrack {
  id: string;
  sourceIds?: string[];
  level?: number;
  muted?: boolean;
  solo?: boolean;
  bypass?: boolean;
  automation?: Array<{ t: number; v: number }>;
}
export interface CanonicalScene {
  sceneId: string;
  revision: number;
  duration?: number;
  units?: { distance?: string; time?: string; angle?: string };
  audioSources: CanonicalAudioSource[];
  nodes: CanonicalNode[];
  timeline?: { timebase?: string; tracks?: CanonicalTrack[] };
  evaluateAt?: (timeSeconds: number) => CanonicalScene;
}
export interface OwnerAudioEngine {
  start(emitters: SpatialEmitter[], acoustics: RoomAcoustics, bpm: number): void | Promise<void>;
  syncEmitters(emitters: SpatialEmitter[], acoustics: RoomAcoustics, elapsedSeconds: number, modifiers?: Record<string, TrackAudioModifier>): void;
  stop(): void;
}
export interface TrackAudioModifier { muted: boolean; solo: boolean; gain: number }
export interface AssetResolution { available?: boolean; customAudioKey?: string; status?: string }
export interface UnresolvedAudioSource {
  sourceId: string;
  assetRef?: string | null;
  status: string;
  reason: string;
}
export interface ProjectionResult { emitters: SpatialEmitter[]; unresolved: UnresolvedAudioSource[] }
export interface OwnerAudioStatus {
  sceneId?: string;
  revision?: number;
  unresolved: UnresolvedAudioSource[];
  muted: string[];
}
export interface BridgeOptions {
  listenerPosition?: Vec3 | (() => Vec3);
  acoustics?: RoomAcoustics | (() => RoomAcoustics | undefined);
  bpm?: number | (() => number);
  assetResolver?: (assetRef: string, context: { sourceId: string; mediaType: 'audio' }) => Promise<AssetResolution | null> | AssetResolution | null;
  /** Must check the owner's private decoded-buffer map, never catalogue metadata. */
  verifyDecodedBuffer?: (customAudioKey: string, context: { sourceId: string; assetRef: string }) => boolean | Promise<boolean>;
  trackToGroup?: Record<string, string>;
  strictAssets?: boolean;
  onStatus?: (status: OwnerAudioStatus) => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const hashSeed = (id: string) => {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
};
const tintFor = (id: string) => PALETTE[hashSeed(id) % PALETTE.length];
const readValue = <T>(value: T | (() => T)): T => typeof value === 'function' ? (value as () => T)() : value;

/** Canonical position is right-handed +Y/-Z and metres; owner spherical angles are degrees. */
export function canonicalWorldToOwnerSpherical(position: Vec3, listener: Vec3 = { x: 0, y: OWNER_LISTENER_HEIGHT_M, z: 0 }) {
  const x = position.x - listener.x;
  const y = position.y - listener.y;
  const z = position.z - listener.z;
  const distance = Math.hypot(x, y, z);
  if (distance < 1e-8) return { azimuth: 0, elevation: 0, distance: 0.5 };
  return {
    // +Z is front (reference convention), so azimuth is atan2(x, z).
    azimuth: clamp(Math.atan2(x, z) * 180 / Math.PI, -180, 180),
    elevation: clamp(Math.asin(clamp(y / distance, -1, 1)) * 180 / Math.PI, -90, 90),
    distance,
  };
}

function worldPosition(source: CanonicalAudioSource, scene: CanonicalScene): Vec3 | null {
  const nodeId = source.spatial?.nodeId;
  if (nodeId) {
    const node = scene.nodes.find(item => item.id === nodeId && item.enabled !== false);
    return node?.worldTransform?.position ?? node?.transform?.position ?? null;
  }
  if (source.spatial?.position) return source.spatial.position;
  // Ambient sources are anchored at the listener; a point/directional source without a pose is invalid.
  if (source.spatial?.mode === 'ambient') return { x: 0, y: OWNER_LISTENER_HEIGHT_M, z: 0 };
  return null;
}

function resolveGroup(source: CanonicalAudioSource, trackToGroup: Record<string, string>, sourceTrack: Map<string, string>): string {
  if (source.groupId && GROUP_IDS.has(source.groupId)) return source.groupId;
  for (const id of source.trackIds ?? []) {
    const group = trackToGroup[id];
    if (group && GROUP_IDS.has(group)) return group;
  }
  const trackId = source.trackId ?? sourceTrack.get(source.id) ?? (typeof source.extensions?.ownerUi?.trackId === 'string' ? source.extensions.ownerUi.trackId : undefined);
  const group = trackId ? trackToGroup[trackId] : undefined;
  return group && GROUP_IDS.has(group) ? group : 'grp-dynamic';
}

function sourceTrackMap(scene: CanonicalScene): Map<string, string> {
  const result = new Map<string, string>();
  for (const track of scene.timeline?.tracks ?? []) for (const sourceId of track.sourceIds ?? []) result.set(sourceId, track.id);
  return result;
}

function mapTimelineModifiers(scene: CanonicalScene, elapsedSeconds: number, trackToGroup: Record<string, string>): Record<string, TrackAudioModifier> {
  const modifiers: Record<string, TrackAudioModifier> = {};
  for (const track of scene.timeline?.tracks ?? []) {
    const group = trackToGroup[track.id];
    if (!group || !GROUP_IDS.has(group)) continue;
    const keyframes = [...(track.automation ?? [])].filter(k => finite(k.t) && finite(k.v)).sort((a, b) => a.t - b.t);
    let curveGain = 1;
    if (keyframes.length && !track.bypass) {
      let value = keyframes[0].v;
      if (elapsedSeconds >= keyframes[keyframes.length - 1].t) value = keyframes[keyframes.length - 1].v;
      else for (let index = 0; index < keyframes.length - 1; index++) {
        const left = keyframes[index], right = keyframes[index + 1];
        if (elapsedSeconds >= left.t && elapsedSeconds <= right.t) {
          const ratio = (elapsedSeconds - left.t) / Math.max(0.001, right.t - left.t);
          value = left.v + (right.v - left.v) * ratio;
          break;
        }
      }
      curveGain = 0.4 + value * 0.9;
    }
    modifiers[group] = { muted: Boolean(track.muted), solo: Boolean(track.solo), gain: Math.max(0, track.level ?? 1) * 1.45 * curveGain };
  }
  return modifiers;
}

/** Project a canonical sampled scene to owner `SpatialEmitter[]` without loading an audio engine. */
export async function projectCanonicalSceneToOwnerEmitters(
  scene: CanonicalScene,
  options: Pick<BridgeOptions, 'listenerPosition' | 'assetResolver' | 'verifyDecodedBuffer' | 'trackToGroup' | 'strictAssets'> = {},
): Promise<ProjectionResult> {
  if (!scene || !Array.isArray(scene.audioSources) || !Array.isArray(scene.nodes)) throw new TypeError('A canonical scene document is required.');
  if (scene.units?.distance && scene.units.distance !== 'm') throw new TypeError(`Unsupported canonical distance unit: ${scene.units.distance}; owner engine expects metres.`);
  const listener = readValue(options.listenerPosition ?? { x: 0, y: OWNER_LISTENER_HEIGHT_M, z: 0 });
  const trackToGroup = { ...DEFAULT_TRACK_GROUPS, ...options.trackToGroup };
  const sourceTrack = sourceTrackMap(scene);
  const strict = options.strictAssets !== false;
  const unresolved: UnresolvedAudioSource[] = [];
  const emitters: SpatialEmitter[] = [];

  for (const source of scene.audioSources) {
    const spec = source.source ?? {};
    const world = worldPosition(source, scene);
    const pose = world ? canonicalWorldToOwnerSpherical(world, listener) : null;
    const extra = source.extensions?.ownerUi ?? {};
    const explicitTimbre = spec.parameters?.timbre ?? spec.timbre ?? extra.timbre;
    const recipe = spec.kind === 'generated' ? SYNTH_RECIPES[String(spec.generator ?? explicitTimbre)] : undefined;
    let available = Boolean(recipe && world);
    let customAudioKey: string | undefined;
    let missingAnchorReported = false;
    if (!world) {
      unresolved.push({ sourceId: source.id, status: 'missing-anchor', reason: 'Audio source anchor is missing or disabled; no origin fallback will be played.' });
      missingAnchorReported = true;
    }
    if (spec.kind === 'generated' && !recipe) unresolved.push({ sourceId: source.id, status: 'unsupported-synth-recipe', reason: 'The owner synth backend has no registered mapping for this generator/timbre.' });

    if (['asset', 'url', 'buffer'].includes(String(spec.kind))) {
      const ref = spec.assetRef ?? spec.uri ?? spec.bufferId;
      try {
        const resolved = ref && options.assetResolver ? await options.assetResolver(ref, { sourceId: source.id, mediaType: 'audio' }) : null;
        const key = resolved?.customAudioKey;
        const verified = Boolean(resolved?.available === true && typeof key === 'string' && key.length > 0 && options.verifyDecodedBuffer && await options.verifyDecodedBuffer(key, { sourceId: source.id, assetRef: ref! }));
        if (verified && world) {
          customAudioKey = key;
          available = true;
        } else unresolved.push({ sourceId: source.id, assetRef: ref ?? null, status: resolved?.status ?? (ref ? 'unverified' : 'missing-asset-ref'), reason: 'A resolved asset and a verified owner-decoded customAudioKey are both required.' });
      } catch (error) {
        unresolved.push({ sourceId: source.id, assetRef: spec.assetRef ?? spec.uri ?? spec.bufferId ?? null, status: 'resolver-error', reason: error instanceof Error ? error.message : String(error) });
      }
    } else if (spec.kind !== 'generated') {
      unresolved.push({ sourceId: source.id, status: 'unresolved', reason: `Source kind ${spec.kind ?? 'missing'} is not renderable by the owner audio engine adapter.` });
    }

    if (strict && !available) continue;
    const gain = finite(source.gain) ? Math.max(source.gain, 1e-6) : 1;
    const timbre = recipe ?? (SYNTH_RECIPES[String(explicitTimbre)] ?? 'pad');
    emitters.push({
      id: source.id,
      groupId: resolveGroup(source, trackToGroup, sourceTrack),
      kind: source.kind === 'character' ? 'character' : 'sound',
      name: source.name ?? source.id,
      ...(source.role ?? (source.kind === 'character' ? 'Character' : undefined) ? { role: source.role ?? 'Character' } : {}),
      badge: (extra.badge === 'OBJ' ? 'OBJ' : 'BNR/HRTF'),
      color: typeof extra.color === 'string' ? extra.color : tintFor(source.id),
      azimuth: pose?.azimuth ?? 0,
      elevation: pose?.elevation ?? 0,
      distance: pose?.distance ?? 0.5,
      gainDb: source.muted ? -48 : clamp(20 * Math.log10(gain), -48, 6),
      spread: clamp(finite(source.spatial?.spread) ? source.spatial!.spread! : finite(extra.spread) ? extra.spread : 0, 0, 100),
      motion: 'static',
      motionSpeed: 0,
      muted: Boolean(source.muted) || !available || missingAnchorReported,
      solo: Boolean(source.solo),
      timbre,
      baseFreq: clamp(finite(spec.parameters?.baseFreq) ? spec.parameters!.baseFreq as number : finite(extra.baseFreq) ? extra.baseFreq : 220, 20, 12000),
      seed: Number.isInteger(spec.parameters?.seed) ? spec.parameters!.seed as number : hashSeed(source.id),
      ...(customAudioKey ? { customAudioKey } : {}),
    });
  }
  return { emitters, unresolved };
}

export interface BridgeProjectionState extends ProjectionResult { allEmitters: SpatialEmitter[]; modifiers: Record<string, TrackAudioModifier> }
export type BridgeSyncResult =
  | ({ active: false; reason: 'not-started' })
  | ({ active: true } & BridgeProjectionState);
export interface OwnerAudioBridge {
  start(scene: CanonicalScene, options?: { elapsedSeconds?: number }): Promise<BridgeProjectionState>;
  sync(scene: CanonicalScene, options?: { elapsedSeconds?: number; modifiers?: Record<string, TrackAudioModifier> }): Promise<BridgeSyncResult>;
  stop(): boolean;
  dispose(): void;
  status(): { active: boolean; disposed: boolean; sceneId: string | null; revision: number | null; backend: 'owner-SpatialAudioEngine'; ownsAudioContext: false };
}

/** Construct this once in app integration code and call lifecycle methods from explicit UI handlers. */
export function createOwnerAudioBridge(engine: OwnerAudioEngine, options: BridgeOptions = {}): OwnerAudioBridge {
  for (const method of ['start', 'stop', 'syncEmitters'] as const) if (typeof engine?.[method] !== 'function') throw new TypeError(`ownerEngine.${method}() is required.`);
  let active = false;
  let disposed = false;
  let sceneId: string | null = null;
  let revision: number | null = null;
  const trackToGroup = { ...DEFAULT_TRACK_GROUPS, ...options.trackToGroup };
  const acoustics = () => readValue(options.acoustics ?? DEFAULT_OWNER_ACOUSTICS) ?? DEFAULT_OWNER_ACOUSTICS;
  const bpm = () => readValue(options.bpm ?? 120);

  async function project(scene: CanonicalScene, elapsedSeconds: number): Promise<BridgeProjectionState> {
    const sampled = elapsedSeconds > 0 && typeof scene.evaluateAt === 'function' ? scene.evaluateAt(elapsedSeconds) : scene;
    const projected = await projectCanonicalSceneToOwnerEmitters(sampled, {
      listenerPosition: options.listenerPosition,
      assetResolver: options.assetResolver,
      verifyDecodedBuffer: options.verifyDecodedBuffer,
      trackToGroup,
      strictAssets: options.strictAssets,
    });
    const sources = new Map(sampled.audioSources.map(source => [source.id, source]));
    const emitters = projected.emitters.filter(emitter => {
      const source = sources.get(emitter.id);
      const start = source?.timeline?.start ?? 0;
      const end = source?.timeline?.end ?? sampled.duration ?? Infinity;
      return elapsedSeconds >= start && elapsedSeconds < end;
    });
    const modifiers = mapTimelineModifiers(sampled, elapsedSeconds, trackToGroup);
    options.onStatus?.({ sceneId: scene.sceneId, revision: scene.revision, unresolved: projected.unresolved, muted: projected.emitters.filter(emitter => emitter.muted).map(emitter => emitter.id) });
    return { emitters, allEmitters: projected.emitters, unresolved: projected.unresolved, modifiers };
  }

  return Object.freeze({
    async start(scene: CanonicalScene, { elapsedSeconds = 0 }: { elapsedSeconds?: number } = {}) {
      if (disposed) throw new Error('OwnerAudioBridge is disposed.');
      const state = await project(scene, elapsedSeconds);
      await engine.start(state.emitters, acoustics(), bpm());
      active = true;
      sceneId = scene.sceneId;
      revision = scene.revision;
      return state;
    },
    async sync(scene: CanonicalScene, { elapsedSeconds = 0, modifiers }: { elapsedSeconds?: number; modifiers?: Record<string, TrackAudioModifier> } = {}): Promise<BridgeSyncResult> {
      if (disposed) throw new Error('OwnerAudioBridge is disposed.');
      if (!active) return { active: false, reason: 'not-started' };
      const state = await project(scene, elapsedSeconds);
      engine.syncEmitters(state.emitters, acoustics(), elapsedSeconds, modifiers ?? state.modifiers);
      sceneId = scene.sceneId;
      revision = scene.revision;
      return { active: true, ...state };
    },
    stop() {
      if (!active) return false;
      engine.stop();
      active = false;
      return true;
    },
    dispose() {
      if (disposed) return;
      if (active) engine.stop();
      active = false;
      disposed = true;
    },
    status(): OwnerAudioBridge['status'] extends () => infer R ? R : never { return { active, disposed, sceneId, revision, backend: 'owner-SpatialAudioEngine', ownsAudioContext: false }; },
  });
}
