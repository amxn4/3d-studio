/**
 * Farbe und Klangfarbe aus dem Namen ableiten.
 *
 * Eine Kugel soll zeigen, was sie ist: Feuer orange, Regen blau, Donner weiss.
 * Vorher wurden Farben reihum aus einer Palette vergeben, deshalb war jede neue
 * Kugel zufällig eingefärbt und man konnte sie im Raum nicht wiedererkennen.
 */
import type { SynthTimbre } from '../types/studio';

interface SoundProfile {
  /** Keywords that identify this kind of sound (lowercase, German + English). */
  match: string[];
  color: string;
  timbre: SynthTimbre;
  /** Suggested base frequency for the synth voice, Hz. */
  baseFreq: number;
  /** Typical distance in metres, so a suggestion is plausible. */
  distance: number;
  /** Typical level in dB. */
  gainDb: number;
  /** Typical width, 0..100. */
  spread: number;
}

/**
 * Ordered: the first match wins, so specific words come before generic ones.
 * Colours are chosen to be recognisable on the dark stage.
 */
const PROFILES: SoundProfile[] = [
  {
    match: ['blitz', 'lightning', 'einschlag schlag'],
    color: '#fef08a',
    timbre: 'thunder',
    baseFreq: 240,
    distance: 8,
    gainDb: -10,
    spread: 30,
  },
  {
    match: ['donner', 'thunder', 'gewitter', 'rumble', 'grollen'],
    color: '#e2e8f0',
    timbre: 'thunder',
    baseFreq: 60,
    distance: 12,
    gainDb: -8,
    spread: 55,
  },
  {
    match: ['feuer', 'fire', 'flamme', 'flame', 'lagerfeuer', 'kamin', 'campfire'],
    color: '#f97316',
    timbre: 'fire',
    baseFreq: 180,
    distance: 2.5,
    gainDb: -9,
    spread: 25,
  },
  {
    match: ['regen', 'rain', 'niesel', 'drizzle', 'schauer', 'tropfen'],
    color: '#3b82f6',
    timbre: 'rain',
    baseFreq: 900,
    distance: 8,
    gainDb: -16,
    spread: 80,
  },
  {
    match: ['wind', 'sturm', 'breeze', 'gust'],
    color: '#67e8f9',
    timbre: 'wind',
    baseFreq: 300,
    distance: 10,
    gainDb: -18,
    spread: 85,
  },
  {
    match: ['vogel', 'bird', 'voegel', 'zwitscher', 'chirp', 'eule', 'owl', 'kauz', 'fink', 'amsel'],
    color: '#34d399',
    timbre: 'birds',
    baseFreq: 2200,
    distance: 6,
    gainDb: -15,
    spread: 60,
  },
  {
    match: ['grille', 'grillen', 'cricket', 'zikade', 'cicada', 'insekt', 'insect', 'muecke', 'mosquito', 'biene', 'bee'],
    color: '#a3e635',
    timbre: 'pulse',
    baseFreq: 3400,
    distance: 6,
    gainDb: -16,
    spread: 75,
  },
  {
    match: ['gebuesch', 'gebüsch', 'busch', 'bush', 'hecke', 'strauch', 'blaetter', 'blätter', 'leaf', 'leaves', 'wald', 'forest', 'baum', 'tree', 'wild'],
    color: '#16a34a',
    timbre: 'texture',
    baseFreq: 700,
    distance: 5,
    gainDb: -17,
    spread: 80,
  },
  {
    match: ['bach', 'fluss', 'stream', 'river', 'wasser', 'water', 'quelle', 'wasserfall', 'waterfall', 'meer', 'ocean', 'welle', 'wave', 'see', 'lake', 'tropfen', 'drop'],
    color: '#0ea5e9',
    timbre: 'water',
    baseFreq: 520,
    distance: 6,
    gainDb: -13,
    spread: 65,
  },
  {
    match: ['frosch', 'frog', 'kröte', 'kroete', 'unke'],
    color: '#84cc16',
    timbre: 'pulse',
    baseFreq: 420,
    distance: 4,
    gainDb: -16,
    spread: 45,
  },
  {
    match: ['wolf', 'hund', 'dog', 'heul', 'howl', 'fuchs', 'fox', 'hirsch', 'deer', 'tier', 'animal', 'wildschwein', 'boar'],
    color: '#b45309',
    timbre: 'choir',
    baseFreq: 320,
    distance: 12,
    gainDb: -16,
    spread: 35,
  },
  {
    match: ['stimme', 'voice', 'dialog', 'sprech', 'speech', 'gesang', 'vocal'],
    color: '#c084fc',
    timbre: 'choir',
    baseFreq: 220,
    distance: 1.2,
    gainDb: -5,
    spread: 20,
  },
  {
    match: ['schritt', 'footstep', 'gehen', 'tritt', 'step'],
    color: '#a78bfa',
    timbre: 'pulse',
    baseFreq: 160,
    distance: 1.5,
    gainDb: -8,
    spread: 25,
  },
  {
    match: ['verkehr', 'traffic', 'stadtgrund', 'stadt', 'city', 'strasse', 'strasse', 'road', 'vorbeifahrt', 'passby', 'pass by'],
    color: '#facc15',
    timbre: 'texture',
    baseFreq: 140,
    distance: 10,
    gainDb: -14,
    spread: 70,
  },
  {
    match: ['uhr', 'clock', 'ticken', 'tick', 'timer', 'wecker', 'alarm'],
    color: '#d4d4d8',
    timbre: 'pulse',
    baseFreq: 1200,
    distance: 2.5,
    gainDb: -22,
    spread: 15,
  },
  {
    match: ['zweig', 'twig', 'ast', 'branch', 'knack', 'snap', 'holz', 'wood'],
    color: '#92400e',
    timbre: 'pulse',
    baseFreq: 260,
    distance: 5,
    gainDb: -18,
    spread: 20,
  },
  {
    match: ['auto', 'car', 'fahrzeug', 'motor', 'engine', 'zug', 'train'],
    color: '#facc15',
    timbre: 'texture',
    baseFreq: 120,
    distance: 9,
    gainDb: -12,
    spread: 45,
  },
  {
    match: ['impact', 'einschlag', 'schlag', 'hit', 'crash', 'explosion', 'knall'],
    color: '#ef4444',
    timbre: 'pulse',
    baseFreq: 90,
    distance: 3,
    gainDb: -4,
    spread: 30,
  },
  {
    match: ['musik', 'music', 'melodie', 'pad', 'flaeche', 'drone'],
    color: '#818cf8',
    timbre: 'pad',
    baseFreq: 330,
    distance: 5,
    gainDb: -12,
    spread: 65,
  },
  {
    match: ['atmosph', 'ambience', 'ambiente', 'raum', 'room', 'hintergrund'],
    color: '#94a3b8',
    timbre: 'texture',
    baseFreq: 240,
    distance: 11,
    gainDb: -20,
    spread: 90,
  },
];

/** Fallback for anything we do not recognise. */
const DEFAULT_PROFILE: Omit<SoundProfile, 'match'> = {
  color: '#38bdf8',
  timbre: 'texture',
  baseFreq: 300,
  distance: 5,
  gainDb: -12,
  spread: 50,
};

export interface SoundSuggestion {
  color: string;
  timbre: SynthTimbre;
  baseFreq: number;
  distance: number;
  gainDb: number;
  spread: number;
  /** true when a known sound family was recognised. */
  recognised: boolean;
}

/**
 * Lowercase and fold umlauts, so "Vögel" matches the same family as "Vogel".
 * German sound names arrive with umlauts from the user; keyword lists use both
 * spellings, but folding removes the whole class of miss.
 */
function fold(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

/** Look up colour and sensible defaults from a sound name. */
export function suggestForName(name: string): SoundSuggestion {
  const haystack = fold(name);
  for (const profile of PROFILES) {
    if (profile.match.some((keyword) => haystack.includes(fold(keyword)))) {
      return {
        color: profile.color,
        timbre: profile.timbre,
        baseFreq: profile.baseFreq,
        distance: profile.distance,
        gainDb: profile.gainDb,
        spread: profile.spread,
        recognised: true,
      };
    }
  }
  return { ...DEFAULT_PROFILE, recognised: false };
}

/** Colour for a known sound family, or the palette fallback. */
export function colorForName(name: string, fallback: string): string {
  const suggestion = suggestForName(name);
  return suggestion.recognised ? suggestion.color : fallback;
}

/**
 * Pick a colour that differs from the colours already in use.
 *
 * Two cases matter:
 *  - A known family colour is used as-is the first time. If the SAME family is
 *    requested again (three street layers all belong to "traffic"), a lighter or
 *    darker shade of that family is used, so they stay related but distinguishable.
 *  - An unknown name takes a free colour from the pool, never a silent blue.
 */
export function colorAvoiding(name: string, used: string[]): string {
  const taken = new Set(used.map((c) => c.toLowerCase()));
  const suggestion = suggestForName(name);
  const base = suggestion.recognised ? suggestion.color : null;

  if (base && !taken.has(base.toLowerCase())) return base;

  if (base) {
    // Same family already present: walk a shade ladder derived from the base.
    const shades = shadeLadder(base);
    for (const shade of shades) {
      if (!taken.has(shade.toLowerCase())) return shade;
    }
  }

  const pool = ['#f97316', '#a3e635', '#0ea5e9', '#34d399', '#facc15', '#c084fc', '#f472b6', '#a78bfa', '#67e8f9', '#94a3b8', '#fb7185', '#4ade80'];
  const free = pool.find((c) => !taken.has(c.toLowerCase()));
  return free ?? pool[used.length % pool.length];
}

/** Mix a colour towards white and black to get distinguishable shades. */
function shadeLadder(hex: string): string[] {
  const base = parseHex(hex);
  if (!base) return [];
  const steps = [0.35, -0.3, 0.6, -0.5, 0.8];
  return steps.map((amount) => toHex(mix(base, amount)));
}

function parseHex(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return null;
  const n = Number.parseInt(clean, 16);
  if (!Number.isFinite(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
}

function mix(rgb: [number, number, number], amount: number): [number, number, number] {
  // amount > 0 lightens towards white, amount < 0 darkens towards black.
  const target = amount > 0 ? 255 : 0;
  const t = Math.abs(amount);
  return [rgb[0] + (target - rgb[0]) * t, rgb[1] + (target - rgb[1]) * t, rgb[2] + (target - rgb[2]) * t];
}
