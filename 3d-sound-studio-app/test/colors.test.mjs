import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestForName } from '../src/agent/soundColor.ts';

test('nature sounds get their own colour, not the blue fallback', () => {
  // The blue fallback for everything is exactly what the owner complained about.
  const cases = [
    ['Lagerfeuer', '#f97316'],
    ['Grillen', '#a3e635'],
    ['Eule', '#34d399'],
    ['Bach', '#0ea5e9'],
    ['Wild im Gebüsch', '#16a34a'],
    ['Nachtwind', '#67e8f9'],
    ['Donner', '#e2e8f0'],
    ['Regen', '#3b82f6'],
  ];
  for (const [name, color] of cases) {
    const result = suggestForName(name);
    assert.equal(result.recognised, true, `${name} must be recognised`);
    assert.equal(result.color, color, `${name} must be ${color}`);
  }
});

test('related words share a family', () => {
  assert.equal(suggestForName('Fluss').timbre, 'water');
  assert.equal(suggestForName('Bach').timbre, 'water');
  assert.equal(suggestForName('Gebüsch').timbre, 'texture');
  assert.equal(suggestForName('Grille').timbre, 'pulse');
});

test('different families do not collide', () => {
  const fire = suggestForName('Feuer').color;
  const water = suggestForName('Wasser').color;
  const bird = suggestForName('Vogel').color;
  const insect = suggestForName('Grillen').color;
  assert.notEqual(fire, water);
  assert.notEqual(water, bird);
  assert.notEqual(bird, insect);
});

test('an unknown name still gets something usable', () => {
  const result = suggestForName('Xylophon aus Blech');
  assert.equal(result.recognised, false);
  assert.ok(result.timbre);
  assert.ok(result.distance > 0);
});

import { colorAvoiding } from '../src/agent/soundColor.ts';

test('an unknown name never repeats a colour already in use', () => {
  // The owner's complaint: "everything went blue". A fallback must not collide.
  const used = ['#0ea5e9'];
  const first = colorAvoiding('Xylophon', used);
  const second = colorAvoiding('Klang XYZ', [...used, first]);
  assert.notEqual(first, second, 'two unknown names must not share a fallback colour');
  assert.ok(!used.includes(first), 'the fallback must avoid taken colours');
});

test('a repeated family gets a shade, not the identical colour', () => {
  // Two fires should stay recognisably "fire" but must be distinguishable.
  const first = colorAvoiding('Lagerfeuer', []);
  const second = colorAvoiding('Feuer', [first]);
  assert.equal(first, '#f97316', 'the first fire uses the family colour');
  assert.notEqual(second, first, 'the second fire must differ');
  // Still warm: red channel stays dominant over blue.
  const rgb = Number.parseInt(second.replace('#', ''), 16);
  const r = (rgb >> 16) & 255;
  const b = rgb & 255;
  assert.ok(r > b, `the shade must stay warm, got ${second}`);
});

test('every blueprint layer gets a distinct colour within one build', () => {
  const names = ['Regen', 'Wind', 'Donner', 'Blitz'];
  const used = [];
  const colours = names.map((n) => {
    const c = colorAvoiding(n, used);
    used.push(c);
    return c;
  });
  assert.equal(new Set(colours).size, colours.length, `colours collided: ${colours.join(', ')}`);
});

test('umlauts do not break the lookup', () => {
  // "Vögel" fell through to the fallback while "Vogel" worked — a real bug seen
  // in the forest scene stress test.
  assert.equal(suggestForName('Vögel').color, suggestForName('Vogel').color);
  assert.equal(suggestForName('Blätter').color, suggestForName('Blaetter').color);
  assert.equal(suggestForName('Gebüsch').color, suggestForName('Gebuesch').color);
  assert.equal(suggestForName('Vögel').recognised, true);
});

test('three sounds from the same family get distinguishable shades', () => {
  // The street scene put "Verkehr", "Vorbeifahrt" and "Stadtgrund" all in the
  // same yellow — two of them were then impossible to tell apart on the stage.
  const used = [];
  for (const name of ['Verkehr', 'Vorbeifahrt', 'Stadtgrund']) {
    used.push(colorAvoiding(name, used));
  }
  assert.equal(new Set(used).size, 3, `shades collided: ${used.join(', ')}`);
  // They must still read as the same family: compare the red channel dominance.
  const parsed = used.map((hex) => Number.parseInt(hex.replace('#', '').slice(0, 2), 16));
  const spread = Math.max(...parsed) - Math.min(...parsed);
  assert.ok(spread < 120, `shades drifted too far apart, red spread ${spread}`);
});
