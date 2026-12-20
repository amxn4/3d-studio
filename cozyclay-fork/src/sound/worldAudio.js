/**
 * WorldAudio — thin world-space controller around the real 3D Sound Studio engine.
 *
 * The engine (SpatialAudioEngine) speaks in listener-relative polar coordinates
 * (azimuth 0 = front, +90 = right, elevation, distance in metres). A scene, on the
 * other hand, has a microphone (character head / bust) and object emitters placed in
 * world space. This class is the only place where those two languages meet:
 *
 *   world position of a source  ->  minus listener position
 *   ->  projected onto the listener's forward / right axes
 *   ->  azimuth / elevation / distance
 *
 * Nothing here touches React, the DOM, the camera or the scene graph. It is plain
 * arithmetic plus the engine, so it can be unit-tested in Node and driven from any
 * render loop.
 */
import { SpatialAudioEngine } from './spatialAudioEngine';

/** Reference listener height in metres, matching the engine's own convention. */
export const LISTENER_HEIGHT = 1.45;

/**
 * Fixed head pose handed to the engine. The azimuth/elevation we compute are
 * already listener-relative, so the engine must not rotate them a second time;
 * 180 keeps the engine's internal basis aligned with our -Z/"behind" mapping.
 */
const ENGINE_HEAD_POSE = { yawDeg: 180, pitchDeg: 0, x: 0, y: LISTENER_HEIGHT, z: 0 };

/** Start values for the acoustics panel, copied from the 3D Sound Studio defaults. */
export const DEFAULT_ACOUSTICS = {
  doppler: 0.3,
  roomSize: 0.26,
  reverbTime: 0.34,
  width: 0.66,
  elevScatter: 0.38,
  lfeSend: 0.44,
  hrtfModel: 'SOFA / KU100',
  absorption: 'Offen',
  headYawDeg: 180,
  headPitchDeg: 0,
  reverbSize: 24,
  airAbsorption: 34,
  dopplerAmount: 30,
  masterGainDb: 2.5,
};

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

/** Small deterministic string hash, so each source keeps a stable timbre seed. */
function hashSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 100000;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/** Wrap an angle into (-180, 180]. */
function wrapDegrees(value) {
  let angle = value % 360;
  if (angle <= -180) angle += 360;
  if (angle > 180) angle -= 360;
  return angle;
}

/**
 * Convert a world position into the listener's relative polar frame.
 *
 * Basis (see spatialMath.ts): azimuth 0 = front = +Z, +90 = right = +X.
 * Turning the head by yawDeg rotates that basis, so forward and right are
 *
 *   forward = ( sin yaw,  cos yaw)   in (x, z)
 *   right   = ( cos yaw, -sin yaw)
 *
 * @param {{x?:number,y?:number,z?:number,yawDeg?:number,pitchDeg?:number}} listener
 * @param {{x?:number,y?:number,z?:number}} position
 * @returns {{azimuth:number, elevation:number, distance:number}}
 */
export function relativePose(listener, position) {
  const lx = Number.isFinite(listener?.x) ? listener.x : 0;
  const ly = Number.isFinite(listener?.y) ? listener.y : LISTENER_HEIGHT;
  const lz = Number.isFinite(listener?.z) ? listener.z : 0;
  const yaw = (Number.isFinite(listener?.yawDeg) ? listener.yawDeg : 0) * RAD;

  const dx = (Number.isFinite(position?.x) ? position.x : 0) - lx;
  const dy = (Number.isFinite(position?.y) ? position.y : 0) - ly;
  const dz = (Number.isFinite(position?.z) ? position.z : 0) - lz;

  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);

  const forwardDot = dx * forwardX + dz * forwardZ;
  const rightDot = dx * rightX + dz * rightZ;

  // A source sitting exactly on the listener has no direction; keep it in front.
  const azimuth = forwardDot === 0 && rightDot === 0 ? 0 : wrapDegrees(Math.atan2(rightDot, forwardDot) * DEG);

  const distance = Math.hypot(dx, dy, dz);
  const elevation = distance > 1e-6 ? Math.asin(clamp(dy / distance, -1, 1)) * DEG : 0;

  return {
    azimuth: Math.round(azimuth * 100) / 100,
    elevation: Math.round(clamp(elevation, -85, 85) * 100) / 100,
    distance: Math.round(Math.max(0.3, distance) * 1000) / 1000,
  };
}

export class WorldAudio {
  constructor() {
    /** The real engine. Shared for the whole component lifetime. */
    this.engine = new SpatialAudioEngine();
    /** True once the AudioContext was created and playback was requested. */
    this.started = false;
    /** True once the measured KU100 dataset is loaded and actually rendering. */
    this.ku100 = false;
    this.acoustics = { ...DEFAULT_ACOUSTICS };
    /** id -> source record */
    this.sources = new Map();
    /** Microphone pose. yawDeg is the head's world yaw: 0 looks towards +Z. */
    this.listener = { x: 0, y: LISTENER_HEIGHT, z: 0, yawDeg: 0, pitchDeg: 0 };
  }

  /**
   * Load the KU100 dataset and open the audio graph. Must be called from a user
   * gesture (click) because browsers block AudioContext creation otherwise.
   * @returns {Promise<boolean>} whether the measured KU100 renderer is active.
   */
  async start() {
    if (this.started) return this.ku100;
    try {
      const enabled = await this.engine.setKu100(true);
      this.ku100 = Boolean(enabled) && Boolean(this.engine.ku100Active);
      await this.engine.start([], this.acoustics, 120);
      this.started = true;
      return this.ku100;
    } catch {
      this.ku100 = false;
      this.started = false;
      return false;
    }
  }

  stop() {
    this.started = false;
    try {
      this.engine.stop();
    } catch {
      // The engine is already torn down; nothing to silence.
    }
  }

  dispose() {
    this.started = false;
    this.ku100 = false;
    this.sources.clear();
    try {
      this.engine.dispose();
    } catch {
      // Closing an already closed context throws in some browsers.
    }
  }

  /**
   * Move the microphone (character head or bust). Called every frame; storing it is
   * enough because sync() recomputes all directions from this pose.
   */
  setListener(pose) {
    if (!pose) return this.listener;
    this.listener = {
      x: Number.isFinite(pose.x) ? pose.x : this.listener.x,
      y: Number.isFinite(pose.y) ? pose.y : this.listener.y,
      z: Number.isFinite(pose.z) ? pose.z : this.listener.z,
      yawDeg: Number.isFinite(pose.yawDeg) ? pose.yawDeg : this.listener.yawDeg,
      pitchDeg: Number.isFinite(pose.pitchDeg) ? pose.pitchDeg : 0,
    };
    return this.listener;
  }

  /**
   * Register an object emitter. `getPosition` is polled every frame, so the source
   * can simply follow whatever the scene does with it.
   */
  addSource(source) {
    if (!source || !source.id) return null;
    const record = {
      id: String(source.id),
      name: source.name || String(source.id),
      color: source.color || '#7dd3fc',
      timbre: source.timbre || 'texture',
      baseFreq: Number.isFinite(source.baseFreq) ? source.baseFreq : 220,
      gainDb: Number.isFinite(source.gainDb) ? source.gainDb : -6,
      spread: Number.isFinite(source.spread) ? source.spread : 40,
      groupId: source.groupId || 'world',
      seed: Number.isFinite(source.seed) ? source.seed : hashSeed(String(source.id)),
      muted: Boolean(source.muted),
      getPosition: typeof source.getPosition === 'function' ? source.getPosition : () => null,
    };
    this.sources.set(record.id, record);
    return record;
  }

  /** Patch an existing source (name, timbre, baseFreq, gain, colour, position getter). */
  updateSource(id, patch) {
    const record = this.sources.get(String(id));
    if (!record || !patch) return record || null;
    if (patch.name !== undefined) record.name = patch.name;
    if (patch.color !== undefined) record.color = patch.color;
    if (patch.timbre !== undefined) record.timbre = patch.timbre;
    if (Number.isFinite(patch.baseFreq)) record.baseFreq = patch.baseFreq;
    if (Number.isFinite(patch.gainDb)) record.gainDb = patch.gainDb;
    if (Number.isFinite(patch.spread)) record.spread = patch.spread;
    if (patch.getPosition !== undefined && typeof patch.getPosition === 'function') {
      record.getPosition = patch.getPosition;
    }
    if (patch.muted !== undefined) record.muted = Boolean(patch.muted);
    return record;
  }

  removeSource(id) {
    return this.sources.delete(String(id));
  }

  setMuted(id, muted) {
    const record = this.sources.get(String(id));
    if (!record) return;
    record.muted = Boolean(muted);
  }

  /** Build the engine emitter list from the current world state. */
  buildEmitters() {
    const emitters = [];
    for (const record of this.sources.values()) {
      // A scene object can be detached while the frame is running, so a throwing
      // position getter must not take the whole audio frame down with it.
      let position;
      try {
        position = record.getPosition();
      } catch {
        position = null;
      }
      const pose = relativePose(this.listener, position);
      emitters.push({
        id: record.id,
        groupId: record.groupId,
        kind: 'sound',
        name: record.name,
        badge: 'BNR/HRTF',
        color: record.color,
        azimuth: pose.azimuth,
        elevation: pose.elevation,
        distance: pose.distance,
        gainDb: record.gainDb,
        spread: record.spread,
        motion: 'static',
        motionSpeed: 0,
        muted: record.muted,
        solo: false,
        timbre: record.timbre,
        baseFreq: record.baseFreq,
        seed: record.seed,
      });
    }
    return emitters;
  }

  /**
   * Per-frame update. Safe to call before start(): it returns immediately instead of
   * touching a context that does not exist yet.
   */
  sync(elapsedSeconds) {
    if (!this.started) return;
    const emitters = this.buildEmitters();
    // The directions we send are already head-relative, so the engine gets a fixed
    // pose and only the acoustics knob refers to the head.
    this.engine.setListenerPose({ ...ENGINE_HEAD_POSE });
    this.acoustics.headYawDeg = 180;
    this.acoustics.headPitchDeg = 0;
    this.engine.syncEmitters(emitters, this.acoustics, elapsedSeconds || 0);
  }
}

export default WorldAudio;
