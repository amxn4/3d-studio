/**
 * Local fallback palette when the online search is unavailable or returns
 * nothing licence-safe.
 *
 * The agent must never be forced into a paid generation just because a free
 * search API is rate-limited. These entries are synthesized in the browser by
 * the existing engine (no download, no licence question), so they are always
 * available. They are labelled as synthetic so the agent can say so honestly.
 */

export interface FallbackSound {
  /** Keywords this sound answers to. */
  match: string[];
  name: string;
  /** Synth voice to use. */
  timbre: string;
  baseFreq: number;
  /** Plausible placement, so the suggestion is usable without further input. */
  distance: number;
  gainDb: number;
  spread: number;
  /** Short note the agent can tell the user. */
  note: string;
}

export const FALLBACK_SOUNDS: FallbackSound[] = [
  { match: ['donner', 'thunder', 'gewitter'], name: 'Donner (synthetisch)', timbre: 'thunder', baseFreq: 55, distance: 9, gainDb: -6, spread: 45, note: 'synthetisch erzeugtes Rumpeln, kein Sample' },
  { match: ['regen', 'rain'], name: 'Regen (synthetisch)', timbre: 'rain', baseFreq: 850, distance: 8, gainDb: -15, spread: 80, note: 'synthetisches Regenrauschen' },
  { match: ['feuer', 'fire', 'flamme'], name: 'Feuer (synthetisch)', timbre: 'fire', baseFreq: 190, distance: 2.5, gainDb: -9, spread: 25, note: 'synthetisches Knistern' },
  { match: ['wind', 'sturm'], name: 'Wind (synthetisch)', timbre: 'wind', baseFreq: 280, distance: 10, gainDb: -18, spread: 85, note: 'synthetisches Windrauschen' },
  { match: ['wasser', 'bach', 'fluss', 'wasserfall'], name: 'Wasser (synthetisch)', timbre: 'water', baseFreq: 520, distance: 6, gainDb: -13, spread: 65, note: 'synthetisches Wasser' },
  { match: ['vogel', 'voegel', 'birds'], name: 'Vögel (synthetisch)', timbre: 'birds', baseFreq: 2100, distance: 6, gainDb: -15, spread: 60, note: 'synthetische Vogelrufe' },
  { match: ['schritt', 'schritte', 'footsteps'], name: 'Schritte (synthetisch)', timbre: 'pulse', baseFreq: 150, distance: 1.6, gainDb: -8, spread: 20, note: 'synthetische Schritte' },
  { match: ['impact', 'einschlag', 'schlag', 'knall'], name: 'Impact (synthetisch)', timbre: 'pulse', baseFreq: 85, distance: 3, gainDb: -4, spread: 30, note: 'synthetischer Einschlag' },
  { match: ['atmosph', 'ambience', 'hintergrund', 'raum'], name: 'Atmosphäre (synthetisch)', timbre: 'texture', baseFreq: 240, distance: 11, gainDb: -20, spread: 90, note: 'synthetische Fläche' },
  { match: ['stimme', 'voice', 'chor', 'choir'], name: 'Stimme (synthetisch)', timbre: 'choir', baseFreq: 220, distance: 1.2, gainDb: -5, spread: 20, note: 'synthetische Stimme, keine Sprachaufnahme' },
];

/**
 * NOTE: this palette is a last resort, not the normal path. Presenting a synth
 * voice under a name like "Feuer" promises a sound it does not deliver. The
 * agent is told to generate a real sound with ElevenLabs instead; the fallback
 * only exists so the tool can explain what it would cost rather than fail mute.
 */
export interface LibraryMatch {
  name: string;
  timbre: string;
  baseFreq: number;
  distance: number;
  gainDb: number;
  spread: number;
  note: string;
}

/** Find a synthetic stand-in for a requested sound, if one exists. */
export function findFallback(query: string): LibraryMatch | null {
  const haystack = query.toLowerCase();
  for (const entry of FALLBACK_SOUNDS) {
    if (entry.match.some((keyword) => haystack.includes(keyword))) {
      return {
        name: entry.name,
        timbre: entry.timbre,
        baseFreq: entry.baseFreq,
        distance: entry.distance,
        gainDb: entry.gainDb,
        spread: entry.spread,
        note: entry.note,
      };
    }
  }
  return null;
}
