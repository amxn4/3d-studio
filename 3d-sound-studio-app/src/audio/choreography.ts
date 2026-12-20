import type { ChoreoPreset, OrbitChoreo, SpatialKeyframe } from '../types/studio';

/**
 * Generates a movement path from a choreography preset.
 *
 * 3D Sound Studio ships five presets (`orbit`, `pendel`, `spin`, `kreis`, `statisch`).
 * Instead of animating continuously in a hidden loop, each preset is sampled
 * into real keyframes here, so the result is visible and editable on the
 * timeline — the same path the engine then plays.
 */

const DURATION_SEC = 30;
const SAMPLES: Record<ChoreoPreset, number> = {
  orbit: 48,
  pendel: 40,
  spin: 24,
  kreis: 32,
  statisch: 1,
};

const clampAzimuth = (deg: number) => ((deg + 180) % 360 + 360) % 360 - 180;

export function buildChoreoPath(
  choreo: OrbitChoreo,
  base: { azimuth: number; elevation: number; distance: number },
): SpatialKeyframe[] {
  const { preset, speed, radius, amp, dip } = choreo;
  const samples = SAMPLES[preset] ?? 32;
  const distance = Math.max(0.5, Math.min(20, radius > 0 ? radius : base.distance));
  const path: SpatialKeyframe[] = [];

  for (let i = 0; i < samples; i += 1) {
    const t = Number(((i / Math.max(1, samples - 1)) * DURATION_SEC).toFixed(2));
    // Phase in cycles; speed 1 means one full cycle across the scene.
    const phase = (i / Math.max(1, samples - 1)) * Math.PI * 2 * Math.max(0.1, speed);

    switch (preset) {
      case 'orbit':
        path.push({
          t,
          azimuth: clampAzimuth(base.azimuth + (phase * 180) / Math.PI),
          elevation: base.elevation,
          distance,
        });
        break;
      case 'spin':
        // Twice around, closer in: the 8D "spin" of the reference engine.
        path.push({
          t,
          azimuth: clampAzimuth(base.azimuth + (phase * 360) / Math.PI),
          elevation: base.elevation,
          distance: Math.max(0.6, distance * 0.6),
        });
        break;
      case 'pendel':
        path.push({
          t,
          azimuth: clampAzimuth(base.azimuth + Math.sin(phase) * 40 * Math.max(0, amp)),
          elevation: base.elevation + Math.sin(phase * 2) * 8 * Math.max(0, dip),
          distance,
        });
        break;
      case 'kreis': {
        // Circle in azimuth AND elevation, so it reads as a ring around the head.
        const ringElevation = base.elevation + Math.sin(phase) * 25 * Math.max(0, amp);
        path.push({
          t,
          azimuth: clampAzimuth(base.azimuth + Math.cos(phase) * 50 * Math.max(0, amp)),
          elevation: Math.max(-80, Math.min(80, ringElevation)),
          distance,
        });
        break;
      }
      default:
        path.push({
          t,
          azimuth: base.azimuth,
          elevation: base.elevation,
          distance: base.distance,
        });
        break;
    }
  }

  return path;
}

/** Human-readable label for the panel buttons. */
export const CHOREO_LABELS: Record<ChoreoPreset, string> = {
  orbit: 'Orbit',
  pendel: 'Pendel',
  spin: 'Spin',
  kreis: 'Kreis',
  statisch: 'Statisch',
};
