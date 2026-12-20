/**
 * Scene blueprints: recipes a director actually uses.
 *
 * A blueprint is data, not code. Each layer names a sound, where it belongs
 * (relationally, not in coordinates), and how loud it should sit relative to the
 * others. The agent picks a blueprint and adapts it, instead of inventing twelve
 * numbers per sound and getting the balance wrong.
 *
 * Levels follow one rule that matters more than any single number: the thing the
 * listener should follow is the loudest, ambience sits well under it, and details
 * stay near the front where they can be localised.
 */

/**
 * A blueprint layer is a *plan* for a real sound. It never carries a synth voice:
 * the owner wants generated or searched audio only, so a layer without a real
 * file is a gap to fill, not something to fake with a synthesiser.
 */
export interface BlueprintLayer {
  /** What this layer is, in one or two words. */
  role: string;
  /** Search text for the free libraries, and the generation prompt fallback. */
  query: string;
  /** Suggested name in the scene. */
  name: string;
  /** Placement relative to the listener or another layer. */
  anchor: 'listener' | 'wall' | 'corner' | 'layer';
  /** Reference to another layer's role when anchor is 'layer'. */
  anchorRole?: string;
  side?: 'front' | 'back' | 'left' | 'right' | 'front-left' | 'front-right' | 'back-left' | 'back-right';
  gapM: number;
  elevation: number;
  /** Level relative to the loudest layer, in dB. */
  gainDb: number;
  spread: number;
  /** True if this layer should move (needs keyframes from the agent). */
  moving?: boolean;
  /** Where a moving layer travels: start and end azimuth, duration in seconds. */
  motion?: { fromAzimuth: number; toAzimuth: number; durationSec: number };
}

export interface Blueprint {
  id: string;
  title: string;
  /** When this blueprint fits, in the agent's words. */
  when: string;
  /** Which layer the listener should follow. */
  focusRole: string;
  room: { widthM: number; depthM: number; heightM: number };
  layers: BlueprintLayer[];
  /** Practical notes the agent should pass on. */
  notes: string[];
}

export const BLUEPRINTS: Blueprint[] = [
  {
    id: 'thunderstorm',
    title: 'Gewitter',
    when: 'Regen, Donner, Sturm, Unwetter',
    focusRole: 'donner',
    // A storm is outside: wide, but not a hall. 14x12 keeps the walls out of view.
    room: { widthM: 14, depthM: 12, heightM: 4 },
    layers: [
      { role: 'regen', query: 'rain ambience soft loop', name: 'Regen', anchor: 'wall', side: 'back-right', gapM: 2, elevation: 18, gainDb: -16, spread: 85 },
      { role: 'wind', query: 'wind gust storm ambience', name: 'Wind', anchor: 'corner', side: 'back-left', gapM: 3, elevation: 22, gainDb: -20, spread: 45 },
      { role: 'donner', query: 'thunder rumble distant', name: 'Donner', anchor: 'listener', side: 'front', gapM: 9, elevation: 15, gainDb: -2, spread: 45, moving: true, motion: { fromAzimuth: -80, toAzimuth: 80, durationSec: 6 } },
      { role: 'blitz', query: 'lightning crack impact', name: 'Blitz', anchor: 'wall', side: 'right', gapM: 4, elevation: 25, gainDb: -10, spread: 30 },
    ],
    notes: [
      'Der Donner ist das Ereignis: laut, vorne, und er zieht über den Himmel (Keyframes von links nach rechts).',
      'Regen und Wind sind Fläche, nicht Ereignis — breit, hinten, deutlich leiser.',
      'Der Blitz ist kurz und spitz; wenn er zu laut ist, maskiert er den Donner.',
    ],
  },
  {
    id: 'campfire',
    title: 'Lagerfeuer in der Nacht',
    when: 'Feuer, Grillen, ruhige Nacht, Waldlager',
    focusRole: 'feuer',
    room: { widthM: 16, depthM: 14, heightM: 4 },
    layers: [
      { role: 'feuer', query: 'campfire crackling loop', name: 'Lagerfeuer', anchor: 'listener', side: 'front', gapM: 2.2, elevation: -12, gainDb: -4, spread: 25 },
      { role: 'grillen', query: 'crickets night insects', name: 'Grillen', anchor: 'listener', side: 'back', gapM: 7, elevation: 10, gainDb: -14, spread: 80 },
      { role: 'wind', query: 'soft night wind', name: 'Nachtwind', anchor: 'wall', side: 'left', gapM: 2, elevation: 12, gainDb: -22, spread: 40 },
      { role: 'tiere', query: 'owl distant night bird', name: 'Eule', anchor: 'corner', side: 'back-left', gapM: 3, elevation: 25, gainDb: -18, spread: 20 },
    ],
    notes: [
      'Das Feuer trägt die Szene: nah, punktförmig, knisternd.',
      'Grillen und Wind sind das Bett — breit und leise, sonst klingt es nach Insektenplage.',
      'Die Eule ist ein Detail ganz hinten; sie darf nur einmal auftauchen, nicht loopen.',
    ],
  },
  {
    id: 'forest',
    title: 'Wald',
    when: 'Wald, Fluss, Vögel, Natur',
    focusRole: 'fluss',
    // A forest clearing, not a cathedral. The walls stay far enough away to read
    // as "outside" while the acoustic still has a room to work with.
    room: { widthM: 16, depthM: 14, heightM: 5 },
    layers: [
      { role: 'fluss', query: 'river stream flowing', name: 'Fluss', anchor: 'listener', side: 'front-right', gapM: 4, elevation: -10, gainDb: -6, spread: 60 },
      { role: 'voegel', query: 'forest birds ambience', name: 'Vögel', anchor: 'corner', side: 'front-left', gapM: 2, elevation: 30, gainDb: -12, spread: 70 },
      { role: 'wind', query: 'leaves rustle wind', name: 'Blätter', anchor: 'wall', side: 'left', gapM: 1, elevation: 20, gainDb: -18, spread: 50 },
      { role: 'details', query: 'twig snap forest detail', name: 'Zweig', anchor: 'corner', side: 'back-right', gapM: 4, elevation: 5, gainDb: -20, spread: 20 },
    ],
    notes: [
      'Der Fluss ist der Anker: er gibt dem Raum eine Richtung.',
      'Vögel und Blätter füllen oben und hinten, damit es nicht flach klingt.',
      'Ein einzelnes Detail (Zweig) macht den Wald glaubwürdig — aber nur einmal.',
    ],
  },
  {
    id: 'interior_room',
    title: 'Innenraum',
    when: 'Zimmer, Dialog, Büro, Wohnung',
    focusRole: 'stimme',
    room: { widthM: 8, depthM: 7, heightM: 2.8 },
    layers: [
      { role: 'stimme', query: 'quiet room tone dialogue presence', name: 'Stimme', anchor: 'listener', side: 'front', gapM: 1.2, elevation: 0, gainDb: -4, spread: 18 },
      { role: 'raum', query: 'room tone hvac hum', name: 'Raumton', anchor: 'listener', side: 'front', gapM: 3, elevation: 8, gainDb: -20, spread: 90 },
      { role: 'detail', query: 'clock tick wallpaper', name: 'Uhr', anchor: 'wall', side: 'right', gapM: 1, elevation: 10, gainDb: -24, spread: 15 },
    ],
    notes: [
      'Dialog führt: trocken, nah, schmal.',
      'Raumton ist fast unhörbar — aber ohne ihn klingt der Raum tot.',
      'Ein Detail (Uhr) gibt dem Raum Grösse; mehr als eines lenkt ab.',
    ],
  },
  {
    id: 'street',
    title: 'Strasse',
    when: 'Stadt, Verkehr, vorbeifahrende Autos',
    // The passing car is the event a listener follows; traffic is the bed under it.
    focusRole: 'vorbeifahrt',
    room: { widthM: 18, depthM: 16, heightM: 6 },
    layers: [
      { role: 'verkehr', query: 'city traffic ambience distant', name: 'Verkehr', anchor: 'listener', side: 'front', gapM: 12, elevation: 5, gainDb: -10, spread: 80 },
      { role: 'vorbeifahrt', query: 'car pass by close', name: 'Vorbeifahrt', anchor: 'listener', side: 'left', gapM: 6, elevation: 0, gainDb: -3, spread: 35, moving: true, motion: { fromAzimuth: -100, toAzimuth: 100, durationSec: 5 } },
      { role: 'schritte', query: 'footsteps pavement', name: 'Schritte', anchor: 'listener', side: 'front', gapM: 1.5, elevation: -25, gainDb: -14, spread: 20 },
      { role: 'stadt', query: 'distant city hum', name: 'Stadtgrund', anchor: 'wall', side: 'back', gapM: 2, elevation: 10, gainDb: -22, spread: 45 },
    ],
    notes: [
      'Die Vorbeifahrt ist das Ereignis: nah, laut, und sie bewegt sich (Keyframes seitlich vorbei).',
      'Verkehr ist der Teppich darunter, Stadtgrund das Fundament.',
      'Schritte gehören unten und nah — sonst klingt es wie schwebend.',
    ],
  },
];

export function findBlueprint(idOrText: string): Blueprint | undefined {
  const haystack = idOrText.toLowerCase();
  const byId = BLUEPRINTS.find((bp) => bp.id === haystack);
  if (byId) return byId;
  return BLUEPRINTS.find(
    (bp) =>
      haystack.includes(bp.title.toLowerCase()) ||
      bp.when.toLowerCase().split(/,\s*/).some((word) => haystack.includes(word)),
  );
}

/** Compact index for the tool description. */
export function blueprintIndex(): string {
  return BLUEPRINTS.map((bp) => `${bp.id} (${bp.title}) — passt bei: ${bp.when}`).join('\n');
}
