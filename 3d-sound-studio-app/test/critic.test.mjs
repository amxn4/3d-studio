import test from 'node:test';
import assert from 'node:assert/strict';
import {
  critiqueMix,
  CRITIC_CODES,
  CRITIC_THRESHOLDS,
} from '../src/agent/critic.ts';

/** Ein gesunder Sound: messbar, sauber, gestaffelt. */
const healthy = {
  id: 's1',
  name: 'Regen',
  gainDb: -18,
  distance: 6,
  spread: 60,
  lufsIntegrated: -22,
  truePeakDb: -6,
  correlation: 0.2,
  widthDb: -12,
};

const lead = {
  id: 's2',
  name: 'Stimme',
  gainDb: -6,
  distance: 1.2,
  spread: 15,
  lufsIntegrated: -16,
  truePeakDb: -3,
  correlation: 0.6,
  widthDb: -20,
};

const findingsOf = (critique, code) => critique.findings.filter((f) => f.code === code);

test('a healthy mix is ok with no findings', () => {
  const critique = critiqueMix([healthy, lead]);

  assert.equal(critique.level, 'ok');
  assert.deepEqual(critique.findings, []);
});

test('clipping fails and suggests the exact dB reduction', () => {
  const critique = critiqueMix([
    { ...healthy, id: 's9', name: 'Bass', gainDb: -2, lufsIntegrated: -14, truePeakDb: 1.5 },
  ]);

  assert.equal(critique.level, 'fail');

  const finding = findingsOf(critique, CRITIC_CODES.clipping)[0];
  assert.ok(finding, 'clipping must be reported');
  assert.match(finding.message, /Bass/);
  assert.match(finding.message, /1\.5/);

  // Empfehlung muss eine Zahl enthalten, nicht "Pegel anpassen".
  assert.ok(finding.suggestion, 'a suggestion is mandatory');
  // Senken um (peak + 1) dB: 1.5 - (-1) = 2.5 dB
  assert.match(finding.suggestion, /2\.5 dB/);
  // Zielgain: -2 - 2.5 = -4.5 dB
  assert.match(finding.suggestion, /-4\.5 dB/);
});

test('a true peak exactly on the ceiling does not clip', () => {
  const critique = critiqueMix([
    { ...healthy, truePeakDb: CRITIC_THRESHOLDS.truePeakCeilingDb },
  ]);
  assert.equal(findingsOf(critique, CRITIC_CODES.clipping).length, 0);
  assert.equal(critique.level, 'ok');
});

test('everything in the middle is a mono collapse', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', correlation: 0.995 },
    { ...lead, id: 'b', name: 'B', correlation: 0.999 },
  ]);

  assert.equal(critique.level, 'warn');

  const finding = findingsOf(critique, CRITIC_CODES.monoCollapse)[0];
  assert.ok(finding, 'mono_collapse must be reported');
  assert.equal(findingsOf(critique, CRITIC_CODES.monoCollapse).length, 1, 'one finding, not one per sound');
  assert.match(finding.message, /2 von 2/);
  assert.match(finding.message, /A/);
  assert.match(finding.message, /0\.98/);

  // Konkrete Zahlen: Richtungsvorschlag mit Grad und neuer Breite.
  assert.match(finding.suggestion, /azimuth/);
  assert.match(finding.suggestion, /\d+°/);
  assert.match(finding.suggestion, /spread/);
});

test('a single centred sound is not a mono collapse', () => {
  // Bei einem Sound ist Mono normal — es gibt nichts, wogegen es stehen könnte.
  const critique = critiqueMix([{ ...healthy, correlation: 1 }]);
  assert.equal(findingsOf(critique, CRITIC_CODES.monoCollapse).length, 0);
});

test('negative correlation fails as a phase risk', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', correlation: -0.5 },
    { ...lead, id: 'b', name: 'B', correlation: 0.1 },
  ]);

  assert.equal(critique.level, 'fail');

  const finding = findingsOf(critique, CRITIC_CODES.phaseRisk)[0];
  assert.ok(finding);
  assert.match(finding.message, /A/);
  assert.match(finding.message, /-0\.5/);
  assert.match(finding.suggestion, /spread/);
});

test('everything wide loses its anchor', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', spread: 85 },
    { ...lead, id: 'b', name: 'B', spread: 95 },
  ]);

  assert.equal(critique.level, 'warn');

  const finding = findingsOf(critique, CRITIC_CODES.spreadEverythingWide)[0];
  assert.ok(finding);
  assert.match(finding.message, /2/);
  assert.match(finding.suggestion, /spread 85 auf \d+/);
});

test('one wide sound is fine as long as it is not everything', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', spread: 90 },
    { ...lead, id: 'b', name: 'B', spread: 15 },
  ]);
  assert.equal(findingsOf(critique, CRITIC_CODES.spreadEverythingWide).length, 0);
});

test('no level hierarchy is a warning with a concrete target level', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', gainDb: -10, lufsIntegrated: -20 },
    { ...lead, id: 'b', name: 'B', gainDb: -11.5, lufsIntegrated: -18 },
  ]);

  assert.equal(critique.level, 'warn');

  const finding = findingsOf(critique, CRITIC_CODES.noHeadroom)[0];
  assert.ok(finding);
  assert.match(finding.message, /1\.5 dB/);
  assert.match(finding.message, /keine Pegelstaffelung/);

  // A bleibt bei -10, B soll auf -13 (Mindestabstand 3 dB).
  assert.match(finding.suggestion, /-13\.0 dB/);
});

test('three decibels of separation is enough', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', gainDb: -10 },
    { ...lead, id: 'b', name: 'B', gainDb: -13 },
  ]);
  assert.equal(findingsOf(critique, CRITIC_CODES.noHeadroom).length, 0);
});

test('a mix that is too quiet everywhere gets a raise suggestion', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', lufsIntegrated: -38 },
    { ...lead, id: 'b', name: 'B', lufsIntegrated: -34, gainDb: -6 },
  ]);

  const finding = findingsOf(critique, CRITIC_CODES.tooQuiet)[0];
  assert.ok(finding);
  assert.match(finding.message, /-30/);
  assert.match(finding.message, /-34/);
  // Anheben um (-30) - (-34) = +4 dB
  assert.match(finding.suggestion, /\+4\.0 dB/);
});

test('one loud element keeps the mix from being too quiet', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', lufsIntegrated: -38 },
    { ...lead, id: 'b', name: 'B', lufsIntegrated: -12, gainDb: -6 },
  ]);
  assert.equal(findingsOf(critique, CRITIC_CODES.tooQuiet).length, 0);
});

test('missing measurements warn instead of failing, and never crash', () => {
  const critique = critiqueMix([
    { id: 'n1', name: 'Ohne Messung', gainDb: -12, distance: 4, spread: 40 },
    { id: 'n2', name: 'Auch ohne', gainDb: -20, distance: 9, spread: 70 },
  ]);

  assert.equal(critique.level, 'warn', 'unmeasurable is a warn, never a fail');

  const unmeasurable = findingsOf(critique, CRITIC_CODES.unmeasurable);
  assert.equal(unmeasurable.length, 2);
  for (const finding of unmeasurable) {
    assert.match(finding.message, /lufsIntegrated/);
    assert.ok(finding.suggestion);
  }

  // Kein Clipping, keine Phase, keine "zu leise"-Aussage ohne Messwerte.
  assert.equal(findingsOf(critique, CRITIC_CODES.clipping).length, 0);
  assert.equal(findingsOf(critique, CRITIC_CODES.phaseRisk).length, 0);
  assert.equal(findingsOf(critique, CRITIC_CODES.tooQuiet).length, 0);
  assert.equal(findingsOf(critique, CRITIC_CODES.noHeadroom).length, 0);
});

test('an empty measurement list is ok, not a crash', () => {
  const critique = critiqueMix([]);
  assert.equal(critique.level, 'ok');
  assert.deepEqual(critique.findings, []);
});

test('NaN and Infinity count as unmeasured, not as values', () => {
  const critique = critiqueMix([
    { id: 'x', name: 'Kaputt', gainDb: NaN, distance: 3, spread: 20, lufsIntegrated: NaN, truePeakDb: NaN, correlation: NaN },
    { id: 'y', name: 'Endlos', gainDb: Infinity, distance: 3, spread: 20, lufsIntegrated: -20, truePeakDb: -Infinity, correlation: Infinity },
  ]);

  // Ein NaN-Peak darf kein Clipping erzeugen, eine Infinity-Korrelation keine
  // Monokollaps-Warnung vortäuschen.
  assert.equal(findingsOf(critique, CRITIC_CODES.clipping).length, 0);
  assert.equal(findingsOf(critique, CRITIC_CODES.monoCollapse).length, 0);
  assert.equal(findingsOf(critique, CRITIC_CODES.phaseRisk).length, 0);
  // Kaputt hat keinen brauchbaren LUFS-Wert -> unmeasurable.
  assert.equal(findingsOf(critique, CRITIC_CODES.unmeasurable).length, 1);
  assert.equal(critique.level, 'warn');
});

test('clipping wins over every warning in the overall level', () => {
  const critique = critiqueMix([
    { ...healthy, id: 'a', name: 'A', truePeakDb: 3, spread: 90, lufsIntegrated: -35 },
    { ...lead, id: 'b', name: 'B', correlation: 0.999, spread: 95, lufsIntegrated: -34 },
  ]);

  assert.equal(critique.level, 'fail');
  assert.ok(findingsOf(critique, CRITIC_CODES.clipping).length > 0);
  assert.ok(findingsOf(critique, CRITIC_CODES.monoCollapse).length > 0);
});

test('every finding carries a code, a message and a number in the suggestion', () => {
  const messy = [
    { id: 'a', name: 'A', gainDb: -12, distance: 2, spread: 90, lufsIntegrated: -34, truePeakDb: 2, correlation: 0.999 },
    { id: 'b', name: 'B', gainDb: -13, distance: 2, spread: 90, lufsIntegrated: -35, truePeakDb: -2, correlation: -0.4 },
    { id: 'c', name: 'C', gainDb: -13, distance: 2, spread: 90 },
  ];

  const critique = critiqueMix(messy);

  assert.ok(critique.findings.length >= 5, 'the messy mix must produce several findings');
  for (const finding of critique.findings) {
    assert.equal(typeof finding.code, 'string');
    assert.ok(finding.code.length > 0);
    assert.equal(typeof finding.message, 'string');
    assert.ok(finding.message.length > 0);
    assert.ok(finding.suggestion, `finding ${finding.code} needs a suggestion`);
    assert.match(
      finding.suggestion,
      /\d/,
      `finding ${finding.code} must propose a number, not "adjust the level"`,
    );
  }
});

test('the critique is pure and order independent', () => {
  const a = { ...healthy, id: 'a', name: 'A', gainDb: -10, truePeakDb: 2 };
  const b = { ...lead, id: 'b', name: 'B', gainDb: -10.5 };

  const forward = critiqueMix([a, b]);
  const backward = critiqueMix([b, a]);

  assert.equal(forward.level, backward.level);
  assert.deepEqual(
    forward.findings.map((f) => f.code).sort(),
    backward.findings.map((f) => f.code).sort(),
  );
  // Der Eingang bleibt unverändert.
  assert.equal(a.gainDb, -10);
  assert.equal(a.truePeakDb, 2);
});

test('a single sound can still fail on clipping', () => {
  const critique = critiqueMix([
    { id: 'one', name: 'Einzelsound', gainDb: 0, distance: 1, spread: 20, lufsIntegrated: -12, truePeakDb: 0.5, correlation: 1 },
  ]);

  assert.equal(critique.level, 'fail');
  const finding = findingsOf(critique, CRITIC_CODES.clipping)[0];
  assert.match(finding.suggestion, /1\.5 dB/);
});
