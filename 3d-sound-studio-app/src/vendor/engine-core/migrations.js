import { sha256Text } from './hash.js';

const SCHEMA = 'https://3d-sound-studio.example/schema/scene';
const VERSION = '1.0.0';
const ADAPTER_VERSION = '1.0.0';
const EPOCH = '1970-01-01T00:00:00.000Z';

/** Clone JSON-like input without retaining runtime objects or throwing on odd values. */
function safeClone(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $number: String(value) };
  if (typeof value === 'undefined') return { $undefined: true };
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (typeof value === 'function') return { $function: value.name || 'anonymous' };
  if (typeof value === 'symbol') return { $symbol: String(value) };
  if (typeof value !== 'object') return String(value);
  if (seen.has(value)) return { $circular: true };
  seen.add(value);
  let result;
  if (Array.isArray(value)) result = value.map((item) => safeClone(item, seen));
  else {
    result = {};
    for (const key of Object.keys(value).sort()) {
      try { result[key] = safeClone(value[key], seen); }
      catch { result[key] = { $unreadable: true }; }
    }
  }
  seen.delete(value);
  return result;
}

function stableStringify(value) {
  return JSON.stringify(safeClone(value));
}
function sha256(value) {
  return sha256Text(typeof value === 'string' ? value : stableStringify(value));
}
function stableId(sourceSystem, documentHash, pointer, legacyId = '') {
  return `${sourceSystem}-${sha256(`${sourceSystem}\n${documentHash}\n${pointer}\n${String(legacyId)}`).slice(0, 24)}`;
}
function finite(value, fallback, label, report) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value !== undefined && value !== null) report.warnings.push(`${label}: non-finite or non-numeric value preserved in legacy data; canonical default used`);
  return fallback;
}
function nonNegative(value, fallback, label, report) {
  const number = finite(value, fallback, label, report);
  if (number < 0) {
    report.warnings.push(`${label}: negative value preserved in legacy data; canonical non-negative default used`);
    return fallback;
  }
  return number;
}
function positiveScale(value, fallback, label, report) {
  const number = finite(value, fallback, label, report);
  if (number <= 0) {
    report.warnings.push(`${label}: non-positive scale preserved in legacy data; canonical default used`);
    return fallback;
  }
  return number;
}
function canonicalTime(value, fallback, label, report) {
  const number = finite(value, fallback, label, report);
  if (number < 0) {
    report.warnings.push(`${label}: negative time preserved in legacy data; canonical default used`);
    return fallback;
  }
  return number;
}
function positiveVector(value, fallback, label, report) {
  const result = {
    x: finite(value?.x === undefined ? fallback[0] : value.x, fallback[0], `${label}.x`, report),
    y: finite(value?.y === undefined ? fallback[1] : value.y, fallback[1], `${label}.y`, report),
    z: finite(value?.z === undefined ? fallback[2] : value.z, fallback[2], `${label}.z`, report),
  };
  for (const axis of ['x', 'y', 'z']) {
    if (result[axis] <= 0) {
      report.warnings.push(`${label}.${axis}: non-positive scale preserved in legacy data; canonical default used`);
      result[axis] = fallback[['x', 'y', 'z'].indexOf(axis)];
    }
  }
  return result;
}
function timestamp(options, raw) {
  const requested = options.createdAt ?? raw?.createdAt;
  if (typeof requested === 'string' && !Number.isNaN(Date.parse(requested))) return new Date(requested).toISOString();
  return EPOCH;
}
function nameOf(raw, fallback) {
  return typeof raw?.name === 'string' ? raw.name : fallback;
}
function ptr(base, key) { return `${base}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`; }
function reportBase(sourceSystem, sourceHash) {
  return { sourceSystem, sourceHash, mappedCount: 0, warnings: [], unresolved: [], idMap: {}, coordinateAssumptions: [] };
}
function sceneBase(raw, options, sourceSystem, sourceFormat, sourceVersion) {
  const snapshot = safeClone(raw);
  const sourceHash = sha256(snapshot);
  const report = reportBase(sourceSystem, sourceHash);
  const createdAt = timestamp(options, raw);
  const sceneId = options.documentId ? stableId(sourceSystem, sourceHash, '/scene', options.documentId) : stableId(sourceSystem, sourceHash, '/scene');
  const provenance = [{
    sourceSystem, sourceFormat, ...(sourceVersion == null ? {} : { sourceVersion: String(sourceVersion) }),
    ...(options.documentId ? { sourceDocumentId: String(options.documentId) } : {}),
    sourceDocumentHash: sourceHash, sourcePointer: '/', importedAt: createdAt,
    adapterVersion: ADAPTER_VERSION,
  }];
  const scene = {
    schema: SCHEMA, schemaVersion: VERSION, sceneId, revision: 1,
    name: nameOf(raw, `${sourceSystem} import`), createdAt, updatedAt: createdAt,
    units: { distance: 'm', time: 's', angle: 'rad' },
    coordinateSystem: { handedness: 'right', upAxis: '+Y', forwardAxis: '-Z' },
    duration: finite(raw?.duration, 0, `${sourceSystem}.duration`, report),
    provenance, timeline: { timebase: 'seconds', tracks: [], markers: [] },
    assets: [], nodes: [], audioSources: [], actors: [], colliders: [],
    extensions: { legacy: { sourceSystem, rawSnapshot: snapshot } },
    environment: { preset: 'dry', wet: 0 },
  };
  if (scene.duration < 0) {
    report.warnings.push(`${sourceSystem}.duration: negative duration retained in legacy snapshot; canonical duration set to 0`);
    scene.duration = 0;
  }
  return { scene, report, sourceHash };
}
function entityId(ctx, pointer, legacyId) {
  const id = stableId(ctx.report.sourceSystem, ctx.sourceHash, pointer, legacyId ?? '');
  if (legacyId !== undefined && legacyId !== null) {
    const key = String(legacyId);
    if (ctx.report.idMap[key] === undefined) ctx.report.idMap[key] = id;
    else if (ctx.report.idMap[key] !== id) ctx.report.warnings.push(`duplicate legacy id ${key} disambiguated at ${pointer}`);
  }
  return id;
}
function provenanceNote(ctx, note) {
  if (!ctx.scene.provenance[0].notes) ctx.scene.provenance[0].notes = [];
  ctx.scene.provenance[0].notes.push(note);
}
function pushAsset(ctx, { pointer, uri, mediaType, status = 'unverified', displayName, metadata, missing, originalUri }) {
  const id = entityId(ctx, `${pointer}/asset`, uri);
  const asset = { id, mediaType, uri: typeof uri === 'string' ? uri : String(uri), status };
  if (originalUri !== undefined) asset.originalUri = originalUri;
  else asset.originalUri = asset.uri;
  if (displayName) asset.displayName = displayName;
  if (metadata !== undefined) asset.metadata = safeClone(metadata);
  if (missing) asset.missing = safeClone(missing);
  ctx.scene.assets.push(asset);
  ctx.report.mappedCount++;
  return id;
}
function vector(x, y, z, report, label, defaults = [0, 0, 0]) {
  return {
    x: finite(x, defaults[0], `${label}.x`, report),
    y: finite(y, defaults[1], `${label}.y`, report),
    z: finite(z, defaults[2], `${label}.z`, report),
  };
}
function emptyTransform(position = { x: 0, y: 0, z: 0 }) {
  return { position, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } };
}
function addTrack(ctx, sources, name = 'Imported audio') {
  if (!sources.length) return;
  const pointer = '/timeline/tracks/0';
  const track = { id: entityId(ctx, pointer, 'imported-audio-track'), name, sourceIds: sources.map((s) => s.id) };
  ctx.scene.timeline.tracks.push(track);
}
function addAudio(ctx, pointer, raw, fields = {}) {
  const id = entityId(ctx, pointer, raw?.id);
  const audio = {
    id, ...(typeof raw?.name === 'string' ? { name: raw.name } : {}),
    source: fields.source ?? { kind: 'unresolved', original: safeClone(raw), reason: 'Legacy source could not be identified' },
    timeline: fields.timeline ?? { start: 0 },
    gain: nonNegative(raw?.gain, 1, `${pointer}/gain`, ctx.report),
    loop: Boolean(raw?.loop),
    spatial: fields.spatial ?? { mode: 'point' },
    effects: fields.effects ?? [], automation: fields.automation ?? [],
    extensions: { legacy: safeClone(raw) },
  };
  if (raw?.muted !== undefined) audio.muted = Boolean(raw.muted);
  if (raw?.solo !== undefined) audio.solo = Boolean(raw.solo);
  if (raw?.group !== undefined) audio.groupId = String(raw.group);
  if (fields.constraints) audio.constraints = fields.constraints;
  ctx.scene.audioSources.push(audio);
  ctx.report.mappedCount++;
  return audio;
}

function studioSource(ctx, pointer, orb) {
  const type = String(orb?.type ?? '').toLowerCase();
  const uri = orb?.file ?? orb?.url;
  if (typeof orb?.text === 'string' || Array.isArray(orb?.lines) || type.includes('tts') || type.includes('voice')) {
    return { kind: 'tts', ...(orb.voice == null ? {} : { voice: String(orb.voice) }), ...(orb.text == null ? {} : { text: String(orb.text) }), ...(orb.lines === undefined ? {} : { lines: safeClone(orb.lines) }) };
  }
  if (typeof uri === 'string' && uri.length) {
    const isUrl = /^https?:\/\//i.test(uri);
    const assetRef = pushAsset(ctx, { pointer, uri, mediaType: 'audio', status: 'unverified', displayName: orb.name });
    return isUrl ? { kind: 'url', uri, assetRef } : { kind: 'asset', assetRef };
  }
  if (type && /synth|generated|noise|tone/.test(type)) return { kind: 'generated', generator: type, parameters: safeClone(orb.parameters ?? {}) };
  ctx.report.unresolved.push({ pointer, reason: 'No recognized file, URL, TTS, or generated source' });
  return { kind: 'unresolved', original: safeClone(orb), reason: 'Legacy source could not be identified' };
}
function sphericalToCanonical(sample, convention, report, pointer) {
  const a = finite(sample?.azi, NaN, `${pointer}/azi`, report);
  const eRaw = finite(sample?.elev, NaN, `${pointer}/elev`, report);
  const d = finite(sample?.dist, NaN, `${pointer}/dist`, report);
  if (![a, eRaw, d].every(Number.isFinite)) {
    report.warnings.push(`${pointer}: invalid spherical path sample retained without conversion`);
    return null;
  }
  const factor = convention.angleUnit === 'degrees' ? Math.PI / 180 : 1;
  const inputAngle = a * factor;
  const elevation = eRaw * factor;
  const base = convention.azimuthZero === '+Z' ? Math.PI : 0;
  const baseDirectionSign = convention.azimuthZero === '-Z' ? 1 : -1;
  const handedSign = convention.positiveAzimuth === 'right' ? 1 : -1;
  const azimuth = base + baseDirectionSign * handedSign * inputAngle;
  return { x: d * Math.cos(elevation) * Math.sin(azimuth), y: d * Math.sin(elevation), z: -d * Math.cos(elevation) * Math.cos(azimuth) };
}

export function importStudioScene(raw, options = {}) {
  const ctx = { ...sceneBase(raw ?? {}, options, 'orbe-studio', 'orbs-export', raw?.version ?? raw?.v), sourceHash: sha256(safeClone(raw ?? {})) };
  const { scene, report } = ctx;
  scene.duration = Math.max(0, finite(raw?.duration, 0, 'studio.duration', report));
  const convention = options.studioCoordinateConvention;
  if (convention && !['+Z', '-Z'].includes(convention.azimuthZero) || convention && !['right', 'left'].includes(convention.positiveAzimuth) || convention && !['degrees', 'radians'].includes(convention.angleUnit)) {
    report.warnings.push('Invalid studioCoordinateConvention; path conversion was not attempted');
  }
  const validConvention = convention && ['+Z', '-Z'].includes(convention.azimuthZero) && ['right', 'left'].includes(convention.positiveAzimuth) && ['degrees', 'radians'].includes(convention.angleUnit);
  if (!validConvention) report.coordinateAssumptions.push('Studio spherical path convention is undocumented; preserved as raw data and not converted (coordinate-review-required).');
  else {
    const note = `Studio path converted using azimuthZero=${convention.azimuthZero}, positiveAzimuth=${convention.positiveAzimuth}, angleUnit=${convention.angleUnit}.`;
    report.coordinateAssumptions.push(note); provenanceNote(ctx, note);
  }
  const sources = [];
  const orbs = Array.isArray(raw?.orbs) ? raw.orbs : [];
  if (raw?.orbs !== undefined && !Array.isArray(raw.orbs)) report.warnings.push('studio.orbs is not an array; no orb records mapped');
  for (let i = 0; i < orbs.length; i++) {
    const orb = orbs[i] && typeof orbs[i] === 'object' ? orbs[i] : { value: orbs[i] };
    const pointer = `/orbs/${i}`;
    const nodeId = entityId(ctx, `${pointer}/anchor`, orb.id);
    const path = Array.isArray(orb.path) ? orb.path : null;
    const automation = [];
    if (path && validConvention) {
      const keyframes = path.map((sample, j) => {
        const position = sphericalToCanonical(sample, convention, report, `${pointer}/path/${j}`);
        if (!position) return null;
        return { time: canonicalTime(sample.t, 0, `${pointer}/path/${j}/t`, report), value: position };
      }).filter(Boolean);
      if (keyframes.length) automation.push({ property: 'spatial.position', interpolation: 'linear', keyframes });
    }
    const node = { id: nodeId, name: typeof orb.name === 'string' ? orb.name : `Audio anchor ${i + 1}`, kind: 'marker', transform: emptyTransform(), components: { audioAnchor: true }, extensions: { legacy: safeClone(orb) } };
    scene.nodes.push(node); report.mappedCount++;
    const source = studioSource(ctx, pointer, orb);
    const audio = addAudio(ctx, pointer, orb, {
      source,
      timeline: { start: 0, ...(Number.isFinite(orb.offset) ? { sourceIn: nonNegative(orb.offset, 0, `${pointer}/offset`, report) } : {}), ...(Number.isFinite(orb.end) ? { sourceOut: nonNegative(orb.end, 0, `${pointer}/end`, report) } : {}) },
      spatial: { mode: 'point', nodeId },
      effects: Array.isArray(orb.fx) ? safeClone(orb.fx) : [], automation,
      constraints: orb.follow ? { followNodeId: String(orb.follow) } : undefined,
    });
    sources.push(audio);
    if (orb.path !== undefined && !validConvention) {
      audio.extensions.legacy.coordinateReview = 'coordinate-review-required';
      audio.extensions.legacy.path = safeClone(orb.path);
      report.warnings.push(`${pointer}/path: coordinate-review-required; raw spherical samples retained`);
    }
    if (orb.fx !== undefined && !Array.isArray(orb.fx)) report.warnings.push(`${pointer}/fx is not an array; preserved in legacy extension`);
    if (orb.offset !== undefined || orb.end !== undefined) {
      audio.extensions.legacy.trimInterpretation = 'offset/end are preserved; their clip-vs-source-trim semantics are ambiguous';
      report.warnings.push(`${pointer}: offset/end semantics are ambiguous and were only represented as source trims when finite`);
    }
  }
  addTrack(ctx, sources);
  if (raw?.environment !== undefined || raw?.background !== undefined || raw?.outputMode !== undefined) {
    scene.environment = { ...(raw.environment === undefined ? {} : { legacyEnvironment: safeClone(raw.environment) }), ...(raw.outputMode === undefined ? {} : { renderProfile: safeClone(raw.outputMode) }), extensions: { legacy: { background: safeClone(raw.background) } } };
  }
  if (raw?.background && typeof raw.background === 'object') {
    const uri = raw.background.file ?? raw.background.url;
    if (typeof uri === 'string') {
      const assetRef = pushAsset(ctx, { pointer: '/background', uri, mediaType: 'audio', displayName: raw.background.name });
      const audio = addAudio(ctx, '/background', raw.background, { source: /^https?:\/\//i.test(uri) ? { kind: 'url', uri, assetRef } : { kind: 'asset', assetRef }, spatial: { mode: 'ambient' } });
      sources.push(audio);
      if (scene.timeline.tracks.length) scene.timeline.tracks[0].sourceIds.push(audio.id);
      else addTrack(ctx, sources, 'Imported audio and background');
    }
  }
  return { scene, report };
}

const PRIMITIVES = new Set(['box', 'sphere', 'plane', 'cylinder', 'cone', 'torus', 'capsule', 'cube']);
const PROCEDURAL = new Set(['tree', 'crocodile', 'river', 'rain', 'lightning']);
export function importMovieScene(raw, options = {}) {
  const ctx = { ...sceneBase(raw ?? {}, options, 'orbe-movie', 'movie-scene', raw?.v), sourceHash: sha256(safeClone(raw ?? {})) };
  const { scene, report } = ctx;
  const sources = [];
  const objects = Array.isArray(raw?.objects) ? raw.objects : [];
  if (raw?.objects !== undefined && !Array.isArray(raw.objects)) report.warnings.push('movie.objects is not an array; no objects mapped');
  const rotationNote = 'Movie audit verifies UI rotation labels in degrees; rx/ry/rz converted to canonical radians.';
  provenanceNote(ctx, rotationNote); report.coordinateAssumptions.push(rotationNote);
  const unitNote = 'Movie x/y/z and scalar size retained numerically; z scale/physical distance units are not verified and are not claimed metric-accurate.';
  provenanceNote(ctx, unitNote); report.coordinateAssumptions.push(unitNote);
  for (let i = 0; i < objects.length; i++) {
    const object = objects[i] && typeof objects[i] === 'object' ? objects[i] : { value: objects[i] };
    const pointer = `/objects/${i}`;
    const type = typeof object.type === 'string' ? object.type.toLowerCase() : '';
    const id = entityId(ctx, pointer, object.id);
    const s = positiveScale(object.s, 1, `${pointer}/s`, report);
    let kind = 'mesh';
    if (PROCEDURAL.has(type)) kind = 'procedural';
    else if (['group', 'empty'].includes(type)) kind = 'group';
    else if (type && !PRIMITIVES.has(type) && !['mesh', 'object', 'wall', 'light'].includes(type)) kind = 'unknown';
    const transform = {
      position: vector(object.x, object.y, object.z, report, `${pointer}/position`),
      rotation: {
        x: finite(object.rx, 0, `${pointer}/rx`, report) * Math.PI / 180,
        y: finite(object.ry, 0, `${pointer}/ry`, report) * Math.PI / 180,
        z: finite(object.rz, 0, `${pointer}/rz`, report) * Math.PI / 180,
      }, scale: { x: s, y: s, z: s },
    };
    const node = { id, name: typeof object.name === 'string' ? object.name : type || `Object ${i + 1}`, kind, transform, extensions: { legacy: safeClone(object) } };
    if (PRIMITIVES.has(type)) node.geometry = { primitive: type, parameters: {} };
    if (kind === 'procedural') node.procedural = { generator: type, parameters: safeClone(object.parameters ?? {}), ...(Number.isFinite(object.seed) ? { seed: object.seed } : {}) };
    if (Array.isArray(object.keys)) {
      const rawKeys = object.keys.map((key, j) => ({ time: canonicalTime(key?.t ?? key?.time, 0, `${pointer}/keys/${j}/time`, report), value: vector(key?.x, key?.y, key?.z, report, `${pointer}/keys/${j}/position`), legacy: safeClone(key), sourceIndex: j }));
      const ordered = rawKeys.every((key, j) => j === 0 || key.time >= rawKeys[j - 1].time);
      if (!ordered) {
        // Preserve exact legacy order in node.extensions.legacy.keys (raw snapshot).
        // The canonical track is sorted for deterministic evaluation and flagged for review.
        report.warnings.push(`${pointer}/keys: canonical keyframes sorted by time; verify non-monotonic legacy order in preserved extensions`);
        report.unresolved.push({ pointer: `${pointer}/keys`, reason: 'legacy key ordering was non-monotonic; verify intended animation after import' });
      }
      rawKeys.sort((a, b) => a.time - b.time || a.sourceIndex - b.sourceIndex);
      node.components = { ...(node.components ?? {}), animations: [{
        id: entityId(ctx, `${pointer}/animation`, object.id),
        property: 'transform.position',
        interpolation: 'legacy-unspecified',
        keyframes: rawKeys.map(({ sourceIndex, ...key }) => key),
      }] };
    }
    scene.nodes.push(node); report.mappedCount++;
    if (object.sound !== undefined && object.sound !== null && String(object.sound)) {
      const uri = String(object.sound);
      const assetRef = pushAsset(ctx, { pointer: `${pointer}/sound`, uri, mediaType: 'audio', displayName: `${node.name} audio` });
      const audio = addAudio(ctx, `${pointer}/audio`, object, { source: /^https?:\/\//i.test(uri) ? { kind: 'url', uri, assetRef } : { kind: 'asset', assetRef }, spatial: { mode: 'point', nodeId: id } });
      sources.push(audio);
    }
  }
  addTrack(ctx, sources);
  return { scene, report };
}

function mapGameSource(ctx, source, pointer) {
  if (source && typeof source === 'object') {
    const original = safeClone(source);
    const kind = ['asset', 'url', 'buffer', 'tts', 'generated', 'unresolved'].includes(source.kind) ? source.kind : (source.uri ? 'url' : 'unresolved');
    if (kind === 'url' && typeof source.uri === 'string') {
      const assetRef = pushAsset(ctx, { pointer, uri: source.uri, mediaType: 'audio' });
      return { ...original, kind, assetRef };
    }
    return { ...original, kind, ...(kind === 'unresolved' && !source.reason ? { reason: 'Snapshot source format was not recognized' } : {}) };
  }
  if (typeof source === 'string' && source) {
    const assetRef = pushAsset(ctx, { pointer, uri: source, mediaType: 'audio' });
    return /^https?:\/\//i.test(source) ? { kind: 'url', uri: source, assetRef } : { kind: 'asset', assetRef };
  }
  ctx.report.unresolved.push({ pointer, reason: 'Audio source missing or unsupported' });
  return { kind: 'unresolved', original: safeClone(source), reason: 'Audio source missing or unsupported' };
}
function assetResolution(ctx, uri, options, pointer) {
  let result = 'unverified';
  if (typeof options.assetStatus === 'function') {
    try {
      const status = options.assetStatus(uri, { pointer, mediaType: 'model' });
      if (status === true) result = 'available';
      else if (status === 404 || status?.status === 404 || status?.httpStatus === 404) result = 'missing';
      else if (['available', 'unverified', 'relink-required'].includes(status)) result = status;
      else if (status && ['available', 'unverified', 'relink-required'].includes(status.status)) result = status.status;
    } catch (error) {
      ctx.report.warnings.push(`${pointer}: assetStatus callback failed (${String(error?.message ?? error)}); status remains unverified`);
    }
  }
  if (result === 'missing') return { status: 'relink-required', missing: { httpStatus: 404, explanation: 'Asset status callback confirmed HTTP 404; retained as missing and relink-required.' } };
  return { status: result };
}
export function importGameSnapshot(snapshot, options = {}) {
  const raw = snapshot ?? {};
  const ctx = { ...sceneBase(raw, options, 'orbe-game-snapshot', 'explicit-game-snapshot', 'snapshot-contract-v1'), sourceHash: sha256(safeClone(raw)) };
  const { scene, report } = ctx;
  const entities = Array.isArray(raw.entities) ? raw.entities : [];
  if (raw.entities !== undefined && !Array.isArray(raw.entities)) report.warnings.push('game snapshot entities is not an array');
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i] && typeof entities[i] === 'object' ? entities[i] : { value: entities[i] };
    const pointer = `/entities/${i}`;
    const id = entityId(ctx, pointer, entity.id);
    const kindValue = String(entity.kind ?? '').toLowerCase();
    const kind = ['mesh', 'group', 'procedural', 'marker'].includes(kindValue) ? kindValue : (entity.primitive ? 'mesh' : entity.procedural ? 'procedural' : 'unknown');
    const node = {
      id, name: typeof entity.name === 'string' ? entity.name : `Entity ${i + 1}`, kind,
      transform: { position: vector(entity.position?.x, entity.position?.y, entity.position?.z, report, `${pointer}/position`), rotation: vector(entity.rotation?.x, entity.rotation?.y, entity.rotation?.z, report, `${pointer}/rotation`), scale: positiveVector(entity.scale, [1, 1, 1], `${pointer}/scale`, report) },
      extensions: { legacy: safeClone(entity) },
    };
    if (entity.primitive !== undefined) node.geometry = { primitive: String(entity.primitive), parameters: safeClone(entity.primitiveParameters ?? {}) };
    if (entity.procedural !== undefined) node.procedural = typeof entity.procedural === 'string' ? { generator: entity.procedural, parameters: {} } : { generator: String(entity.procedural.generator ?? 'unknown'), parameters: safeClone(entity.procedural.parameters ?? entity.procedural) };
    if (entity.material !== undefined || entity.acoustic !== undefined) node.components = { ...(entity.material === undefined ? {} : { material: safeClone(entity.material) }), ...(entity.acoustic === undefined ? {} : { acoustic: safeClone(entity.acoustic) }) };
    if (typeof entity.assetUri === 'string' && entity.assetUri) {
      const resolution = assetResolution(ctx, entity.assetUri, options, `${pointer}/assetUri`);
      const assetRef = pushAsset(ctx, { pointer, uri: entity.assetUri, mediaType: 'model', status: resolution.status, missing: resolution.missing, displayName: entity.name, metadata: { placeholder: resolution.status === 'relink-required', legacyEntityId: entity.id ?? null } });
      node.assetRef = assetRef;
      if (resolution.status === 'relink-required') {
        node.components = { ...(node.components ?? {}), placeholder: { kind: 'missing-asset', intendedUri: entity.assetUri, relinkRequired: true } };
        report.warnings.push(`${pointer}: model asset is missing (404); entity retained with placeholder metadata`);
      }
    }
    scene.nodes.push(node); report.mappedCount++;
    if (entity.acoustic !== undefined || entity.solid !== undefined) {
      scene.colliders.push({ id: entityId(ctx, `${pointer}/collider`, entity.id), nodeId: id, shape: 'unknown', solid: Boolean(entity.solid), acoustic: Boolean(entity.acoustic), ...(entity.material === undefined ? {} : { material: safeClone(entity.material) }), extensions: { legacy: safeClone({ solid: entity.solid, acoustic: entity.acoustic, material: entity.material }) } });
      report.mappedCount++;
    }
  }
  const actors = Array.isArray(raw.actors) ? raw.actors : [];
  for (let i = 0; i < actors.length; i++) {
    const actor = actors[i] && typeof actors[i] === 'object' ? actors[i] : { value: actors[i] };
    const id = entityId(ctx, `/actors/${i}`, actor.id);
    const mapped = { ...safeClone(actor), id, extensions: { legacy: safeClone(actor) } };
    if (actor.nodeId != null) {
      const mappedNodeId = report.idMap[String(actor.nodeId)];
      if (mappedNodeId && scene.nodes.some((node) => node.id === mappedNodeId)) mapped.nodeId = mappedNodeId;
      else {
        mapped.extensions.unresolvedNodeReference = { legacyNodeId: actor.nodeId, reason: 'Referenced legacy actor node was not imported.' };
        report.unresolved.push({ pointer: `/actors/${i}/nodeId`, reason: `actor node ${actor.nodeId} was not imported; reference preserved as unresolved` });
      }
    }
    scene.actors.push(mapped); report.mappedCount++;
  }
  const sources = [];
  const audioSources = Array.isArray(raw.audioSources) ? raw.audioSources : [];
  for (let i = 0; i < audioSources.length; i++) {
    const source = audioSources[i] && typeof audioSources[i] === 'object' ? audioSources[i] : { source: audioSources[i] };
    const pointer = `/audioSources/${i}`;
    const mappedSource = mapGameSource(ctx, source.source ?? source, `${pointer}/source`);
    const nodeId = source.nodeId == null ? undefined : report.idMap[String(source.nodeId)];
    const audio = addAudio(ctx, pointer, source, { source: mappedSource, timeline: { start: nonNegative(source.start, 0, `${pointer}/start`, report), ...(Number.isFinite(source.end) ? { end: Math.max(nonNegative(source.end, 0, `${pointer}/end`, report), nonNegative(source.start, 0, `${pointer}/start`, report)) } : {}) }, spatial: { mode: source.spatial?.mode === 'ambient' || source.mode === 'ambient' ? 'ambient' : 'point', ...(nodeId ? { nodeId } : {}), ...(source.position ? { position: vector(source.position.x, source.position.y, source.position.z, report, `${pointer}/position`) } : {}) }, effects: Array.isArray(source.effects) ? safeClone(source.effects) : [] });
    sources.push(audio);
  }
  addTrack(ctx, sources);
  const colliders = Array.isArray(raw.colliders) ? raw.colliders : [];
  for (let i = 0; i < colliders.length; i++) {
    const collider = colliders[i] && typeof colliders[i] === 'object' ? colliders[i] : { value: colliders[i] };
    const nodeId = collider.nodeId == null ? undefined : report.idMap[String(collider.nodeId)];
    scene.colliders.push({ ...safeClone(collider), id: entityId(ctx, `/colliders/${i}`, collider.id), ...(nodeId ? { nodeId } : {}), shape: collider.shape ?? 'unknown', extensions: { legacy: safeClone(collider) } });
    report.mappedCount++;
  }
  return { scene, report };
}
