import { importMovieScene, importStudioScene, importGameSnapshot } from '../../../3d-sound-studio-engine/src/migrations.js';

export { importMovieScene, importStudioScene, importGameSnapshot };

const SCHEMA = 'https://3d-sound-studio.example/schema/scene';
const VERSION = '1.0.0';
const EPOCH = '1970-01-01T00:00:00.000Z';
const MOTIONS = new Set(['static', 'orbit', 'figure8', 'pendulum']);

function cloneData(value, seen = new WeakMap()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'undefined') return null;
  if (typeof value !== 'object') return String(value);
  if (seen.has(value)) return '[Circular]';
  seen.set(value, true);
  const result = Array.isArray(value)
    ? value.map((item) => cloneData(item, seen))
    : Object.fromEntries(Object.keys(value).sort().map((key) => [key, cloneData(value[key], seen)]));
  seen.delete(value);
  return result;
}

function validTimestamp(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return EPOCH;
  return new Date(value).toISOString();
}

function finiteOr(value, fallback, label, warnings) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value !== undefined && value !== null) warnings.push(`${label}: non-finite or non-numeric value; canonical default used and original retained in extensions`);
  return fallback;
}

function safeId(value, fallback) {
  const normalized = String(value ?? fallback).replace(/[^A-Za-z0-9._:-]/g, '-');
  const prefixed = /^[A-Za-z0-9]/.test(normalized) ? normalized : `x-${normalized}`;
  return prefixed.slice(0, 128) || fallback;
}

function uniqueId(base, used) {
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    const tail = `-${suffix++}`;
    candidate = `${base.slice(0, 128 - tail.length)}${tail}`;
  }
  used.add(candidate);
  return candidate;
}

function bounded(value, min, max, fallback, label, warnings) {
  const number = finiteOr(value, fallback, label, warnings);
  if (number < min || number > max) {
    warnings.push(`${label}: outside owner UI range [${min}, ${max}]; canonical value bounded and original retained in extensions`);
    return Math.max(min, Math.min(max, number));
  }
  return number;
}

function polarPosition(emitter, warnings, index) {
  const azimuthDeg = bounded(emitter?.azimuth, -180, 180, 0, `emitters[${index}].azimuth`, warnings);
  const elevationDeg = bounded(emitter?.elevation, -90, 90, 0, `emitters[${index}].elevation`, warnings);
  const distance = bounded(emitter?.distance, 0.5, 20, 0.5, `emitters[${index}].distance`, warnings);
  const azimuth = azimuthDeg * Math.PI / 180;
  const elevation = elevationDeg * Math.PI / 180;
  // Verified owner convention: 0° azimuth is -Z; positive azimuth points +X;
  // elevation is above the horizontal plane. Store physical metres, not stage radius.
  const cleanZero = (value) => Math.abs(value) < 1e-12 ? 0 : value;
  return {
    x: cleanZero(distance * Math.cos(elevation) * Math.sin(azimuth)),
    y: cleanZero(distance * Math.sin(elevation)),
    z: cleanZero(-distance * Math.cos(elevation) * Math.cos(azimuth)),
    azimuthDeg,
    elevationDeg,
    distanceMeters: distance,
  };
}

/**
 * Convert the audited React SpatialEmitter view model into a canonical scene.
 * Unsupported editor state is retained under extensions.ownerStudio rather than guessed.
 * `createdAt` is optional; omission deterministically uses the Unix epoch.
 */
export function ownerSpatialEmittersToScene({
  emitters = [], groups = [], tracks = [], acoustics = {}, sceneId, name = 'Owner Studio Scene', createdAt,
} = {}) {
  if (!Array.isArray(emitters) || !Array.isArray(groups) || !Array.isArray(tracks)) {
    throw new TypeError('emitters, groups, and tracks must be arrays');
  }
  if (typeof sceneId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(sceneId)) {
    throw new TypeError('sceneId must be a canonical-safe identifier (1–128 characters)');
  }
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('name must be a non-empty string');

  const warnings = [];
  const usedNodeIds = new Set();
  const usedSourceIds = new Set();
  const usedAssetIds = new Set();
  const usedTrackIds = new Set();
  const canonicalAssets = [];
  const nodes = [];
  const audioSources = [];
  const sourceIds = [];

  emitters.forEach((input, index) => {
    const emitter = input && typeof input === 'object' ? input : { value: input };
    const legacyId = emitter.id ?? `emitter-${index + 1}`;
    const nodeId = uniqueId(`owner-node-${index + 1}-${safeId(legacyId, 'emitter')}`, usedNodeIds);
    const sourceId = uniqueId(`owner-audio-${index + 1}-${safeId(legacyId, 'emitter')}`, usedSourceIds);
    const pose = polarPosition(emitter, warnings, index);
    const position = { x: pose.x, y: pose.y, z: pose.z };
    const timbre = typeof emitter.timbre === 'string' ? emitter.timbre : 'unknown';
    const baseFreq = finiteOr(emitter.baseFreq, 0, `emitters[${index}].baseFreq`, warnings);
    const seed = finiteOr(emitter.seed, 0, `emitters[${index}].seed`, warnings);
    const gainDb = bounded(emitter.gainDb, -48, 6, 0, `emitters[${index}].gainDb`, warnings);
    const customAudioKey = typeof emitter.customAudioKey === 'string' && emitter.customAudioKey.length > 0
      ? emitter.customAudioKey
      : null;
    let source;

    if (customAudioKey) {
      const assetId = uniqueId(`owner-asset-${index + 1}-${safeId(legacyId, 'emitter')}`, usedAssetIds);
      canonicalAssets.push({
        id: assetId,
        mediaType: 'audio',
        uri: `owner-studio-buffer:${encodeURIComponent(customAudioKey)}`,
        originalUri: customAudioKey,
        status: 'unverified',
        displayName: typeof emitter.name === 'string' ? emitter.name : `Emitter ${index + 1}`,
        metadata: { ownerStudio: { customAudioKey, requiresHostBufferResolver: true } },
      });
      source = { kind: 'asset', assetRef: assetId };
    } else {
      source = {
        kind: 'generated',
        generator: 'owner-studio-synth',
        parameters: { timbre, baseFreq, seed },
      };
    }

    nodes.push({
      id: nodeId,
      name: typeof emitter.name === 'string' && emitter.name ? emitter.name : `Emitter ${index + 1}`,
      kind: 'marker',
      transform: { position, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
      components: { audioAnchor: true },
      extensions: { ownerStudio: { emitterId: String(legacyId), kind: emitter.kind ?? null } },
    });

    const motion = MOTIONS.has(emitter.motion) ? emitter.motion : 'static';
    if (emitter.motion !== undefined && !MOTIONS.has(emitter.motion)) {
      warnings.push(`emitters[${index}].motion: unsupported pattern preserved in ownerStudio extension; canonical source uses static base pose`);
    }
    audioSources.push({
      id: sourceId,
      name: typeof emitter.name === 'string' ? emitter.name : `Emitter ${index + 1}`,
      source,
      timeline: { start: 0 },
      gain: Math.pow(10, gainDb / 20),
      loop: true,
      muted: Boolean(emitter.muted),
      solo: Boolean(emitter.solo),
      spatial: { mode: 'point', nodeId },
      effects: [],
      automation: [],
      extensions: {
        ownerStudio: {
          originalEmitter: cloneData(emitter),
          emitterId: String(legacyId),
          groupId: emitter.groupId == null ? null : String(emitter.groupId),
          role: emitter.role ?? null,
          avatarUrl: emitter.avatarUrl ?? null,
          badge: emitter.badge ?? null,
          color: emitter.color ?? null,
          spread: emitter.spread ?? null,
          gainDb,
          timbre,
          baseFreq,
          seed,
          customAudioKey,
          motion,
          motionSpeed: emitter.motionSpeed ?? null,
          azimuthDeg: pose.azimuthDeg,
          elevationDeg: pose.elevationDeg,
          distanceMeters: pose.distanceMeters,
        },
      },
    });
    sourceIds.push(sourceId);
  });

  const canonicalTracks = tracks.map((track, index) => {
    const item = track && typeof track === 'object' ? track : { value: track };
    const id = uniqueId(`owner-track-${index + 1}-${safeId(item.id, 'track')}`, usedTrackIds);
    // The owner track DTO has regions/automation but no source-routing IDs. Do not invent routing.
    return {
      id,
      name: typeof item.name === 'string' && item.name ? item.name : `Owner track ${index + 1}`,
      sourceIds: [],
      extensions: { ownerStudio: { originalTrack: cloneData(item), routing: 'not-specified-by-owner-track-contract' } },
    };
  });
  if (tracks.length && emitters.length) {
    warnings.push('Owner timeline tracks do not identify emitter membership; canonical source routing was not inferred. Original tracks are preserved in extensions.');
  }

  const timestamp = validTimestamp(createdAt);
  const scene = {
    schema: SCHEMA,
    schemaVersion: VERSION,
    sceneId,
    revision: 1,
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
    units: { distance: 'm', time: 's', angle: 'rad' },
    coordinateSystem: { handedness: 'right', upAxis: '+Y', forwardAxis: '-Z' },
    duration: 30,
    provenance: [{
      sourceSystem: 'orbe-owner-studio',
      sourceFormat: 'react-spatial-emitter-view-model',
      sourcePointer: '/',
      importedAt: timestamp,
      adapterVersion: '1.0.0',
      notes: [
        'Owner azimuth/elevation are degrees; canonical positions use x=d*cos(e)*sin(a), y=d*sin(e), z=-d*cos(e)*cos(a).',
        'Canonical position uses physical distance in metres; nonlinear stage radius and listener-height display offset are not imported.',
        'Owner acoustics are retained as UI/backend extension data; no equivalence to the core acoustic solver is claimed.',
      ],
    }],
    timeline: { timebase: 'seconds', tracks: canonicalTracks, markers: [] },
    assets: canonicalAssets,
    nodes,
    audioSources,
    actors: [],
    colliders: [],
    environment: {
      preset: 'dry',
      wet: 0,
      extensions: { ownerStudio: { acoustics: cloneData(acoustics) } },
    },
    extensions: {
      ownerStudio: {
        groups: cloneData(groups),
        tracks: cloneData(tracks),
        acoustics: cloneData(acoustics),
        sourceIds,
        uiContract: 'orbe-owner-studio-spatial-emitter-v1',
      },
    },
  };
  return {
    scene,
    report: {
      sourceSystem: 'orbe-owner-studio',
      sourceHash: null,
      mappedCount: nodes.length + audioSources.length + canonicalAssets.length + canonicalTracks.length,
      warnings,
      unresolved: [],
      idMap: Object.fromEntries(emitters.map((emitter, index) => {
        const legacyId = emitter && typeof emitter === 'object' ? emitter.id ?? `emitter-${index + 1}` : `emitter-${index + 1}`;
        return [String(legacyId), { nodeId: nodes[index].id, audioSourceId: audioSources[index].id }];
      })),
      coordinateAssumptions: ['Verified owner spherical frame: 0° azimuth is -Z; positive azimuth points +X; +elevation points +Y. Canonical coordinates are right-handed, +Y-up, -Z-forward.'],
    },
  };
}
