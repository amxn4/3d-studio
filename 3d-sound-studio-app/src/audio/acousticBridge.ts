/**
 * Bridges the ported 3D Sound Studio geometric acoustics into the browser audio engine.
 *
 * Responsibilities:
 *  - Build the collider set ("rooms") from the current room dimensions.
 *  - Convert an owner-space emitter pose (degrees/metres around the listener)
 *    into the canonical metres/right-handed frame the acoustics module expects.
 *  - Expose per-source acoustic results that the audio engine applies
 *    (occlusion gain, air cutoff, late-reverb send, ear shadow).
 *
 * This is data only. It creates no audio nodes, so it stays testable in Node.
 */
import { computeSpatialAcoustics, makeRoom } from '../acoustics/index.js';

// The ported module is plain JS, so its return shape is described here.
interface AcousticResult {
  directDelaySeconds?: number;
  distance?: number;
  diffraction?: {
    active?: boolean;
    midGain?: number;
    delaySeconds?: number;
    materialCutoff?: number;
    totalPath?: number;
  };
  radiation?: { gain?: number; cutoff?: number; angleDegrees?: number } | null;
  occlusion?: {
    blocked?: boolean;
    materialBiasedGain?: number;
    materialBiasedCutoff?: number;
    gain?: number;
    cutoff?: number;
  };
  reflections?: { taps?: unknown[]; count?: number };
  lateReverb?: { send?: number; coupling?: number };
  ears?: { leftGain?: number; rightGain?: number; interauralDb?: number };
}
interface RoomParameters {
  rt60?: number[] | number;
  volume?: number;
  dimensions?: number[];
}

export interface RoomShape {
  widthM: number;
  depthM: number;
  heightM: number;
  /**
   * Optional second room behind one wall, connected by an open doorway.
   * Sound inside it reaches the listener through the door instead of being
   * fully blocked — this is what makes the portal path audible.
   */
  annex?: {
    enabled: boolean;
    widthM: number;
    depthM: number;
    heightM: number;
    doorWidthM: number;
  };
}

export interface AcousticSourcePose {
  /** Facing of a talking source in degrees (0 = front). Omit for ambience. */
  voiceYawDeg?: number;
  /** Owner azimuth in degrees (-180..180, 0 = front). */
  azimuth: number;
  /** Owner elevation in degrees (-90..90). */
  elevation: number;
  /** Distance in metres. */
  distance: number;
}

/** One early reflection the audio engine can render as a real echo. */
export interface ReflectionTap {
  /** Delay after the direct sound, seconds. */
  delaySeconds: number;
  /** Linear gain of this tap. */
  gain: number;
  /** -1 (hard left) .. +1 (hard right). */
  pan: number;
  leftGain: number;
  rightGain: number;
  /** Band tilt of the bounce, dB. */
  lowDb: number;
  highDb: number;
}

export interface SourceAcoustics {
  occluded: boolean;
  /** 0..1 gain multiplier for the direct path. */
  directGain: number;
  /** Low-pass cutoff in Hz for the direct path. */
  cutoffHz: number;
  /** 0..1 late-reverb send. */
  reverbSend: number;
  /** Extra delay in seconds before the direct sound arrives. */
  delaySeconds: number;
  /** Left/right ear gains from the head-shadow model (1 = unobstructed). */
  earLeft: number;
  earRight: number;
  /** Number of first-order reflection taps found. */
  reflections: number;
  /** The taps themselves, ready to be played as echoes. */
  taps?: ReflectionTap[];
  /**
   * Directivity of a talking source. Ambience is omnidirectional, so this is
   * null for non-voice sources.
   */
  radiation?: { gain: number; cutoffHz: number } | null;
  /** Edge-diffracted arrival around a blocked corner (null = none). */
  diffraction?: {
    /** Linear gain of the diffracted path. */
    gain: number;
    /** Extra path length delay in seconds. */
    delaySeconds: number;
    /** Low-pass cutoff for the diffracted arrival. */
    cutoffHz: number;
  } | null;
}

const LISTENER_HEIGHT = 1.45;

/** Owner spherical pose -> canonical metres, right-handed, -Z forward. */
export function poseToCanonical(
  pose: AcousticSourcePose,
  origin: { x: number; y: number; z: number } = { x: 0, y: LISTENER_HEIGHT, z: 0 },
): [number, number, number] {
  const az = (pose.azimuth * Math.PI) / 180;
  const el = (pose.elevation * Math.PI) / 180;
  const horizontal = Math.cos(el) * pose.distance;
  // Owner: +azimuth = right (+X), 0 = front (-Z). Canonical matches that.
  return [
    origin.x + horizontal * Math.sin(az),
    origin.y + pose.distance * Math.sin(el),
    origin.z + horizontal * Math.cos(az),
  ];
}

/**
 * The room as four thick walls plus floor/ceiling, expressed as axis-aligned
 * boxes the acoustics module can intersect. Walls are 0.2 m thick so the ray
 * test has real volume to hit.
 */
export function roomToSolids(shape: RoomShape) {
  const { widthM, depthM, heightM } = shape;
  const t = 0.2;
  const hx = widthM / 2;
  const hz = depthM / 2;

  const box = (
    id: string,
    min: [number, number, number],
    max: [number, number, number],
  ) => ({ id, min, max });

  const solids: Array<{
    id: string;
    min: [number, number, number];
    max: [number, number, number];
  }> = [
    box('wall-n', [-hx, 0, -hz - t], [hx, heightM, -hz]),
    box('wall-s', [-hx, 0, hz], [hx, heightM, hz + t]),
    box('wall-w', [-hx - t, 0, -hz], [-hx, heightM, hz]),
    box('wall-e', [hx, 0, -hz], [hx + t, heightM, hz]),
    box('floor', [-hx, -t, -hz], [hx, 0, hz]),
    box('ceil', [-hx, heightM, -hz], [hx, heightM + t, hz]),
  ];

  const annex = shape.annex?.enabled ? shape.annex : null;
  if (!annex) return solids;

  const ax = annex.widthM / 2;
  const az0 = hz;
  const az1 = hz + annex.depthM;
  const door = Math.max(0.6, Math.min(annex.doorWidthM, annex.widthM * 0.8));
  const halfDoor = door / 2;

  // Replace the solid back wall with two segments plus a header, leaving a real
  // opening the portal solver can route sound through.
  const withoutBackWall = solids.filter((solid) => solid.id !== 'wall-s');
  withoutBackWall.push(
    box('divider-l', [-hx, 0, hz], [-halfDoor, annex.heightM, hz + t]),
    box('divider-r', [halfDoor, 0, hz], [hx, annex.heightM, hz + t]),
    box('divider-top', [-halfDoor, 2.05, hz], [halfDoor, annex.heightM, hz + t]),
    box('annex-n', [-ax, 0, az1], [ax, annex.heightM, az1 + t]),
    box('annex-w', [-ax - t, 0, az0], [-ax, annex.heightM, az1]),
    box('annex-e', [ax, 0, az0], [ax + t, annex.heightM, az1]),
    box('annex-floor', [-ax, -t, az0], [ax, 0, az1]),
    box('annex-ceil', [-ax, annex.heightM, az0], [ax, annex.heightM + t, az1]),
  );
  return withoutBackWall;
}

export interface AcousticSceneOptions {
  shape: RoomShape;
  /** Listener position in metres. Defaults to the centre of the room. */
  listenerPosition?: { x: number; y: number; z: number };
  /** Listener yaw in degrees; the ears follow this. */
  headYawDeg?: number;
  headPitchDeg?: number;
  /** Disable the ear-shadow model (owner "Objekt" panning mode). */
  headShadow?: boolean;
}

/** Doorway position for the portal solver (centre of the opening). */
function doorwayPoint(shape: RoomShape): [number, number, number] | null {
  if (!shape.annex?.enabled) return null;
  return [0, 1.65, shape.depthM / 2];
}

/** Listener descriptor in canonical coordinates. */
function listenerFor(options: AcousticSceneOptions) {
  const yaw = ((options.headYawDeg ?? 0) * Math.PI) / 180;
  const pitch = ((options.headPitchDeg ?? 0) * Math.PI) / 180;
  const at = options.listenerPosition;
  return {
    position: [at?.x ?? 0, at?.y ?? LISTENER_HEIGHT, at?.z ?? 0] as [number, number, number],
    forward: [
      Math.sin(yaw) * Math.cos(pitch),
      -Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    ] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
  };
}

export interface AcousticResultSet {
  bySourceId: Record<string, SourceAcoustics>;
  room: { rt60: number; volume: number; surface: number };
}

/**
 * Compute acoustics for every emitter at the given timeline moment.
 * Cheap enough for the UI loop (a handful of boxes), but callers may throttle.
 */
export function computeForEmitters(
  options: AcousticSceneOptions,
  emitters: Array<{ id: string; pose: AcousticSourcePose }>,
): AcousticResultSet {
  const room = makeRoom({
    width: options.shape.widthM,
    depth: options.shape.depthM,
    height: options.shape.heightM,
  }) as unknown as RoomParameters;
  const solids = roomToSolids(options.shape);
  const listener = listenerFor(options);

  // Rooms for the portal solver. The annex only becomes a room when it is
  // enabled and has an open doorway; otherwise it is a plain blocked wall.
  const door = doorwayPoint(options.shape);
  const mainRoomId = 'main';
  const annex = options.shape.annex?.enabled ? options.shape.annex : null;
  const annexRoom = annex && door
    ? {
        id: 'annex',
        name: 'Annex',
        ...(makeRoom({
          width: annex.widthM,
          depth: annex.depthM,
          height: annex.heightM,
        }) as unknown as Record<string, unknown>),
        entrance: { open: true, x: door[0], z: door[2] },
      }
    : null;
  const mainRoom = {
    id: mainRoomId,
    name: 'Main',
    ...(room as unknown as Record<string, unknown>),
    entrance: door ? { open: true, x: door[0], z: door[2] } : null,
  };
  const bySourceId: Record<string, SourceAcoustics> = {};

  for (const emitter of emitters) {
    const position = poseToCanonical(emitter.pose, options.listenerPosition);
    let result: AcousticResult | null = null;
    try {
      result = computeSpatialAcoustics({
        listener,
        source: {
          position,
          ...(Number.isFinite(emitter.pose.voiceYawDeg)
            ? { voiceYaw: ((emitter.pose.voiceYawDeg as number) * Math.PI) / 180 }
            : {}),
        },
        rooms: (() => {
          // A source behind the divider is inside the annex, the listener never
          // is — that difference is what lets the portal path exist at all.
          const inAnnex =
            !!annexRoom && position[2] > options.shape.depthM / 2 + 0.2;
          return {
            solids,
            blockers: solids,
            indoor: true,
            sourceRoom: inAnnex ? annexRoom : mainRoom,
            listenerRoom: mainRoom,
          };
        })(),
        headShadow: { enabled: options.headShadow !== false },
      }) as unknown as AcousticResult;
    } catch {
      result = null;
    }

    if (!result) {
      bySourceId[emitter.id] = {
        occluded: false,
        directGain: 1,
        cutoffHz: 20000,
        reverbSend: 0,
        delaySeconds: 0,
        earLeft: 1,
        earRight: 1,
        reflections: 0,
        taps: [],
        diffraction: null,
        radiation: null,
      };
      continue;
    }

    const rawTaps = result.reflections?.taps;
    const taps: ReflectionTap[] = Array.isArray(rawTaps)
      ? rawTaps
          .map((raw) => {
            const tap = raw as Record<string, number>;
            return {
              delaySeconds: Math.max(0.002, Math.min(0.6, Number(tap.delaySeconds) || 0)),
              gain: Math.max(0, Math.min(1, Number(tap.gain) || 0)),
              pan: Math.max(-1, Math.min(1, Number(tap.pan) || 0)),
              leftGain: Math.max(0, Math.min(1, Number(tap.leftGain) ?? 0.707)),
              rightGain: Math.max(0, Math.min(1, Number(tap.rightGain) ?? 0.707)),
              lowDb: Number(tap.lowDb) || 0,
              highDb: Number(tap.highDb) || 0,
            };
          })
          .filter((tap) => tap.gain > 0.0005)
          .slice(0, 6)
      : [];

    bySourceId[emitter.id] = {
      occluded: Boolean(result.occlusion?.blocked),
      directGain: Math.max(0, Math.min(1, result.occlusion?.materialBiasedGain ?? 1)),
      cutoffHz: Math.max(
        300,
        Math.min(20000, result.occlusion?.materialBiasedCutoff ?? 20000),
      ),
      reverbSend: Math.max(0, Math.min(1, result.lateReverb?.send ?? 0)),
      delaySeconds: Math.max(0, Math.min(2, result.directDelaySeconds ?? 0)),
      earLeft: Math.max(0, Math.min(1, result.ears?.leftGain ?? 1)),
      earRight: Math.max(0, Math.min(1, result.ears?.rightGain ?? 1)),
      reflections: result.reflections?.count ?? taps.length,
      taps,
      radiation:
        result.radiation && (result.radiation.gain ?? 1) < 0.999
          ? {
              gain: Math.max(0.2, Math.min(1, result.radiation.gain ?? 1)),
              cutoffHz: Math.max(1800, Math.min(18000, result.radiation.cutoff ?? 18000)),
            }
          : null,
      diffraction:
        result.diffraction?.active && (result.diffraction?.midGain ?? 0) > 0.001
          ? {
              gain: Math.max(0, Math.min(1, result.diffraction.midGain ?? 0)),
              delaySeconds: Math.max(
                0.002,
                Math.min(0.35, (result.diffraction.delaySeconds ?? 0) + 0.004),
              ),
              cutoffHz: Math.max(
                400,
                Math.min(18000, result.diffraction.materialCutoff ?? 4000),
              ),
            }
          : null,
    };
  }

  return {
    bySourceId,
    room: {
      // rt60 is per-band (low/mid/high); report the mid band as the headline.
      rt60: Array.isArray(room.rt60) ? Number(room.rt60[1] ?? 0) : Number(room.rt60 ?? 0),
      volume: Number(room.volume ?? 0),
      surface:
        Array.isArray(room.dimensions) && room.dimensions.length === 3
          ? 2 *
            (room.dimensions[0] * room.dimensions[1] +
              room.dimensions[0] * room.dimensions[2] +
              room.dimensions[1] * room.dimensions[2])
          : 0,
    },
  };
}
