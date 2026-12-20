/**
 * Shared constants for the ORBE geometric acoustics port.
 *
 * Units: metres, seconds, Hz. Absorption values are ENERGY absorption
 * coefficients (0 = perfect mirror, 1 = fully absorbing), not pressure ratios.
 *
 * IMPORTANT: every material table below is a hand-tuned assumption taken from
 * the original ORBE engine. None of it is measured material data.
 */

/** Speed of sound used by the ported engine (m/s). Original value, unchanged. */
export const SPEED_OF_SOUND = 343;

/**
 * Octave-band energy absorption for 125, 250, 500, 1000, 2000, 4000 Hz.
 * Assumed builds, not laboratory samples.
 */
export const MATERIAL_BANDS = {
  masonry: [0.03, 0.03, 0.05, 0.06, 0.08, 0.1],
  plaster: [0.12, 0.12, 0.1, 0.09, 0.08, 0.07],
  wood: [0.2, 0.2, 0.15, 0.12, 0.11, 0.1],
  curtain: [0.2, 0.2, 0.35, 0.55, 0.65, 0.75],
  ground: [0.08, 0.08, 0.12, 0.16, 0.22, 0.28],
  glass: [0.15, 0.08, 0.05, 0.04, 0.04, 0.05],
};

/** Six-band table collapsed to three bands (low/mid/high), as in the original. */
export const MATERIALS = Object.fromEntries(
  Object.entries(MATERIAL_BANDS).map(([key, b]) => [
    key,
    [(b[0] + b[1]) * 0.5, (b[2] + b[3]) * 0.5, (b[4] + b[5]) * 0.5],
  ]),
);

/** Approximate specular fraction per material. Illustrative, not measured. */
export const SCATTERING = {
  masonry: 0.18,
  plaster: 0.27,
  wood: 0.36,
  curtain: 0.72,
  ground: 0.38,
  glass: 0.12,
};

/**
 * Edge-diffraction material model from game_edge_diffraction.js:
 * a corner lowpass frequency plus a fixed amplitude factor per material.
 */
export const EDGE_MATERIALS = {
  masonry: { hz: 550, gain: 0.12 },
  plaster: { hz: 1150, gain: 0.28 },
  wood: { hz: 1600, gain: 0.36 },
  glass: { hz: 1300, gain: 0.3 },
  curtain: { hz: 3600, gain: 0.5 },
  ground: { hz: 600, gain: 0.12 },
};

/**
 * Room absorption per surface class (wall/floor/ceiling), three bands.
 * From game_room_physics.js. RT60 values derived from these are ESTIMATES.
 */
export const ROOM_ABSORPTION = {
  studio: { wall: [0.2, 0.55, 0.75], floor: [0.08, 0.35, 0.65], ceiling: [0.3, 0.65, 0.85] },
  room: { wall: [0.1, 0.18, 0.28], floor: [0.05, 0.25, 0.55], ceiling: [0.08, 0.15, 0.3] },
  hall: { wall: [0.04, 0.06, 0.1], floor: [0.03, 0.04, 0.08], ceiling: [0.05, 0.08, 0.12] },
  furnished: { wall: [0.12, 0.22, 0.34], floor: [0.08, 0.27, 0.52], ceiling: [0.1, 0.25, 0.41] },
};

/** Half the assumed interaural distance (m). Total ear spacing 0.175 m. */
export const EAR_HALF_SPACING = 0.0875;

/** Hard cap on the diffuse late-reverb send gain (linear). */
export const LATE_SEND_MAX = 0.18;

/** Hard cap on the portal coupling term (linear). */
export const PORTAL_COUPLING_MAX = 0.6;
