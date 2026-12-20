import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePlan,
  PLAN_CODES,
  PLAN_LIMITS,
  MAX_KEYFRAMES,
} from '../src/agent/plan.ts';

/** Kleine Szene als Prüfkontext: zwei Sounds, ein mittelgrosser Raum. */
const scene = {
  sounds: [
    { id: 's1', name: 'Regen' },
    { id: 's2', name: 'Wind' },
  ],
  room: { widthM: 8, depthM: 10, heightM: 3.2 },
};

/** Bequemer Zugriff auf die Codes eines Ergebnisses. */
const codes = (result) => result.issues.map((i) => i.code);
const issuesOf = (result, code) => result.issues.filter((i) => i.code === code);

test('a clean plan passes and keeps its values', () => {
  const result = validatePlan(
    [{ op: 'update_sound', id: 's1', azimuth: 30, gainDb: -12 }],
    scene,
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.normalized.length, 1);
  assert.equal(result.normalized[0].op, 'update_sound');
  assert.equal(result.normalized[0].azimuth, 30);
  assert.equal(result.normalized[0].gainDb, -12);
});

test('an unknown sound id is an error but the intent is preserved', () => {
  const result = validatePlan(
    [{ op: 'update_sound', id: 'gibt_es_nicht', azimuth: 45 }],
    scene,
  );

  assert.equal(result.ok, false);
  assert.ok(codes(result).includes(PLAN_CODES.unknownSound));

  const issue = issuesOf(result, PLAN_CODES.unknownSound)[0];
  assert.equal(issue.severity, 'error');
  assert.equal(issue.opIndex, 0);
  assert.match(issue.message, /gibt_es_nicht/);

  // Der Plan bleibt sichtbar, mit dem gemeinten Wert — damit man ihn reparieren
  // kann, statt ihn neu raten zu müssen.
  assert.equal(result.normalized.length, 1);
  assert.equal(result.normalized[0].id, 'gibt_es_nicht');
  assert.equal(result.normalized[0].azimuth, 45);
});

test('an unknown sound id is reported for every operation kind that needs one', () => {
  const result = validatePlan(
    [
      { op: 'delete_sound', id: 'x1' },
      { op: 'set_keyframes', id: 'x2', keys: [{ t: 0, azimuth: 0 }] },
      { op: 'set_fx', id: 'x3', reverb: { room: 'hall', wet: 0.4 } },
    ],
    scene,
  );

  assert.equal(result.ok, false);
  assert.equal(issuesOf(result, PLAN_CODES.unknownSound).length, 3);
});

test('azimuth 999 is clamped to 180 instead of being dropped', () => {
  const result = validatePlan([{ op: 'update_sound', id: 's1', azimuth: 999 }], scene);

  // Klemmen ist eine Korrektur, keine stille Reparatur: sie wird als Fehler gemeldet.
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes(PLAN_CODES.outOfRange));

  const issue = issuesOf(result, PLAN_CODES.outOfRange)[0];
  assert.equal(issue.severity, 'error');
  assert.match(issue.message, /999/);

  assert.equal(result.normalized.length, 1, 'the operation must survive');
  assert.equal(result.normalized[0].azimuth, PLAN_LIMITS.azimuth.max);
  assert.equal(result.normalized[0].azimuth, 180);
});

test('every bounded field is clamped at the edge of the hearing sphere', () => {
  const result = validatePlan(
    [
      {
        op: 'add_sound',
        name: 'Krach',
        azimuth: -999,
        elevation: -300,
        distance: 0.1,
        gainDb: 40,
        spread: 500,
      },
      { op: 'set_room', widthM: 200, depthM: 1, heightM: 1000 },
      { op: 'set_fx', id: 's1', reverb: { room: 'hall', wet: 4 }, underwater: { depth: -6 } },
      { op: 'update_sound', id: 's1', gainDb: -80, distance: 900, elevation: 300 },
    ],
    scene,
  );

  assert.equal(result.ok, false);
  assert.ok(issuesOf(result, PLAN_CODES.outOfRange).length >= 10);

  const added = result.normalized[0];
  assert.equal(added.azimuth, -180);
  assert.equal(added.elevation, -90);
  assert.equal(added.distance, 0.3);
  assert.equal(added.gainDb, 6);
  assert.equal(added.spread, 100);

  const room = result.normalized[1];
  assert.equal(room.widthM, 60);
  assert.equal(room.depthM, 2, 'a 1 m room is not a room, but the intent stays quiet and small');
  assert.equal(room.heightM, 60);

  const fx = result.normalized[2];
  assert.equal(fx.reverb.wet, 1);
  assert.equal(fx.underwater.depth, 0);

  const updated = result.normalized[3];
  assert.equal(updated.gainDb, -48);
  assert.equal(updated.distance, 120);
  assert.equal(updated.elevation, 90);
});

test('unsorted keyframes are sorted and warned about', () => {
  const result = validatePlan(
    [
      {
        op: 'set_keyframes',
        id: 's1',
        keys: [
          { t: 4, azimuth: 10 },
          { t: 1, azimuth: -20 },
          { t: 2, azimuth: 0 },
        ],
      },
    ],
    scene,
  );

  assert.equal(result.ok, true, 'sorting is a warning, not a blocker');

  const issue = issuesOf(result, PLAN_CODES.keysNotSorted)[0];
  assert.ok(issue, 'keys_not_sorted must be reported');
  assert.equal(issue.severity, 'warning');

  const keys = result.normalized[0].keys;
  assert.deepEqual(
    keys.map((k) => k.t),
    [1, 2, 4],
  );
  assert.deepEqual(
    keys.map((k) => k.azimuth),
    [-20, 0, 10],
    'each key must keep its own values when moved',
  );
});

test('twelve keyframes warn but are not truncated', () => {
  const keys = Array.from({ length: 12 }, (_, i) => ({
    t: i,
    azimuth: -90 + i * 10,
  }));

  const result = validatePlan([{ op: 'set_keyframes', id: 's1', keys }], scene);

  assert.equal(result.ok, true, 'too many keys is a warning');

  const issue = issuesOf(result, PLAN_CODES.keysTooMany)[0];
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.match(issue.message, /12/);

  assert.equal(result.normalized[0].keys.length, 12);
  assert.equal(result.normalized[0].keys.length > MAX_KEYFRAMES, true);
});

test('an empty plan is an error', () => {
  const result = validatePlan([], scene);

  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), [PLAN_CODES.emptyPlan]);
  assert.equal(result.issues[0].severity, 'error');
  assert.deepEqual(result.normalized, []);
});

test('a null plan is an error, not a crash', () => {
  const result = validatePlan(null, scene);
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes(PLAN_CODES.emptyPlan));
});

test('an unknown operation is an error and is not normalized', () => {
  const result = validatePlan(
    [{ op: 'teleport_sound', id: 's1' }, { op: 'set_room', widthM: 9 }],
    scene,
  );

  assert.equal(result.ok, false);

  const issue = issuesOf(result, PLAN_CODES.unknownOp)[0];
  assert.ok(issue);
  assert.equal(issue.severity, 'error');
  assert.equal(issue.opIndex, 0);
  assert.match(issue.message, /teleport_sound/);

  // Das Lesbare bleibt, das Unlesbare nicht.
  assert.equal(result.normalized.length, 1);
  assert.equal(result.normalized[0].op, 'set_room');
});

test('deleting the last sound warns but does not block', () => {
  const result = validatePlan([{ op: 'delete_sound', id: 's1' }], {
    sounds: [{ id: 's1', name: 'Regen' }],
    room: { widthM: 8, depthM: 10, heightM: 3.2 },
  });

  assert.equal(result.ok, true, 'a warning never blocks');

  const issue = issuesOf(result, PLAN_CODES.deleteLastSound)[0];
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(result.normalized.length, 1);
});

test('deleting one of two sounds is not a warning', () => {
  const result = validatePlan([{ op: 'delete_sound', id: 's1' }], scene);
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
});

test('replacing the last sound in one plan is fine', () => {
  const result = validatePlan(
    [
      { op: 'delete_sound', id: 's1' },
      { op: 'add_sound', name: 'Vogel' },
    ],
    { sounds: [{ id: 's1', name: 'Regen' }], room: scene.room },
  );

  assert.equal(result.ok, true);
  assert.equal(issuesOf(result, PLAN_CODES.deleteLastSound).length, 0);
});

test('two updates of the same sound warn but both are kept', () => {
  const result = validatePlan(
    [
      { op: 'update_sound', id: 's1', azimuth: 10 },
      { op: 'update_sound', id: 's1', gainDb: -20 },
    ],
    scene,
  );

  assert.equal(result.ok, true);

  const issue = issuesOf(result, PLAN_CODES.duplicateId)[0];
  assert.ok(issue);
  assert.equal(issue.severity, 'warning');
  assert.equal(issue.opIndex, 1);
  assert.equal(result.normalized.length, 2);
});

test('a JSON string containing a plan is parsed', () => {
  const result = validatePlan('[{"op":"set_room","widthM":9,"heightM":3}]', scene);

  assert.equal(result.ok, true);
  assert.equal(result.normalized[0].widthM, 9);
  assert.equal(result.normalized[0].heightM, 3);
});

test('numbers delivered as strings are accepted', () => {
  const result = validatePlan([{ op: 'update_sound', id: 's1', azimuth: '45' }], scene);

  assert.equal(result.ok, true, 'a "45" is unambiguous, not an out-of-range value');
  assert.equal(result.normalized[0].azimuth, 45);
});

test('set_fx keeps null as "remove the effect"', () => {
  const result = validatePlan(
    [{ op: 'set_fx', id: 's1', reverb: null, underwater: null }],
    scene,
  );

  assert.equal(result.ok, true);
  assert.equal(result.normalized[0].reverb, null);
  assert.equal(result.normalized[0].underwater, null);
  assert.equal('material' in result.normalized[0], false, 'untouched fields stay untouched');
});

test('a missing add_sound name is reported instead of guessed', () => {
  const result = validatePlan([{ op: 'add_sound', azimuth: 10 }], scene);

  assert.equal(result.ok, false);
  assert.ok(codes(result).includes(PLAN_CODES.invalidShape));
  assert.deepEqual(result.normalized, [], 'an unnamed sound cannot be represented');
});

test('every operation kind survives a full round trip', () => {
  const result = validatePlan(
    [
      { op: 'add_sound', name: 'Vogel', azimuth: 20, elevation: 15, distance: 3, gainDb: -14, spread: 25, timbre: 'hell' },
      { op: 'update_sound', id: 's1', azimuth: -30, elevation: -5, distance: 2, gainDb: -8, spread: 10, muted: true },
      { op: 'set_keyframes', id: 's1', keys: [{ t: 0, azimuth: 0, elevation: 0, distance: 2 }] },
      { op: 'set_room', widthM: 8, depthM: 10, heightM: 3 },
      { op: 'set_fx', id: 's2', reverb: { room: 'hall', wet: 0.4 }, material: { mode: 'wood' }, thought: { amount: 0.3 } },
      { op: 'delete_sound', id: 's2' },
    ],
    scene,
  );

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.normalized.map((op) => op.op),
    ['add_sound', 'update_sound', 'set_keyframes', 'set_room', 'set_fx', 'delete_sound'],
  );
  assert.equal(result.normalized[0].timbre, 'hell');
  assert.equal(result.normalized[1].muted, true);
  assert.equal(result.normalized[4].material.mode, 'wood');
  assert.equal(result.normalized[4].thought.amount, 0.3);
});

test('garbage input never throws and always returns the documented shape', () => {
  const inputs = [
    undefined,
    null,
    42,
    'nonsense',
    {},
    [null],
    [{}],
    [{ op: 1 }],
    [{ op: 'update_sound', id: 's1', azimuth: NaN }],
    [{ op: 'update_sound', id: 's1', azimuth: Infinity }],
    [{ op: 'update_sound', id: 's1', azimuth: -Infinity }],
    [{ op: 'set_keyframes', id: 's1', keys: 'x' }],
    [{ op: 'set_keyframes', id: 's1', keys: [null, { t: 'x' }] }],
    [{ op: 'set_fx', id: 's1', reverb: 'hall' }],
    [{ op: 'set_fx', id: 's1', thought: { amount: {} } }],
    [{ op: 'add_sound', name: '   ' }],
    [{ op: 'delete_sound' }],
    ['[{"op":"set_room"}]'],
  ];

  for (const input of inputs) {
    let result;
    assert.doesNotThrow(() => {
      result = validatePlan(input, scene);
    }, `threw on ${JSON.stringify(input) ?? String(input)}`);

    assert.equal(typeof result.ok, 'boolean');
    assert.ok(Array.isArray(result.issues));
    assert.ok(Array.isArray(result.normalized));
    for (const issue of result.issues) {
      assert.ok(['error', 'warning'].includes(issue.severity));
      assert.equal(typeof issue.code, 'string');
      assert.equal(typeof issue.message, 'string');
      assert.equal(typeof issue.opIndex, 'number');
    }
    // `ok` darf nur an Fehlern hängen, nie an Warnungen.
    assert.equal(
      result.ok,
      result.issues.every((i) => i.severity !== 'error'),
    );
  }
});

test('an empty scene is a valid scene', () => {
  const result = validatePlan([{ op: 'add_sound', name: 'Regen' }], {
    sounds: [],
    room: { widthM: 6, depthM: 6, heightM: 2.8 },
  });

  assert.equal(result.ok, true);
  assert.equal(result.normalized[0].name, 'Regen');
});

test('validation is pure: no mutation, same input gives the same result', () => {
  const plan = [
    {
      op: 'set_keyframes',
      id: 's1',
      keys: [
        { t: 3, azimuth: 40 },
        { t: 1, azimuth: -10 },
      ],
    },
    { op: 'update_sound', id: 's1', azimuth: 999 },
  ];
  const frozenPlan = plan.map((op) =>
    Object.freeze(op.keys ? { ...op, keys: Object.freeze(op.keys.map((k) => Object.freeze({ ...k }))) } : { ...op }),
  );
  const frozen = Object.freeze(frozenPlan);

  const first = validatePlan(frozen, scene);
  const second = validatePlan(frozen, scene);

  assert.deepEqual(first, second, 'no hidden state');
  assert.equal(frozenPlan[0].keys[0].t, 3, 'the caller’s array must stay untouched');
});
