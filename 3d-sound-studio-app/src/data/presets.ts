import type { EmitterGroup, RoomAcoustics, SpatialEmitter, TimelineTrack } from '../types/studio';
import { generateCharacterPortraitUrl } from '../utils/characterAvatars';

export const INITIAL_GROUPS: EmitterGroup[] = [
  { id: 'grp-ambience', name: 'Background Ambience', open: true, color: '#38bdf8' },
  { id: 'grp-characters', name: 'Characters', open: true, color: '#f472b6' },
  { id: 'grp-fx', name: 'Hero FX', open: false, color: '#c084fc' },
  { id: 'grp-dynamic', name: 'Dynamic Emitters', open: false, color: '#34d399' },
];

/**
 * The studio starts EMPTY.
 *
 * It used to ship eleven emitters whose names promised sounds ("Rain Loop",
 * "Wind Rustle") but which had no audio file — they played a synthesiser, so the
 * owner heard synthetic tones no matter what the agent did. An empty scene is
 * honest: every sound that appears was either searched or generated.
 */
export const INITIAL_EMITTERS: SpatialEmitter[] = [];


export const INITIAL_ACOUSTICS: RoomAcoustics = {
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
};

export const TIMELINE_DURATION = 30;
export const TIMELINE_MARKS = [0, 5, 10, 15, 20, 25, 30];

export const INITIAL_TIMELINE_TRACKS: TimelineTrack[] = [
  {
    id: 'tl-1',
    name: 'Ambience',
    color: '#22d3ee',
    sourceIds: ['src-rain', 'src-wind', 'src-birds'],
    level: 0.62,
    muted: false,
    solo: false,
    bypass: false,
    seed: 2,
    regions: [
      { from: 0, to: 18.0, label: '' },
      { from: 22.5, to: 30, label: '' },
    ],
    automation: [
      { t: 0, v: 0.78 },
      { t: 7.0, v: 0.78 },
      { t: 13.8, v: 0.25 },
      { t: 19.2, v: 0.25 },
      { t: 25.4, v: 0.78 },
      { t: 30, v: 0.78 },
    ],
  },
  {
    id: 'tl-2',
    name: 'SFX Left',
    color: '#a855f7',
    sourceIds: ['src-lightning'],
    level: 0.58,
    muted: false,
    solo: false,
    bypass: false,
    seed: 5,
    regions: [
      { from: 0, to: 7.8, label: '' },
      { from: 16.2, to: 24.4, label: '' },
    ],
    automation: [
      { t: 0, v: 0.78 },
      { t: 5.4, v: 0.78 },
      { t: 9.8, v: 0.24 },
      { t: 13.8, v: 0.24 },
      { t: 17.6, v: 0.78 },
      { t: 21.2, v: 0.78 },
      { t: 25.0, v: 0.24 },
      { t: 30, v: 0.24 },
    ],
  },
  {
    id: 'tl-3',
    name: 'Dialogue / Spatial',
    color: '#60a5fa',
    sourceIds: ['char-sarah', 'char-alex'],
    level: 0.54,
    muted: false,
    solo: false,
    bypass: false,
    seed: 7,
    regions: [
      { from: 5.4, to: 18.4, label: '' },
      { from: 19.8, to: 30, label: '' },
    ],
    automation: [
      { t: 0, v: 0.52 },
      { t: 3.7, v: 0.52 },
      { t: 7.4, v: 0.24 },
      { t: 16.6, v: 0.24 },
      { t: 22.8, v: 0.78 },
      { t: 30, v: 0.78 },
    ],
  },
];

export const NODE_COLOR_PALETTE = [
  '#38bdf8',
  '#34d399',
  '#22d3ee',
  '#c084fc',
  '#818cf8',
  '#f472b6',
  '#a78bfa',
  '#f59e0b',
];
