import test from 'node:test';
import assert from 'node:assert/strict';
import { BLUEPRINTS, findBlueprint, blueprintIndex } from '../src/agent/blueprints.ts';
import { buildBlueprintScene } from '../src/agent/blueprintBuild.ts';

test('every blueprint resolves to layers', () => {
  for (const bp of BLUEPRINTS) {
    const built = buildBlueprintScene(bp.id);
    assert.ok(built, `${bp.id} must resolve`);
    assert.equal(built.layers.length, bp.layers.length, `${bp.id}: every layer must resolve`);
  }
});

test('the focus layer is the loudest in every blueprint', () => {
  for (const bp of BLUEPRINTS) {
    const built = buildBlueprintScene(bp.id);
    const focus = built.layers.find((l) => l.role === bp.focusRole);
    assert.ok(focus, `${bp.id}: focus role ${bp.focusRole} must exist`);
    const loudest = built.layers.reduce((a, b) => (a.gainDb >= b.gainDb ? a : b));
    assert.equal(loudest.role, focus.role, `${bp.id}: ${loudest.role} is louder than the focus ${focus.role}`);
  }
});

test('all resolved poses stay inside legal ranges', () => {
  for (const bp of BLUEPRINTS) {
    const built = buildBlueprintScene(bp.id);
    for (const layer of built.layers) {
      assert.ok(Math.abs(layer.pose.azimuth) <= 180, `${bp.id}/${layer.name}: azimuth in range`);
      assert.ok(Math.abs(layer.pose.elevation) <= 90, `${bp.id}/${layer.name}: elevation in range`);
      assert.ok(layer.pose.distance >= 0.3 && layer.pose.distance <= 120, `${bp.id}/${layer.name}: distance in range`);
      assert.ok(layer.gainDb <= 6 && layer.gainDb >= -48, `${bp.id}/${layer.name}: gain in range`);
    }
  }
});

test('front placement really is front (azimuth near 0)', () => {
  const built = buildBlueprintScene('campfire');
  const fire = built.layers.find((l) => l.role === 'feuer');
  assert.equal(fire.pose.azimuth, 0, 'a fire "in front of me" must sit at azimuth 0');
});

test('background layers sit behind or to the side, never in the focus spot', () => {
  const built = buildBlueprintScene('thunderstorm');
  const rain = built.layers.find((l) => l.role === 'regen');
  assert.ok(Math.abs(rain.pose.azimuth) > 45, 'rain must not sit dead centre');
  assert.ok(rain.gainDb < -10, 'rain must sit clearly under the focus');
});

test('unknown blueprint id returns null instead of a guess', () => {
  assert.equal(buildBlueprintScene('does-not-exist'), null);
});

test('findBlueprint matches by id and by keyword', () => {
  assert.equal(findBlueprint('thunderstorm').id, 'thunderstorm');
  assert.equal(findBlueprint('es gewittert').id, 'thunderstorm');
  assert.equal(findBlueprint('lagerfeuer').id, 'campfire');
});

test('the index lists every blueprint for the tool description', () => {
  const index = blueprintIndex();
  for (const bp of BLUEPRINTS) assert.ok(index.includes(bp.id));
});

test('moving layers are marked so the agent adds keyframes', () => {
  const built = buildBlueprintScene('thunderstorm');
  const thunder = built.layers.find((l) => l.role === 'donner');
  assert.equal(thunder.moving, true, 'thunder should travel');
});

test('warnings are surfaced, not swallowed', () => {
  const built = buildBlueprintScene('campfire');
  assert.ok(built.warnings.some((w) => /geortet/i.test(w)), 'a rear layer must report localisation loss');
});

test('a moving layer ships with keyframes, not just a flag', () => {
  const built = buildBlueprintScene('thunderstorm');
  const thunder = built.layers.find((l) => l.role === 'donner');
  assert.ok(thunder.keyframes, 'thunder must carry keyframes');
  assert.equal(thunder.keyframes.length, 2);
  assert.equal(thunder.keyframes[0].t, 0);
  assert.ok(thunder.keyframes[1].t > thunder.keyframes[0].t, 'keys must advance in time');
  const travel = Math.abs(thunder.keyframes[1].azimuth - thunder.keyframes[0].azimuth);
  assert.ok(travel >= 90, `a travelling layer must actually cross the field, got ${travel} deg`);
});

test('the car pass-by also travels', () => {
  const built = buildBlueprintScene('street');
  const car = built.layers.find((l) => l.role === 'vorbeifahrt');
  assert.ok(car.keyframes && car.keyframes.length === 2);
  const travel = Math.abs(car.keyframes[1].azimuth - car.keyframes[0].azimuth);
  assert.ok(travel >= 90, `pass-by must cross the field, got ${travel} deg`);
});

test('static layers carry no keyframes at all', () => {
  const built = buildBlueprintScene('interior_room');
  for (const layer of built.layers) {
    assert.equal(layer.keyframes, undefined, `${layer.name} must stay static`);
  }
});

test('each scene has at most one broad element, so ambiences do not mask each other', () => {
  // The hearing critique flagged "three wide layers where one would do". That is
  // a real masking risk, so the blueprints must not ship it.
  for (const bp of BLUEPRINTS) {
    const built = buildBlueprintScene(bp.id);
    const wide = built.layers.filter((l) => l.spread >= 70);
    assert.ok(
      wide.length <= 1,
      `${bp.id}: ${wide.length} broad layers (${wide.map((w) => `${w.name}=${w.spread}`).join(', ')}) — only one is allowed`,
    );
  }
});

test('every scene keeps a clear focus that is louder than the bed', () => {
  for (const bp of BLUEPRINTS) {
    const built = buildBlueprintScene(bp.id);
    const focus = built.layers.find((l) => l.role === bp.focusRole);
    const bed = built.layers.filter((l) => l.role !== bp.focusRole);
    for (const layer of bed) {
      assert.ok(
        focus.gainDb > layer.gainDb,
        `${bp.id}: focus ${focus.role} (${focus.gainDb} dB) must beat ${layer.role} (${layer.gainDb} dB)`,
      );
    }
  }
});
