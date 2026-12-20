import type {
  PromptVariant,
  RoomAcoustics,
  SceneEnvironmentId,
  SoundLibraryItem,
  SpatialEmitter,
  SynthTimbre,
  TimelineTrack,
} from '../types/studio';
import { generateCharacterPortraitUrl } from '../utils/characterAvatars';
import { INITIAL_ACOUSTICS, INITIAL_EMITTERS, INITIAL_TIMELINE_TRACKS } from './presets';

export const SCENE_META: Record<
  SceneEnvironmentId,
  { label: string; badge: string; hint: string; bg: string }
> = {
  studio: {
    label: 'Studio',
    badge: '3D Sound Studio',
    hint: 'Akustischer Referenzraum',
    bg: '#090d13',
  },
  forest: {
    label: 'Wald',
    badge: 'Wald · Fluss & Kronen',
    hint: 'Spiegelnder Fluss, Kiefern & Baumkronen',
    bg: '#071216',
  },
  ocean: {
    label: 'Küste',
    badge: 'Küste · Brandung & Klippe',
    hint: 'Reflektierendes Meer, Wellen & Möwen',
    bg: '#07111a',
  },
  rain: {
    label: 'Regen',
    badge: 'Regennacht · Asphalt',
    hint: 'Nasse Reflexionen, Tropfen & Donner',
    bg: '#080b14',
  },
  cave: {
    label: 'Höhle',
    badge: 'Kristallhöhle · Echo',
    hint: 'Unterirdischer See, Tropfen & Hall',
    bg: '#080912',
  },
};

/**
 * The library is intentionally empty.
 *
 * It used to hold synthesised placeholder entries: names like "Gebirgsfluss
 * Strömung" that played a generic synth voice, not the sound they promised.
 * That made a search look successful while the audio was wrong. Real material
 * now comes from the free search (Openverse/Wikimedia/Archive) or from an
 * explicit, paid ElevenLabs generation — nothing pretends.
 */
export const SOUND_LIBRARY_ITEMS: SoundLibraryItem[] = [];


function makeBars(seed: number, count = 46): number[] {
  let x = seed * 7919 + 37;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    const r = (x % 1000) / 1000;
    const env = Math.pow(Math.sin((i / count) * Math.PI), 0.52);
    out.push(Math.max(8, Math.round((0.18 + r * 0.82) * env * 100)));
  }
  return out;
}

export function detectSceneFromPrompt(prompt: string): SceneEnvironmentId | null {
  const q = prompt.toLowerCase();
  const wantsBuild = /bau|erstell|generier|mach.*szene|szenerie|welt|landschaft|umgebung|scene|build|create|world|set/.test(
    q,
  );
  if (/wald|forst|forest|baum|bäume|fluss|bach|dschungel|wiese|lichtung/.test(q) && (wantsBuild || q.split(/\s+/).length >= 3)) {
    return 'forest';
  }
  if (/meer|ozean|strand|küste|ocean|sea|beach|wave|wellen/.test(q) && wantsBuild) {
    return 'ocean';
  }
  if (/regen|gewitter|stadt|straße|nacht|rain|storm|city/.test(q) && wantsBuild) {
    return 'rain';
  }
  if (/höhle|tunnel|kristall|cave|dungeon|grotto/.test(q) && wantsBuild) {
    return 'cave';
  }
  if (/studio|reset.*bühne|leer/.test(q) && wantsBuild) {
    return 'studio';
  }
  return null;
}

export function generatePromptVariants(prompt: string): PromptVariant[] {
  const q = prompt.toLowerCase();

  type ProfileSpec = {
    timbre: SynthTimbre;
    color: string;
    variants: Array<{ name: string; desc: string; freq: number; dur: number }>;
  };

  let spec: ProfileSpec;

  if (/vogel|vögel|gezwitscher|zwitscher|bird|sing|spatz|drossel|eule/.test(q)) {
    spec = {
      timbre: 'birds',
      color: '#34d399',
      variants: [
        { name: 'Rotkehlchen Morgen-Triller', desc: 'Feiner melodischer Kronen-Ruf', freq: 2150, dur: 4.2 },
        { name: 'Singdrossel Wald-Chor', desc: 'Mehrstimmiges Zwitschern im Baum', freq: 1840, dur: 5.8 },
        { name: 'Helles Spatzen-Zwitschern', desc: 'Lebhafte schnelle Doppel-Rufe', freq: 2680, dur: 3.6 },
        { name: 'Ferne Waldkauz & Amsel', desc: 'Tiefe resonante Kronen-Atmosphäre', freq: 1420, dur: 6.0 },
      ],
    };
  } else if (/fluss|bach|wasser|strömung|plätscher|river|stream|water|welle|meer/.test(q)) {
    spec = {
      timbre: 'water',
      color: '#22d3ee',
      variants: [
        { name: 'Klarer Gebirgsbach', desc: 'Lebhaftes Plätschern über Steinen', freq: 520, dur: 6.0 },
        { name: 'Ruhiger Waldfluss', desc: 'Tiefe breite Strömung im Tal', freq: 340, dur: 8.0 },
        { name: 'Steinschwall & Gischt', desc: 'Sprudelnde Wirbel am Ufer', freq: 740, dur: 5.4 },
        { name: 'Unterströmung Nahfeld', desc: 'Warme binaurale Wasser-Textur', freq: 410, dur: 7.2 },
      ],
    };
  } else if (/regen|rain|tropfen|schauer|nass/.test(q)) {
    spec = {
      timbre: 'rain',
      color: '#38bdf8',
      variants: [
        { name: 'Sanfter Waldregen', desc: 'Feiner Sprühregen auf Blättern', freq: 1650, dur: 6.5 },
        { name: 'Starker Platzregen', desc: 'Dichte rauschende Tropfenwand', freq: 2100, dur: 7.0 },
        { name: 'Pfützen & Dachtropfen', desc: 'Kristalline Einzeltropfen im Raum', freq: 1220, dur: 5.0 },
        { name: 'Gewitter-Regenschauer', desc: 'Kräftiges Rauschen mit Tiefe', freq: 980, dur: 8.0 },
      ],
    };
  } else if (/wind|sturm|blätter|raschel|breeze|brise|luft/.test(q)) {
    spec = {
      timbre: 'wind',
      color: '#4ade80',
      variants: [
        { name: 'Kronen-Windböe', desc: 'Weich anschwellender Baumwipfel-Wind', freq: 420, dur: 6.4 },
        { name: 'Blätterrascheln Nah', desc: 'Feine hochfrequente Laubbewegung', freq: 780, dur: 5.2 },
        { name: 'Tiefer Talwind', desc: 'Atmosphärischer Durchzug im Dickicht', freq: 280, dur: 8.0 },
        { name: 'Kalte Höhenbrise', desc: 'Pfeifender Windstoß von oben', freq: 610, dur: 5.8 },
      ],
    };
  } else if (/feuer|kamin|knister|glut|fire|camp/.test(q)) {
    spec = {
      timbre: 'fire',
      color: '#f59e0b',
      variants: [
        { name: 'Lagerfeuer Knistern', desc: 'Warmes Holzknacken mit Funken', freq: 220, dur: 6.0 },
        { name: 'Ruhige Glutwärme', desc: 'Tiefer Flammenschimmer im Kreis', freq: 150, dur: 7.5 },
        { name: 'Trockenes Reisigfeuer', desc: 'Schnelle knackende Funken', freq: 340, dur: 4.8 },
        { name: 'Kaminfeuer Raumklang', desc: 'Sattes räumliches Knistern', freq: 190, dur: 8.0 },
      ],
    };
  } else if (/donner|gewitter|blitz|thunder|explosion|knall|impact/.test(q)) {
    spec = {
      timbre: 'thunder',
      color: '#c084fc',
      variants: [
        { name: 'Rollender Ferndonner', desc: 'Tiefes Grollen durch die Wolken', freq: 55, dur: 6.2 },
        { name: 'Naher Blitz-Donnerschlag', desc: 'Knallender Einschlag mit Nachhall', freq: 72, dur: 4.6 },
        { name: 'Sub-Gewitterfront', desc: 'Massiver Bassdruck am Horizont', freq: 44, dur: 7.4 },
        { name: 'Tal-Echo Donner', desc: 'Mehrfach reflektiertes Grollen', freq: 62, dur: 6.8 },
      ],
    };
  } else if (/stimme|person|character|sarah|alex|liam|chor|vocal/.test(q)) {
    spec = {
      timbre: 'choir',
      color: '#f472b6',
      variants: [
        { name: 'Warme Nahfeld-Stimme', desc: 'Präsente Stimmresonanz im Raum', freq: 260, dur: 5.0 },
        { name: 'Ätherischer Raum-Chor', desc: 'Weit gestaffelte Harmonien', freq: 310, dur: 6.5 },
        { name: 'Flüsternde Raumpräsenz', desc: 'Intime binaurale Kopf-Distanz', freq: 220, dur: 4.8 },
        { name: 'Tiefer Erzähler-Ton', desc: 'Sonore Fundament-Projektion', freq: 165, dur: 6.0 },
      ],
    };
  } else {
    const label = prompt.trim().slice(0, 22) || 'Spatial Texture';
    spec = {
      timbre: 'pad',
      color: '#38bdf8',
      variants: [
        { name: `${label} · Klar`, desc: 'Fokussierte räumliche Textur', freq: 240, dur: 5.5 },
        { name: `${label} · Breit`, desc: 'Großes binaurales Klangfeld', freq: 196, dur: 6.8 },
        { name: `${label} · Impuls`, desc: 'Rhythmisch bewegte Quelle', freq: 330, dur: 4.8 },
        { name: `${label} · Tief`, desc: 'Satter Sub- und Raumanteil', freq: 124, dur: 7.4 },
      ],
    };
  }

  const baseSeed = Math.max(1, prompt.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 7));
  return spec.variants.map((v, idx) => ({
    n: idx + 1,
    name: v.name,
    description: v.desc,
    dur: `${v.dur.toFixed(1)}s`,
    durationSec: v.dur,
    bars: makeBars(baseSeed + idx * 17),
    timbre: spec.timbre,
    baseFreq: v.freq,
    color: spec.color,
    seed: baseSeed + idx * 13,
  }));
}

export function buildScenePreset(sceneId: SceneEnvironmentId): {
  emitters: SpatialEmitter[];
  acoustics: RoomAcoustics;
  tracks: TimelineTrack[];
} {
  if (sceneId === 'studio') {
    return {
      emitters: INITIAL_EMITTERS,
      acoustics: INITIAL_ACOUSTICS,
      tracks: INITIAL_TIMELINE_TRACKS,
    };
  }

  if (sceneId === 'forest') {
    const emitters: SpatialEmitter[] = [
      {
        id: 'forest-river-main',
        groupId: 'grp-ambience',
        kind: 'sound',
        name: 'Fluss Strömung (Nah)',
        badge: 'BNR/HRTF',
        color: '#22d3ee',
        azimuth: 28,
        elevation: -12,
        distance: 3.4,
        gainDb: -2.2,
        spread: 74,
        motion: 'static',
        motionSpeed: 0.25,
        muted: false,
        solo: false,
        timbre: 'water',
        baseFreq: 460,
        seed: 21,
      },
      {
        id: 'forest-river-upstream',
        groupId: 'grp-ambience',
        kind: 'sound',
        name: 'Fluss-Schnellen (Ufer)',
        badge: 'BNR/HRTF',
        color: '#06b6d4',
        azimuth: -136,
        elevation: -10,
        distance: 5.2,
        gainDb: -4.5,
        spread: 64,
        motion: 'static',
        motionSpeed: 0.2,
        muted: false,
        solo: false,
        timbre: 'water',
        baseFreq: 620,
        seed: 22,
      },
      {
        id: 'forest-birds-canopy',
        groupId: 'grp-ambience',
        kind: 'sound',
        name: 'Vögel · Baumkrone Rechts',
        badge: 'OBJ',
        color: '#34d399',
        azimuth: 54,
        elevation: 36,
        distance: 4.8,
        gainDb: -3.2,
        spread: 42,
        motion: 'pendulum',
        motionSpeed: 0.35,
        muted: false,
        solo: false,
        timbre: 'birds',
        baseFreq: 2180,
        seed: 23,
      },
      {
        id: 'forest-birds-pine',
        groupId: 'grp-fx',
        kind: 'sound',
        name: 'Singvogel · Tannenwipfel',
        badge: 'OBJ',
        color: '#4ade80',
        azimuth: -56,
        elevation: 32,
        distance: 4.9,
        gainDb: -4.0,
        spread: 36,
        motion: 'pendulum',
        motionSpeed: 0.42,
        muted: false,
        solo: false,
        timbre: 'birds',
        baseFreq: 2560,
        seed: 24,
      },
      {
        id: 'forest-wind-gust',
        groupId: 'grp-dynamic',
        kind: 'sound',
        name: 'Waldwind in Wipfeln',
        badge: 'BNR/HRTF',
        color: '#38bdf8',
        azimuth: -14,
        elevation: 28,
        distance: 6.8,
        gainDb: -4.8,
        spread: 88,
        motion: 'orbit',
        motionSpeed: 0.28,
        muted: false,
        solo: false,
        timbre: 'wind',
        baseFreq: 390,
        seed: 25,
      },
      {
        id: 'forest-leaves-brush',
        groupId: 'grp-fx',
        kind: 'sound',
        name: 'Blätterrascheln Unterholz',
        badge: 'BNR/HRTF',
        color: '#a3e635',
        azimuth: -92,
        elevation: -6,
        distance: 3.3,
        gainDb: -5.4,
        spread: 52,
        motion: 'static',
        motionSpeed: 0.3,
        muted: false,
        solo: false,
        timbre: 'wind',
        baseFreq: 740,
        seed: 26,
      },
      {
        id: 'forest-char-sarah',
        groupId: 'grp-characters',
        kind: 'character',
        name: 'Sarah',
        role: 'Waldlichtung',
        avatarUrl: generateCharacterPortraitUrl(0, '#f472b6', 'sarah'),
        badge: 'BNR/HRTF',
        color: '#f472b6',
        azimuth: -18,
        elevation: 2,
        distance: 2.5,
        gainDb: -2.0,
        spread: 24,
        motion: 'static',
        motionSpeed: 0.2,
        muted: false,
        solo: false,
        timbre: 'choir',
        baseFreq: 293.66,
        seed: 10,
      },
    ];

    return {
      emitters,
      acoustics: {
        ...INITIAL_ACOUSTICS,
        roomSize: 0.82,
        reverbSize: 82,
        reverbTime: 0.62,
        absorption: 'Offen',
        airAbsorption: 42,
      },
      tracks: [
        {
          ...INITIAL_TIMELINE_TRACKS[0],
          name: 'Fluss & Natur',
          color: '#22d3ee',
          regions: [
            { from: 0, to: 21, label: 'Fluss Strömung' },
            { from: 22, to: 30, label: 'Waldwind' },
          ],
        },
        {
          ...INITIAL_TIMELINE_TRACKS[1],
          name: 'Vögel & Laub',
          color: '#34d399',
          regions: [
            { from: 1.5, to: 12.5, label: 'Rotkehlchen Chor' },
            { from: 15.0, to: 27.5, label: 'Tannenwipfel Ruf' },
          ],
        },
        {
          ...INITIAL_TIMELINE_TRACKS[2],
          name: 'Lichtung / Vox',
          color: '#f472b6',
          regions: [{ from: 4.5, to: 20.5, label: 'Sarah Lichtung' }],
        },
      ],
    };
  }

  if (sceneId === 'ocean') {
    return {
      emitters: [
        {
          id: 'ocean-surf',
          groupId: 'grp-ambience',
          kind: 'sound',
          name: 'Meeresbrandung Ufer',
          badge: 'BNR/HRTF',
          color: '#22d3ee',
          azimuth: 0,
          elevation: -14,
          distance: 4.4,
          gainDb: -2.0,
          spread: 90,
          motion: 'pendulum',
          motionSpeed: 0.22,
          muted: false,
          solo: false,
          timbre: 'water',
          baseFreq: 310,
          seed: 31,
        },
        {
          id: 'ocean-gulls',
          groupId: 'grp-fx',
          kind: 'sound',
          name: 'Möwen über Klippe',
          badge: 'OBJ',
          color: '#38bdf8',
          azimuth: 62,
          elevation: 38,
          distance: 6.2,
          gainDb: -4.2,
          spread: 45,
          motion: 'orbit',
          motionSpeed: 0.4,
          muted: false,
          solo: false,
          timbre: 'birds',
          baseFreq: 1940,
          seed: 32,
        },
        {
          id: 'ocean-wind',
          groupId: 'grp-dynamic',
          kind: 'sound',
          name: 'Küstenwind',
          badge: 'BNR/HRTF',
          color: '#34d399',
          azimuth: -80,
          elevation: 18,
          distance: 7.0,
          gainDb: -4.6,
          spread: 82,
          motion: 'orbit',
          motionSpeed: 0.3,
          muted: false,
          solo: false,
          timbre: 'wind',
          baseFreq: 350,
          seed: 33,
        },
      ],
      acoustics: {
        ...INITIAL_ACOUSTICS,
        roomSize: 0.9,
        reverbSize: 90,
        reverbTime: 0.52,
        absorption: 'Offen',
      },
      tracks: [
        {
          ...INITIAL_TIMELINE_TRACKS[0],
          name: 'Brandung & Meer',
          regions: [{ from: 0, to: 30, label: 'Meeresbrandung' }],
        },
        {
          ...INITIAL_TIMELINE_TRACKS[1],
          name: 'Möwen & Böen',
          regions: [{ from: 3, to: 24, label: 'Möwen & Wind' }],
        },
        INITIAL_TIMELINE_TRACKS[2],
      ],
    };
  }

  if (sceneId === 'rain') {
    return {
      emitters: [
        {
          id: 'rain-downpour',
          groupId: 'grp-ambience',
          kind: 'sound',
          name: 'Regen auf Asphalt',
          badge: 'BNR/HRTF',
          color: '#38bdf8',
          azimuth: 15,
          elevation: 6,
          distance: 3.6,
          gainDb: -2.4,
          spread: 88,
          motion: 'static',
          motionSpeed: 0.25,
          muted: false,
          solo: false,
          timbre: 'rain',
          baseFreq: 1680,
          seed: 41,
        },
        {
          id: 'rain-thunder',
          groupId: 'grp-fx',
          kind: 'sound',
          name: 'Donnergrollen Nacht',
          badge: 'OBJ',
          color: '#c084fc',
          azimuth: 120,
          elevation: 36,
          distance: 11.5,
          gainDb: -3.0,
          spread: 92,
          motion: 'orbit',
          motionSpeed: 0.18,
          muted: false,
          solo: false,
          timbre: 'thunder',
          baseFreq: 54,
          seed: 42,
        },
        {
          id: 'rain-car',
          groupId: 'grp-dynamic',
          kind: 'sound',
          name: 'Nasse Straße Passby',
          badge: 'OBJ',
          color: '#818cf8',
          azimuth: -105,
          elevation: -4,
          distance: 6.4,
          gainDb: -4.0,
          spread: 32,
          motion: 'figure8',
          motionSpeed: 0.58,
          muted: false,
          solo: false,
          timbre: 'pad',
          baseFreq: 118,
          seed: 43,
        },
      ],
      acoustics: {
        ...INITIAL_ACOUSTICS,
        roomSize: 0.68,
        reverbSize: 68,
        reverbTime: 0.64,
        absorption: 'Rigid',
      },
      tracks: [
        {
          ...INITIAL_TIMELINE_TRACKS[0],
          name: 'Regen & Pfützen',
          regions: [{ from: 0, to: 30, label: 'Regenwand' }],
        },
        {
          ...INITIAL_TIMELINE_TRACKS[1],
          name: 'Donner & Verkehr',
          regions: [
            { from: 2, to: 14, label: 'Donnerschlag' },
            { from: 17, to: 28, label: 'Straßen-Passby' },
          ],
        },
        INITIAL_TIMELINE_TRACKS[2],
      ],
    };
  }

  // cave
  return {
    emitters: [
      {
        id: 'cave-pool',
        groupId: 'grp-ambience',
        kind: 'sound',
        name: 'Tropfstein-See',
        badge: 'BNR/HRTF',
        color: '#22d3ee',
        azimuth: 20,
        elevation: -14,
        distance: 4.1,
        gainDb: -3.0,
        spread: 70,
        motion: 'static',
        motionSpeed: 0.2,
        muted: false,
        solo: false,
        timbre: 'water',
        baseFreq: 860,
        seed: 51,
      },
      {
        id: 'cave-crystal',
        groupId: 'grp-fx',
        kind: 'sound',
        name: 'Kristall-Resonanz',
        badge: 'OBJ',
        color: '#c084fc',
        azimuth: -48,
        elevation: 18,
        distance: 4.6,
        gainDb: -3.5,
        spread: 48,
        motion: 'orbit',
        motionSpeed: 0.25,
        muted: false,
        solo: false,
        timbre: 'arp',
        baseFreq: 659.25,
        seed: 52,
      },
      {
        id: 'cave-sub',
        groupId: 'grp-dynamic',
        kind: 'sound',
        name: 'Tiefer Höhlenhall',
        badge: 'BNR/HRTF',
        color: '#818cf8',
        azimuth: 150,
        elevation: 8,
        distance: 9.0,
        gainDb: -4.2,
        spread: 95,
        motion: 'static',
        motionSpeed: 0.2,
        muted: false,
        solo: false,
        timbre: 'sub',
        baseFreq: 48,
        seed: 53,
      },
    ],
    acoustics: {
      ...INITIAL_ACOUSTICS,
      roomSize: 0.94,
      reverbSize: 94,
      reverbTime: 0.88,
      absorption: 'Rigid',
    },
    tracks: [
      {
        ...INITIAL_TIMELINE_TRACKS[0],
        name: 'Höhlen-Echo',
        regions: [{ from: 0, to: 30, label: 'Höhlenhall' }],
      },
      {
        ...INITIAL_TIMELINE_TRACKS[1],
        name: 'Kristalle & Tropfen',
        regions: [{ from: 4, to: 26, label: 'Kristall-Resonanz' }],
      },
      INITIAL_TIMELINE_TRACKS[2],
    ],
  };
}
