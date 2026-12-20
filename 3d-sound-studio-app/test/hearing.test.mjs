/**
 * Tests für src/audio/hearing.ts
 *
 * Node hat kein AudioBuffer/OfflineAudioContext — deshalb baut der Adapter
 * hier ein AudioBuffer-ÄHNLICHES Objekt aus Float32Array-Kanälen. Genau das
 * ist der Grund, warum das Modul den schlanken Vertrag `HearingBuffer`
 * verlangt und nicht `AudioBuffer`: dieselbe Datei läuft im Browser (mit
 * echtem AudioBuffer) und hier.
 *
 * Alle Testsignale werden im Test selbst synthetisiert — keine Dateien.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyseBuffer,
  detectMaskingRisk,
  detectOnsets,
  measureLoudness,
  measureSpectrum,
  measureStereo,
  SILENCE_FLOOR_DB,
} from '../src/audio/hearing.ts';

const SR = 48000;

/** Baut ein AudioBuffer-ähnliches Objekt aus Kanälen (Adapter, s. o.). */
function makeBuffer(channels, sampleRate = SR) {
  return {
    numberOfChannels: channels.length,
    length: channels.length > 0 ? channels[0].length : 0,
    sampleRate,
    getChannelData: (i) => channels[i],
  };
}

/** Deterministischer PRNG, damit "Rauschen" reproduzierbar bleibt. */
function rng(seed = 12345) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

/** Sinus mit Peak-Amplitude amp (amp 0.1 = -20 dBFS). */
function sine(freq, seconds, amp = 0.1, sampleRate = SR) {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

function noise(seconds, amp = 0.1, seed = 7, sampleRate = SR) {
  const n = Math.round(seconds * sampleRate);
  const rand = rng(seed);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = rand() * amp;
  return out;
}

function silence(seconds, sampleRate = SR) {
  return new Float32Array(Math.round(seconds * sampleRate));
}

/**
 * Synthetische Klatscher: Rausch-Burst mit sofortigem Attack und
 * exponentiellem Abfall. Die Hüllkurve springt bei jedem Onset von ~0 auf
 * voll und fällt dazwischen auf ~0 zurück — genau der Sprung, den ein
 * Onset-Detektor finden muss.
 */
function claps(timesSec, totalSec = 2.0, sampleRate = SR) {
  const n = Math.round(totalSec * sampleRate);
  const out = new Float32Array(n);
  const rand = rng(99);
  for (const t of timesSec) {
    const start = Math.round(t * sampleRate);
    const decay = Math.round(0.08 * sampleRate); // 80 ms Ausklang
    for (let i = 0; i < decay; i += 1) {
      const idx = start + i;
      if (idx >= n) break;
      const env = Math.exp(-6 * (i / decay));
      out[idx] += rand() * env * 0.7;
    }
  }
  return out;
}

/* ---------------------------------------------------------------- *
 * Lautheit (BS.1770 / EBU R128)
 * ---------------------------------------------------------------- */

test('1-kHz-Sinus bei -20 dBFS liegt plausibel bei ~-23 LUFS', () => {
  const buf = makeBuffer([sine(1000, 2.0)]);
  const r = measureLoudness(buf);

  // Erwartungswert: K-Weighting verstärkt 1 kHz um +0,654 dB; ein Sinus mit
  // Peak 0.1 hat mittlere Leistung 0.005; -0.691 + 10*log10(0.005*0.654²)
  // = -23,05 LUFS. Toleranz ±2 LU deckt Filter-Einschwingen und die
  // Fenster/Gate-Implementierung ab (kein Sample-genauer Normvergleich).
  // Der Bereich -24..-16 aus der Aufgabe ist damit erfüllt; er ist so weit,
  // weil er auch andere K-Weighting-Implementierungen zulassen soll.
  assert.ok(r.lufsIntegrated > -24 && r.lufsIntegrated < -16, `LUFS=${r.lufsIntegrated}`);
  assert.ok(Math.abs(r.lufsIntegrated - -23.05) < 2, `erwartet ~-23.05, war ${r.lufsIntegrated}`);
});

test('Sample-Peak und True Peak messen -20 dBFS korrekt', () => {
  const buf = makeBuffer([sine(1000, 1.0)]);
  const r = measureLoudness(buf);
  // 0.1 Peak = 20*log10(0.1) = -20 dBFS.
  assert.ok(Math.abs(r.samplePeakDb - -20) < 0.1, `samplePeak=${r.samplePeakDb}`);
  // True Peak ist nie kleiner als der Sample-Peak (Interpolation kann nur
  // zusätzliche Zwischenwerte zwischen den Samples finden).
  assert.ok(r.truePeakDb >= r.samplePeakDb - 1e-9);
});

test('lauterer Sinus ergibt lauteren LUFS-Wert (Monotonie)', () => {
  const quiet = measureLoudness(makeBuffer([sine(1000, 1.5, 0.05)]));
  const loud = measureLoudness(makeBuffer([sine(1000, 1.5, 0.2)]));
  const diff = loud.lufsIntegrated - quiet.lufsIntegrated;
  // 12 dB Pegelunterschied: die Differenz muss ~12 LU betragen.
  assert.ok(Math.abs(diff - 12) < 1.0, `Differenz=${diff} (erwartet ~12)`);
});

test('Stille liefert Sentinel statt NaN', () => {
  const r = measureLoudness(makeBuffer([silence(1.0)]));
  assert.equal(r.lufsIntegrated, SILENCE_FLOOR_DB);
  assert.equal(r.lufsShortTermMax, SILENCE_FLOOR_DB);
  assert.equal(r.truePeakDb, SILENCE_FLOOR_DB);
  assert.equal(r.samplePeakDb, SILENCE_FLOOR_DB);
  for (const v of Object.values(r)) assert.ok(Number.isFinite(v), 'kein NaN/Infinity');
});

test('sehr kurzer Buffer (< 400 ms) wird ohne NaN gemessen', () => {
  const r = measureLoudness(makeBuffer([sine(1000, 0.1)]));
  assert.ok(Number.isFinite(r.lufsIntegrated));
  assert.ok(Number.isFinite(r.lufsShortTermMax));
  assert.ok(r.lufsIntegrated > -40 && r.lufsIntegrated < 0, `LUFS=${r.lufsIntegrated}`);
});

test('leerer Buffer und Mono werden ohne Ausnahme gemessen', () => {
  const empty = measureLoudness(makeBuffer([]));
  assert.equal(empty.lufsIntegrated, SILENCE_FLOOR_DB);

  const zeroLen = { numberOfChannels: 1, length: 0, sampleRate: SR, getChannelData: () => new Float32Array(0) };
  assert.equal(measureLoudness(zeroLen).lufsIntegrated, SILENCE_FLOOR_DB);
});

test('Stereo-Sinus gleicher Lautheit wie Mono ergibt gleichen LUFS', () => {
  // Beide Kanäle identisch: BS.1770 summiert die Kanäle, ein doppelter
  // identischer Kanal bedeutet +3 dB Leistung pro Kanalgewicht — aber weil
  // jeder Kanal dieselbe Leistung hat, steigt das Ergebnis um ~3 LU.
  const mono = measureLoudness(makeBuffer([sine(1000, 1.5)]));
  const stereo = measureLoudness(makeBuffer([sine(1000, 1.5), sine(1000, 1.5)]));
  const delta = stereo.lufsIntegrated - mono.lufsIntegrated;
  assert.ok(Math.abs(delta - 3.01) < 0.6, `Delta=${delta} (erwartet ~3.0 bei zwei gleichen Kanälen)`);
});

/* ---------------------------------------------------------------- *
 * Spektrum
 * ---------------------------------------------------------------- */

test('1-kHz-Sinus: Spektralzentroid liegt bei ~1 kHz', () => {
  const s = measureSpectrum(makeBuffer([sine(1000, 1.0)]));
  assert.ok(Math.abs(s.centroidHz - 1000) < 120, `centroid=${s.centroidHz}`);
  // Rolloff eines reinen Sinus liegt auf derselben Frequenz (85 % der
  // Energie stecken in genau einer Spektrallinie).
  assert.ok(Math.abs(s.rolloffHz - 1000) < 130, `rolloff=${s.rolloffHz}`);
});

test('Sinus ist tonal (flatness ~0), Rauschen ist rauschhaft (flatness >> 0)', () => {
  const tonal = measureSpectrum(makeBuffer([sine(1000, 1.0)]));
  const noisy = measureSpectrum(makeBuffer([noise(1.0)]));
  assert.ok(tonal.flatness < 0.05, `flatness Sinus=${tonal.flatness}`);
  assert.ok(noisy.flatness > 0.2, `flatness Rauschen=${noisy.flatness}`);
  assert.ok(noisy.flatness > tonal.flatness * 10, 'Rauschen muss deutlich flacher sein als ein Sinus');
});

test('höherer Sinus hat höheren Centroid (Helligkeit)', () => {
  const low = measureSpectrum(makeBuffer([sine(300, 1.0)]));
  const high = measureSpectrum(makeBuffer([sine(5000, 1.0)]));
  assert.ok(high.centroidHz > low.centroidHz * 3, `${low.centroidHz} -> ${high.centroidHz}`);
});

test('Spektrum liefert 24 Bark-Bänder mit endlichen Pegeln', () => {
  const s = measureSpectrum(makeBuffer([sine(1000, 1.0)]));
  assert.equal(s.bands.length, 24);
  for (const band of s.bands) {
    assert.ok(Number.isFinite(band.hz) && band.hz >= 0);
    assert.ok(Number.isFinite(band.db), 'Bandpegel darf nicht NaN sein');
  }
  // Der 1-kHz-Sinus muss das Band um 1 kHz dominieren.
  const loudest = s.bands.reduce((a, b) => (b.db > a.db ? b : a));
  assert.ok(loudest.hz > 700 && loudest.hz < 1500, `lautestes Band bei ${loudest.hz} Hz`);
});

test('Spektrum von Stille und von einem 1-Sample-Buffer bleibt endlich', () => {
  const silent = measureSpectrum(makeBuffer([silence(0.5)]));
  assert.equal(silent.centroidHz, 0);
  assert.equal(silent.rolloffHz, 0);
  assert.ok(Number.isFinite(silent.flatness));
  assert.equal(silent.bands.length, 24);

  const tiny = measureSpectrum(makeBuffer([new Float32Array([0.5])]));
  assert.ok(Number.isFinite(tiny.centroidHz) && Number.isFinite(tiny.flatness));
});

/* ---------------------------------------------------------------- *
 * Stereo
 * ---------------------------------------------------------------- */

test('identische Kanäle: Korrelation 1.0, Breite Sentinel, mono-kompatibel', () => {
  const ch = noise(1.0, 0.2);
  const r = measureStereo(makeBuffer([ch, ch]));
  assert.ok(Math.abs(r.correlation - 1) < 1e-6, `correlation=${r.correlation}`);
  // Side = 0 -> keine Seitenenergie -> Sentinel statt -Infinity.
  assert.equal(r.widthDb, SILENCE_FLOOR_DB);
  assert.equal(r.monoCompatible, true);
});

test('invertierte Kanäle: Korrelation -1.0 und NICHT mono-kompatibel', () => {
  const ch = noise(1.0, 0.2);
  const inverted = new Float32Array(ch.length);
  for (let i = 0; i < ch.length; i += 1) inverted[i] = -ch[i];
  const r = measureStereo(makeBuffer([ch, inverted]));
  assert.ok(Math.abs(r.correlation - -1) < 1e-6, `correlation=${r.correlation}`);
  assert.equal(r.monoCompatible, false, 'gegenphasiges Material löscht sich beim Folddown aus');
});

test('unkorreliertes Stereo hat Korrelation ~0 und positive Breite', () => {
  const r = measureStereo(makeBuffer([noise(1.0, 0.2, 11), noise(1.0, 0.2, 22)]));
  assert.ok(Math.abs(r.correlation) < 0.1, `correlation=${r.correlation}`);
  // Breite = 10*log10(E_side/E_mid) ≈ 0 dB bei unkorrelierten Signalen
  // gleicher Energie; jedenfalls messbar über dem Sentinel.
  assert.ok(r.widthDb > -10, `widthDb=${r.widthDb}`);
  assert.equal(r.monoCompatible, true, 'unkorreliertes Material verliert beim Folddown nur ~3 dB');
});

test('Mono-Buffer ist per Definition mono-kompatibel', () => {
  const r = measureStereo(makeBuffer([noise(0.5)]));
  assert.equal(r.correlation, 1);
  assert.equal(r.monoCompatible, true);
  assert.equal(r.widthDb, SILENCE_FLOOR_DB);
});

test('stille Stereokanäle ergeben keine NaN', () => {
  const r = measureStereo(makeBuffer([silence(0.3), silence(0.3)]));
  assert.ok(Number.isFinite(r.correlation));
  assert.ok(Number.isFinite(r.widthDb));
});

/* ---------------------------------------------------------------- *
 * Onsets
 * ---------------------------------------------------------------- */

test('drei Klatscher werden als drei Onsets erkannt', () => {
  const times = [0.2, 0.9, 1.6];
  const buf = makeBuffer([claps(times)]);
  const r = detectOnsets(buf);

  assert.equal(r.onsetsSec.length, 3, `erkannt: ${JSON.stringify(r.onsetsSec)}`);
  for (let i = 0; i < times.length; i += 1) {
    // Toleranz 60 ms: Hop ist 10 ms, das Analysefenster ~23 ms, plus
    // Einschwingverhalten des Flusses über den ersten Frame.
    assert.ok(
      Math.abs(r.onsetsSec[i] - times[i]) < 0.06,
      `Onset ${i}: erwartet ${times[i]}, gemessen ${r.onsetsSec[i]}`,
    );
  }
  // Dichte = 3 Onsets / 2 s.
  assert.ok(Math.abs(r.density - 1.5) < 0.05, `density=${r.density}`);
});

test('Stille erzeugt keine Onsets', () => {
  const r = detectOnsets(makeBuffer([silence(2.0)]));
  assert.deepEqual(r.onsetsSec, []);
  assert.equal(r.density, 0);
});

test('ein einzelner Sinus hat keinen Onset', () => {
  const r = detectOnsets(makeBuffer([sine(440, 1.0)]));
  assert.equal(r.onsetsSec.length, 0, `unerwartete Onsets: ${JSON.stringify(r.onsetsSec)}`);
});

test('sehr kurzer Buffer und leerer Buffer liefern leere Onset-Liste', () => {
  assert.deepEqual(detectOnsets(makeBuffer([sine(1000, 0.01)])).onsetsSec, []);
  assert.deepEqual(detectOnsets(makeBuffer([])).onsetsSec, []);
});

/* ---------------------------------------------------------------- *
 * Maskierung
 * ---------------------------------------------------------------- */

test('Bass und Dialog im selben Band: hohes Maskierungsrisiko', () => {
  // Beide Signale liegen bei 1 kHz — sie können sich nicht ausweichen.
  const a = makeBuffer([sine(1000, 1.0, 0.5)]);
  const b = makeBuffer([sine(1000, 1.0, 0.02)]);
  const r = detectMaskingRisk(a, b);
  assert.equal(r.bands.length, 24);
  assert.ok(r.risk === 'high' || r.risk === 'medium', `risk=${r.risk}`);
  assert.ok(r.worstBandHz > 500 && r.worstBandHz < 2000, `worstBand=${r.worstBandHz}`);
  for (const band of r.bands) assert.ok(Number.isFinite(band.overlapDb));
});

test('Bass und Höhen sind spektral getrennt: geringes Risiko', () => {
  const bass = makeBuffer([sine(80, 1.0, 0.5)]);
  const highs = makeBuffer([sine(6000, 1.0, 0.5)]);
  const r = detectMaskingRisk(bass, highs);
  assert.equal(r.risk, 'low', `risk=${r.risk}, worst=${r.worstBandHz}Hz/${JSON.stringify(r.bands.map((b) => Math.round(b.overlapDb)))}`);
});

test('Maskierung mit Stille ist immer low und NaN-frei', () => {
  const r = detectMaskingRisk(makeBuffer([silence(0.5)]), makeBuffer([sine(1000, 0.5)]));
  assert.equal(r.risk, 'low');
  for (const band of r.bands) assert.ok(Number.isFinite(band.overlapDb));
});

/* ---------------------------------------------------------------- *
 * Gesamt-Report
 * ---------------------------------------------------------------- */

test('analyseBuffer liefert version hearing/1 und ist JSON-fähig', () => {
  const report = analyseBuffer(makeBuffer([sine(1000, 1.0), sine(1000, 1.0)]));
  assert.equal(report.version, 'hearing/1');
  assert.equal(report.sampleRate, SR);
  assert.equal(report.numberOfChannels, 2);
  assert.ok(Math.abs(report.durationSec - 1.0) < 1e-6);
  assert.equal(report.silent, false);

  // JSON-Roundtrip: JSON kennt kein NaN/Infinity — ein solcher Wert würde
  // stillschweigend zu null. Deshalb hier hart geprüft.
  const json = JSON.parse(JSON.stringify(report));
  assert.deepEqual(json, report, 'Report darf keine NaN/Infinity enthalten');
  assert.ok(report.warnings.includes('shorterThan3sShortTerm'));
});

test('analyseBuffer erkennt Stille und markiert sie', () => {
  const report = analyseBuffer(makeBuffer([silence(0.5), silence(0.5)]));
  assert.equal(report.silent, true);
  assert.ok(report.warnings.includes('silent'));
  assert.equal(report.loudness.lufsIntegrated, SILENCE_FLOOR_DB);
  assert.deepEqual(report.onsets.onsetsSec, []);
  assert.equal(report.stereo.correlation, 0, 'Stille hat keine Korrelation -> definierter 0-Wert');
  const json = JSON.parse(JSON.stringify(report));
  assert.deepEqual(json, report);
});

test('analyseBuffer kommt mit Mono und 100 ms klar', () => {
  const report = analyseBuffer(makeBuffer([sine(440, 0.1)]));
  assert.equal(report.numberOfChannels, 1);
  assert.ok(report.warnings.includes('mono'));
  assert.ok(report.warnings.includes('shorterThan400msBlock'));
  assert.ok(Number.isFinite(report.loudness.lufsIntegrated));
  const json = JSON.parse(JSON.stringify(report));
  assert.deepEqual(json, report);
});

test('analyseBuffer überlebt kaputte Eingaben (NaN-Samples, kein Kanal)', () => {
  const broken = new Float32Array(1000);
  broken[10] = NaN;
  broken[20] = Infinity;
  const r1 = analyseBuffer(makeBuffer([broken]));
  assert.ok(Number.isFinite(r1.loudness.samplePeakDb));
  assert.ok(Number.isFinite(r1.spectrum.centroidHz));

  const none = analyseBuffer({ numberOfChannels: 0, length: 0, sampleRate: 0, getChannelData: () => new Float32Array(0) });
  assert.equal(none.version, 'hearing/1');
  assert.ok(none.warnings.includes('invalidSampleRate'));
  assert.equal(none.loudness.lufsIntegrated, SILENCE_FLOOR_DB);
});
