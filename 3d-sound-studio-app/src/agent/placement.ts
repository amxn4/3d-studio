/**
 * Relational placement for sound sources.
 *
 * CozyClay places objects by relation ("lamp ON table", "pillar BESIDE the
 * door"), not by coordinates — and its own research notes that this is *more*
 * useful for sound than for geometry, because you cannot see a sound source to
 * judge where it sits.
 *
 * What is deliberately NOT copied: bounding-box normalisation, 5 cm snapping and
 * surface-drop collision. A sound has no box, its level is an artistic choice
 * that must not be auto-normalised, and sound passes through walls damped rather
 * than being stopped by them.
 *
 * Everything here resolves to the app's own speaker-relative coordinates:
 * azimuth (−180..180, 0 = front), elevation (−90..90), distance (metres).
 */

export interface Pose {
  azimuth: number;
  elevation: number;
  distance: number;
}

export interface RoomInfo {
  widthM: number;
  depthM: number;
  heightM: number;
}

/** Where something is relative to the listener. */
export type Side = 'front' | 'back' | 'left' | 'right' | 'front-left' | 'front-right' | 'back-left' | 'back-right' | 'above' | 'below';

/** Anchors a sound can be placed against. */
export interface Anchor {
  kind: 'listener' | 'source' | 'wall' | 'corner';
  /** For kind 'source': the id of the other sound. */
  id?: string;
  /** For kind 'wall'/'corner': which one. */
  wall?: Side;
}

export interface PlacementRequest {
  anchor: Anchor;
  /** Gap in metres from the anchor. */
  gapM?: number;
  /** Optional side relative to the listener; defaults to keeping the anchor's direction. */
  side?: Side;
  /** Optional height offset in metres relative to the anchor. */
  heightM?: number;
}

const SIDE_AZIMUTH: Record<string, number> = {
  front: 0,
  right: 90,
  back: 180,
  left: -90,
  'front-right': 45,
  'front-left': -45,
  'back-right': 135,
  'back-left': -135,
};

export interface ResolvedPlacement {
  pose: Pose;
  /** Human-readable relation, e.g. "rechts neben der Tür, 0.35 m Abstand". */
  description: string;
  /** Warnings that must be shown, never swallowed. */
  warnings: string[];
}

/**
 * Resolve a relational placement to a concrete pose.
 * Returns null when the request cannot be satisfied honestly (e.g. an anchor
 * id that does not exist) — the caller must report that instead of guessing.
 */
export function resolvePlacement(
  request: PlacementRequest,
  context: { room: RoomInfo; sources: Array<{ id: string; name: string; pose: Pose }> },
): ResolvedPlacement | null {
  const warnings: string[] = [];
  const requestedGap = request.gapM ?? 0;
  const gap = Math.max(0, Math.min(20, requestedGap));
  // A clamp that happens silently is a lie: say when a value was ignored.
  if (requestedGap > 20) {
    warnings.push(`Abstand ${requestedGap.toFixed(0)} m wurde auf 20 m begrenzt (Maximum).`);
  }
  let pose: Pose;
  let description: string;

  if (request.anchor.kind === 'listener') {
    const azimuth = request.side ? (SIDE_AZIMUTH[request.side] ?? 0) : 0;
    pose = {
      azimuth,
      elevation: request.heightM !== undefined ? clampElevation((request.heightM / 3) * 90) : 0,
      distance: Math.max(0.3, gap || 3),
    };
    description = request.side
      ? `${sideWord(request.side)}, ${pose.distance.toFixed(1)} m entfernt`
      : `${pose.distance.toFixed(1)} m entfernt`;
  } else if (request.anchor.kind === 'source') {
    const parent = context.sources.find((item) => item.id === request.anchor.id);
    if (!parent) return null;
    pose = {
      azimuth: clampAzimuth(parent.pose.azimuth + (request.side ? (SIDE_AZIMUTH[request.side] ?? 0) / 2 : 20)),
      elevation: clampElevation(parent.pose.elevation + (request.heightM ?? 0) * 12),
      distance: Math.max(0.3, Math.min(120, parent.pose.distance + gap)),
    };
    description = `${gap > 0 ? `${gap.toFixed(2)} m neben` : 'bei'} „${parent.name}", ${pose.distance.toFixed(1)} m entfernt`;
  } else if (request.anchor.kind === 'wall') {
    const wall = request.anchor.wall ?? 'front';
    const half = Math.min(context.room.widthM, context.room.depthM) / 2;
    const distance = Math.max(0.3, Math.min(120, half - gap));
    pose = {
      azimuth: SIDE_AZIMUTH[wall] ?? 0,
      elevation: request.heightM !== undefined ? clampElevation((request.heightM / context.room.heightM) * 90) : 0,
      distance,
    };
    description = `an der ${sideWord(wall)}wand, ${gap.toFixed(2)} m davor`;
    if (context.room.widthM < 2 || context.room.depthM < 2) {
      warnings.push('Raum ist sehr klein — die Wandposition liegt dicht am Hörer.');
    }
  } else {
    // corner: two walls at once
    const w = request.anchor.wall ?? 'front-right';
    const halfW = context.room.widthM / 2;
    const halfD = context.room.depthM / 2;
    const diag = Math.hypot(Math.max(0.3, halfW - gap), Math.max(0.3, halfD - gap));
    pose = {
      azimuth: SIDE_AZIMUTH[w] ?? 45,
      elevation: request.heightM !== undefined ? clampElevation((request.heightM / context.room.heightM) * 90) : 0,
      distance: Math.max(0.3, Math.min(120, diag)),
    };
    description = `in der Ecke ${sideWord(w)}, ${diag.toFixed(1)} m entfernt`;
  }

  if (pose.distance > 60) {
    warnings.push('Über 60 m wirkt die Quelle nur noch als Fläche, nicht als Punkt.');
  }
  if (Math.abs(pose.azimuth) > 150) {
    warnings.push('Hinten wird schlechter geortet — Details gehen verloren.');
  }
  return { pose, description, warnings };
}

/** Convert a pose to a short relation text for receipts and the chat. */
export function describePose(pose: Pose): string {
  const az = clampAzimuth(pose.azimuth);
  let side: Side;
  if (az >= -22.5 && az <= 22.5) side = 'front';
  else if (az > 22.5 && az < 67.5) side = 'front-right';
  else if (az >= 67.5 && az <= 112.5) side = 'right';
  else if (az > 112.5 && az < 157.5) side = 'back-right';
  else if (az >= 157.5 || az <= -157.5) side = 'back';
  else if (az > -157.5 && az < -112.5) side = 'back-left';
  else if (az >= -112.5 && az <= -67.5) side = 'left';
  else side = 'front-left';
  const height = pose.elevation > 6 ? 'über Ohrhöhe' : pose.elevation < -6 ? 'unter Ohrhöhe' : 'auf Ohrhöhe';
  return `${sideWord(side)}, ${pose.distance.toFixed(1)} m, ${height}`;
}

function sideWord(side: Side): string {
  const words: Record<Side, string> = {
    front: 'vorne',
    back: 'hinten',
    left: 'links',
    right: 'rechts',
    'front-left': 'vorne links',
    'front-right': 'vorne rechts',
    'back-left': 'hinten links',
    'back-right': 'hinten rechts',
    above: 'oben',
    below: 'unten',
  };
  return words[side] ?? side;
}

const clampAzimuth = (value: number) => Math.max(-180, Math.min(180, value));
const clampElevation = (value: number) => Math.max(-90, Math.min(90, value));
