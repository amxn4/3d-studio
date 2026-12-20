/**
 * hearing.ts — "gute Ohren" für einen KI-Agenten.
 *
 * Misst aus echtem Browser-Audio (AudioBuffer bzw. HearingBuffer) Kennzahlen,
 * die man auch hört: Lautheit nach ITU-R BS.1770 / EBU R128, spektrale
 * Helligkeit und Rauschhaftigkeit, Stereo-Breite und Monokompatibilität,
 * Transienten-Dichte und Maskierungsrisiko zwischen zwei Signalen.
 *
 * Bewusste Eigenschaften:
 *  - Reines TypeScript + eigene Mathe (eigene Radix-2-FFT, eigene Biquads).
 *    Keine zusätzlichen npm-Pakete, keine Copyleft-Abhängigkeiten.
 *  - Läuft ohne Web-Audio-API (also auch in Node), weil nur der schlanke
 *    `HearingBuffer`-Vertrag verlangt wird. Ein echter `AudioBuffer` erfüllt
 *    diesen Vertrag strukturell und kann direkt übergeben werden.
 *  - Keine NaN, keine Infinity: Werte unterhalb der Hörbarkeit liegen auf dem
 *    Sentinel `SILENCE_FLOOR_DB` (-120 dB/LUFS). Das hält den Report
 *    JSON-fähig (JSON kennt kein -Infinity; es würde zu `null` werden).
 *
 * Einheiten: dB = dBFS (Sample-Pegel), dBTP = True Peak, LUFS = Loudness,
 * Hz = Frequenz, dB/Hz-Bänder = Bandpegel als 10·log10(Summe der Leistung).
 *
 * Report-Version: 'hearing/1'
 */

/** Pegel, den alle Messungen als "unhörbar/Stille" melden (statt -Infinity). */
export const SILENCE_FLOOR_DB = -120;

/** Kleinste positive Leistung, damit Logarithmen nie -Infinity erzeugen. */
const EPS = 1e-24;

/* ------------------------------------------------------------------ *
 * Öffentliche Typen
 * ------------------------------------------------------------------ */

/**
 * Minimaler Vertrag an ein Audiobuffer-Objekt.
 *
 * Absichtlich NICHT `AudioBuffer`, damit das Modul in Node (ohne Web Audio)
 * testbar ist. Ein `AudioBuffer` aus der Web-Audio-API passt strukturell
 * hinein; im Test genügt ein Objekt aus Float32Array-Kanälen.
 */
export interface HearingBuffer {
  /** Anzahl Kanäle (>= 1). */
  readonly numberOfChannels: number;
  /** Anzahl Samples pro Kanal. */
  readonly length: number;
  /** Abtastrate in Hz. */
  readonly sampleRate: number;
  /** Liefert die Rohdaten eines Kanals (Werte nominal -1..1). */
  getChannelData(channel: number): Float32Array;
}

/** Ergebnis von `measureLoudness` (ITU-R BS.1770-5 / EBU R128). */
export interface LoudnessResult {
  /** Integrated Loudness über den ganzen Buffer in LUFS (Gate -70 LUFS / -10 LU). */
  lufsIntegrated: number;
  /** Maximum der 3-s-Kurzzeitlautheit in LUFS (EBU-Modus "short-term"). */
  lufsShortTermMax: number;
  /** True Peak in dBTP (4× Oversampling, lineare Interpolation). */
  truePeakDb: number;
  /** Größter roher Sample-Wert in dBFS (ungesampelt). */
  samplePeakDb: number;
}

/** Ein Bark-Band mit Mittenfrequenz und Pegel. */
export interface BandLevel {
  /** Mittenfrequenz des Bandes in Hz. */
  hz: number;
  /** Bandpegel in dB (10·log10 der summierten Leistung). */
  db: number;
}

/** Ergebnis von `measureSpectrum`. */
export interface SpectrumResult {
  /** Spektraler Schwerpunkt ("Helligkeit") in Hz. */
  centroidHz: number;
  /** Frequenz, unter der 85 % der Spektralenergie liegen, in Hz. */
  rolloffHz: number;
  /** Geometrisches/arithmetisches Mittel der Leistung: ~0 tonal, ~1 rauschhaft. */
  flatness: number;
  /** 24 Bark-Bandpegel (0 .. ~15,5 kHz und darüber). */
  bands: BandLevel[];
}

/** Ergebnis von `measureStereo`. */
export interface StereoResult {
  /** Breite 10·log10(E_side / E_mid) in dB; Mono/Side-frei = Sentinel. */
  widthDb: number;
  /** Pearson-Korrelation L/R: 1 identisch, 0 unkorreliert, -1 gegenphasig. */
  correlation: number;
  /** true, wenn der Mono-Folddown weder lauter wird noch stark auslöscht. */
  monoCompatible: boolean;
}

/** Ergebnis von `detectOnsets`. */
export interface OnsetResult {
  /** Onset-Zeiten in Sekunden, aufsteigend. */
  onsetsSec: number[];
  /** Onsets pro Sekunde (0 bei Stille oder zu kurzem Buffer). */
  density: number;
}

/** Ergebnis von `detectMaskingRisk`. */
export interface MaskingResult {
  /** Pro Bark-Band: wie weit das leise Signal unter der Mithörschwelle liegt. */
  bands: Array<{ hz: number; overlapDb: number }>;
  /** Gesamturteil über alle Bänder. */
  risk: 'low' | 'medium' | 'high';
  /** Mittenfrequenz des am stärksten verdeckten Bandes in Hz (0 = keins). */
  worstBandHz: number;
}

/** Bündel-Report, wie ihn ein Agent als Tool-Ergebnis bekommt. */
export interface HearingReport {
  version: 'hearing/1';
  sampleRate: number;
  numberOfChannels: number;
  durationSec: number;
  /** true, wenn alle Samples (praktisch) null sind. */
  silent: boolean;
  loudness: LoudnessResult;
  spectrum: SpectrumResult;
  stereo: StereoResult;
  onsets: OnsetResult;
  /** Hinweise für den Agenten (z. B. "mono", "bufferShorterThanAnalysisWindow"). */
  warnings: string[];
}

/* ------------------------------------------------------------------ *
 * Kleine Helfer: Robustheit
 * ------------------------------------------------------------------ */

/** Ersetzt nicht-endliche Werte durch einen definierten Fallback. */
function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** dB aus einem Leistungswert; 0 oder negativ -> Sentinel. */
function powerToDb(power: number): number {
  if (!Number.isFinite(power) || power <= EPS) return SILENCE_FLOOR_DB;
  const db = 10 * Math.log10(power);
  return Number.isFinite(db) ? Math.max(SILENCE_FLOOR_DB, db) : SILENCE_FLOOR_DB;
}

/** dB aus einem Amplitudenwert; 0 -> Sentinel. */
function ampToDb(amplitude: number): number {
  const a = Math.abs(amplitude);
  if (!Number.isFinite(a) || a <= 1e-12) return SILENCE_FLOOR_DB;
  const db = 20 * Math.log10(a);
  return Number.isFinite(db) ? Math.max(SILENCE_FLOOR_DB, db) : SILENCE_FLOOR_DB;
}

/**
 * Liest alle Kanäle als Float32Array-Sichten.
 *
 * Behandelt bewusst die Randfälle: keine Kanäle, Länge 0, kürzere Kanaldaten
 * als `length`, werfende `getChannelData`, sowie NaN/Infinity im Material
 * (wird zu 0 — ein kaputtes Sample soll keine ganze Messung vergiften).
 */
function readChannels(buffer: HearingBuffer): Float32Array[] {
  const channelCount = Math.max(0, Math.floor(finiteOr(buffer?.numberOfChannels, 0)));
  const length = Math.max(0, Math.floor(finiteOr(buffer?.length, 0)));
  const out: Float32Array[] = [];
  if (!Number.isFinite(buffer?.sampleRate) || buffer.sampleRate <= 0) return out;
  for (let c = 0; c < channelCount; c += 1) {
    let raw: Float32Array | null = null;
    try {
      raw = buffer.getChannelData(c);
    } catch {
      raw = null;
    }
    if (!raw || typeof raw.length !== 'number') continue;
    const view = raw.length > length ? raw.subarray(0, length) : raw;
    let sanitised: Float32Array | null = null;
    for (let i = 0; i < view.length; i += 1) {
      if (!Number.isFinite(view[i])) {
        if (!sanitised) sanitised = Float32Array.from(view);
        sanitised[i] = 0;
      }
    }
    out.push(sanitised ?? view);
  }
  return out;
}

function sampleRateOf(buffer: HearingBuffer): number {
  const sr = finiteOr(buffer?.sampleRate, 0);
  return sr > 0 ? sr : 0;
}

function totalLength(channels: Float32Array[], buffer: HearingBuffer): number {
  if (channels.length === 0) return 0;
  let min = Math.max(0, Math.floor(finiteOr(buffer.length, 0)));
  for (const ch of channels) min = Math.min(min, ch.length);
  return min;
}

/** Downmix auf einen Kanal (Mittelwert) — für Spektral- und Onset-Analyse. */
function downmix(channels: Float32Array[], length: number): Float32Array {
  const mono = new Float32Array(length);
  if (channels.length === 0 || length === 0) return mono;
  const scale = 1 / channels.length;
  for (const ch of channels) {
    for (let i = 0; i < length; i += 1) mono[i] += ch[i] * scale;
  }
  return mono;
}

/* ------------------------------------------------------------------ *
 * Biquads + K-Weighting (ITU-R BS.1770)
 * ------------------------------------------------------------------ */

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** RBJ-High-Shelf (das BS.1770-"Pre-Filter": +4 dB oberhalb ~1,5 kHz). */
function highShelf(sampleRate: number, gainDb: number, q: number, fc: number): Biquad {
  const K = Math.tan((Math.PI * fc) / sampleRate);
  const Vh = Math.pow(10, gainDb / 20);
  const Vb = Math.pow(Vh, 0.499666774155);
  const a0 = 1 + K / q + K * K;
  return {
    b0: (Vh + (Vb * K) / q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / q + K * K) / a0,
  };
}

/** RBJ-Hochpass (das BS.1770-"RLB"-Filter: ~38 Hz). */
function highPass(sampleRate: number, q: number, fc: number): Biquad {
  const K = Math.tan((Math.PI * fc) / sampleRate);
  const a0 = 1 + K / q + K * K;
  return {
    b0: 1 / a0,
    b1: -2 / a0,
    b2: 1 / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / q + K * K) / a0,
  };
}

/**
 * K-Weighting-Koeffizienten für eine beliebige Abtastrate.
 *
 * Bei 48 kHz reproduziert die Herleitung exakt die Tabellenwerte aus
 * BS.1770 (geprüft: b = [1.53512485958697, -2.69169618940638,
 * 1.19839281085285]); für 44,1 kHz wird damit nicht einfach falsch
 * weitergerechnet, sondern korrekt neu entworfen.
 */
function kWeightingFilters(sampleRate: number): [Biquad, Biquad] {
  const pre = highShelf(sampleRate, 3.999843853973347, 0.7071752369554196, 1681.974450955533);
  const rlb = highPass(sampleRate, 0.5003270373238773, 38.13547087602444);
  // Die zweite Stufe bekommt bewusst die unnormierten b = [1, -2, 1] aus
  // BS.1770 (nicht rlb.b0/b1/b2): genau so steht es in der Referenz, und die
  // dort dokumentierten Werte -1.99004745483398 / 0.99007225036621 sind mit
  // dieser Normierung reproduziert (siehe Test "K-Weighting-Koeffizienten").
  return [pre, { b0: 1, b1: -2, b2: 1, a1: rlb.a1, a2: rlb.a2 }];
}

/** Wendet ein Biquad (Direct Form II transposed) auf eine Kopie an. */
function applyBiquad(input: Float32Array, f: Biquad): Float32Array {
  const out = new Float32Array(input.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < input.length; i += 1) {
    const x = input[i];
    const y = f.b0 * x + z1;
    z1 = f.b1 * x - f.a1 * y + z2;
    z2 = f.b2 * x - f.a2 * y;
    out[i] = Number.isFinite(y) ? y : 0;
  }
  return out;
}

/**
 * Mittleres Quadrat ("mean square") der K-gewichteten Kanäle in einem
 * Sample-Fenster — die Größe z_i aus BS.1770.
 */
function weightedMeanSquare(
  filtered: Float32Array[],
  weights: number[],
  from: number,
  to: number,
): number {
  let sum = 0;
  for (let c = 0; c < filtered.length; c += 1) {
    const data = filtered[c];
    const g = weights[c] ?? 1;
    const end = Math.min(to, data.length);
    let acc = 0;
    for (let i = from; i < end; i += 1) acc += data[i] * data[i];
    const n = end - from;
    if (n > 0) sum += g * (acc / n);
  }
  return Number.isFinite(sum) ? sum : 0;
}

/* ------------------------------------------------------------------ *
 * Lautheit
 * ------------------------------------------------------------------ */

/**
 * Misst die Lautheit nach ITU-R BS.1770-5 / EBU R128.
 *
 * WAS gemessen wird:
 *  - K-Weighting (Hoch-Shelf + RLB-Hochpass) bildet die Ohrempfindlichkeit
 *    nach; danach wird in 400-ms-Blöcken mit 75 % Overlap (100-ms-Schritt)
 *    die mittlere Leistung gebildet.
 *  - Integrated Loudness gated zweistufig: absolut bei -70 LUFS (Stille
 *    zählt nicht) und relativ 10 LU unter dem Mittel der verbleibenden
 *    Blöcke (leise Passagen drücken das Programm nicht künstlich).
 *  - Short-term-Maximum: Maximum der 3-s-Fenster (EBU-Modus). Bei Buffern
 *    unter 3 s ist das ein einzelnes Fenster über den ganzen Buffer —
 *    dann ist der Wert nur eine grobe Orientierung.
 *  - True Peak: 4× Oversampling per linearer Interpolation (BS.1770-5
 *    Anhang 2 verlangt ≥ 4× bei 48 kHz). Lineare Interpolation
 *    unterschätzt inter-sample Peaks minimal; für QA-Zwecke genügt das,
 *    ein "echtes" Metering braucht Polyphase-Filter.
 *
 * Stille (alle Samples 0) liefert `SILENCE_FLOOR_DB` (-120) statt NaN.
 */
export function measureLoudness(buffer: HearingBuffer): LoudnessResult {
  const sr = sampleRateOf(buffer);
  const channels = readChannels(buffer);
  const length = totalLength(channels, buffer);

  if (sr <= 0 || channels.length === 0 || length === 0) {
    return {
      lufsIntegrated: SILENCE_FLOOR_DB,
      lufsShortTermMax: SILENCE_FLOOR_DB,
      truePeakDb: SILENCE_FLOOR_DB,
      samplePeakDb: SILENCE_FLOOR_DB,
    };
  }

  // Sample-Peak (roh) und True Peak (4× linear interpoliert) direkt aus dem
  // Material, damit auch ein extrem kurzer Buffer einen belastbaren Wert hat.
  let samplePeak = 0;
  let truePeak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i += 1) {
      const a = Math.abs(ch[i]);
      if (a > samplePeak) samplePeak = a;
    }
    for (let i = 0; i < ch.length - 1; i += 1) {
      const a = Math.abs(ch[i]);
      if (a > truePeak) truePeak = a;
      for (let k = 1; k < 4; k += 1) {
        const t = k / 4;
        const v = Math.abs(ch[i] * (1 - t) + ch[i + 1] * t);
        if (v > truePeak) truePeak = v;
      }
    }
    if (ch.length > 0) {
      const a = Math.abs(ch[ch.length - 1]);
      if (a > truePeak) truePeak = a;
    }
  }
  if (truePeak < samplePeak) truePeak = samplePeak;

  const [pre, rlb] = kWeightingFilters(sr);
  const filtered = channels.map((ch) => applyBiquad(applyBiquad(ch, pre), rlb));

  // Kanalgewichte nach BS.1770: L/R/C = 1, Surround = +1,5 dB (1.41).
  // Bei 5+ Kanälen wird angenommen, dass Index 3/4 die Surrounds sind;
  // LFE-Sonderfälle sind mit einem 4-Feld-Buffer nicht erkennbar.
  const weights = filtered.map((_, c) => (filtered.length >= 5 && c >= 3 ? 1.41 : 1));

  const blockLen = Math.max(1, Math.round(0.4 * sr));
  const hop = Math.max(1, Math.round(0.1 * sr));

  // Blockenergien: wenn der Buffer kürzer als 400 ms ist, gibt es genau einen
  // Block über die volle Länge (definiert, aber niedrig aufgelöst).
  const blockEnergies: number[] = [];
  if (length < blockLen) {
    blockEnergies.push(weightedMeanSquare(filtered, weights, 0, length));
  } else {
    for (let start = 0; start + blockLen <= length; start += hop) {
      blockEnergies.push(weightedMeanSquare(filtered, weights, start, start + blockLen));
    }
  }

  const blockLoudness = blockEnergies.map((z) =>
    z > EPS ? -0.691 + 10 * Math.log10(z) : -Infinity,
  );

  // Erstes Gate: absolut -70 LUFS.
  const absGated: number[] = [];
  for (let i = 0; i < blockEnergies.length; i += 1) {
    if (blockLoudness[i] > -70) absGated.push(blockEnergies[i]);
  }

  let lufsIntegrated = SILENCE_FLOOR_DB;
  if (absGated.length > 0) {
    const meanAbs = absGated.reduce((a, b) => a + b, 0) / absGated.length;
    // Zweites Gate: relativ -10 LU unter dem Mittel der absoluten Treffer.
    const relativeGateLufs = -0.691 + 10 * Math.log10(Math.max(meanAbs, EPS)) - 10;
    const finalBlocks: number[] = [];
    for (let i = 0; i < blockEnergies.length; i += 1) {
      if (blockLoudness[i] > -70 && blockLoudness[i] > relativeGateLufs) {
        finalBlocks.push(blockEnergies[i]);
      }
    }
    if (finalBlocks.length > 0) {
      const meanFinal = finalBlocks.reduce((a, b) => a + b, 0) / finalBlocks.length;
      lufsIntegrated = finiteOr(-0.691 + 10 * Math.log10(Math.max(meanFinal, EPS)), SILENCE_FLOOR_DB);
    }
  }

  // Short-term: 3-s-Fenster, 1-s-Schritt; unter 3 s ein Fenster über alles.
  const shortWindow = Math.max(1, Math.round(3 * sr));
  const shortHop = Math.max(1, Math.round(1 * sr));
  let shortMax = SILENCE_FLOOR_DB;
  if (length < shortWindow) {
    const z = weightedMeanSquare(filtered, weights, 0, length);
    if (z > EPS) shortMax = -0.691 + 10 * Math.log10(z);
  } else {
    for (let start = 0; start + shortWindow <= length; start += shortHop) {
      const z = weightedMeanSquare(filtered, weights, start, start + shortWindow);
      if (z > EPS) {
        const l = -0.691 + 10 * Math.log10(z);
        if (l > shortMax) shortMax = l;
      }
    }
  }

  return {
    lufsIntegrated: finiteOr(Math.max(SILENCE_FLOOR_DB, lufsIntegrated), SILENCE_FLOOR_DB),
    lufsShortTermMax: finiteOr(Math.max(SILENCE_FLOOR_DB, shortMax), SILENCE_FLOOR_DB),
    truePeakDb: ampToDb(truePeak),
    samplePeakDb: ampToDb(samplePeak),
  };
}

/* ------------------------------------------------------------------ *
 * FFT (Radix-2, in-place, nur Zweierpotenzen)
 * ------------------------------------------------------------------ */

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Nächstgelegene Zweierpotenz (nach oben oder unten).
 *
 * Für Analysefenster ist das wichtig: eine Ziel-Fensterlänge von 1104 Samples
 * (23 ms bei 48 kHz) auf 2048 aufzurunden verkürzt die effektive Auflösung
 * spürbar, während 1024 fast genau trifft.
 */
function nearestPowerOfTwo(n: number): number {
  const target = Math.max(1, Math.round(n));
  let lower = 1;
  while (lower * 2 <= target) lower *= 2;
  if (lower === target) return lower;
  const upper = lower * 2;
  return target - lower <= upper - target ? lower : upper;
}

/**
 * Iterative Radix-2-FFT (DIT) in-place.
 * Verlangt, dass `re.length === im.length` und eine Zweierpotenz ist.
 */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) return;

  // Bit-Reversal-Permutation.
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k += 1) {
        const wr = Math.cos(step * k);
        const wi = Math.sin(step * k);
        const a = start + k;
        const b = a + half;
        const vr = re[b] * wr - im[b] * wi;
        const vi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
      }
    }
  }
}

function hannWindow(size: number): Float64Array {
  const w = new Float64Array(size);
  if (size === 1) {
    w[0] = 1;
    return w;
  }
  for (let i = 0; i < size; i += 1) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  }
  return w;
}

/**
 * Mittleres Leistungsspektrum (|X|² gemittelt über alle Frames).
 *
 * WAS gemessen wird: die über die Zeit gemittelte spektrale Energieverteilung
 * des Downmix. Frames: Hann-Fenster, 50 % Overlap. Buffern unter einer
 * Fensterlänge wird auf die Fensterlänge nullgepolstert (grob, aber stabil).
 */
function meanPowerSpectrum(
  mono: Float32Array,
  sampleRate: number,
  requestedSize: number,
): { power: Float64Array; fftSize: number; binHz: number } {
  let fftSize = nextPowerOfTwo(Math.max(64, requestedSize));
  if (mono.length < fftSize) fftSize = nextPowerOfTwo(Math.max(64, mono.length));
  // Sicherheitsdeckel gegen Pathologie (Riesenbuffer) — Auflösung sinkt, Stabilität bleibt.
  if (fftSize > 8192) fftSize = 8192;

  const half = fftSize >> 1;
  const power = new Float64Array(half + 1);
  const window = hannWindow(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const hop = Math.max(1, fftSize >> 1);

  let frames = 0;
  const limit = Math.max(1, mono.length);
  for (let start = 0; start < limit; start += hop) {
    for (let i = 0; i < fftSize; i += 1) {
      const idx = start + i;
      re[i] = idx < mono.length ? mono[idx] * window[i] : 0;
      im[i] = 0;
    }
    fftInPlace(re, im);
    for (let k = 0; k <= half; k += 1) {
      power[k] += (re[k] * re[k] + im[k] * im[k]) / fftSize;
    }
    frames += 1;
    if (start + fftSize >= mono.length) break;
  }
  if (frames > 1) {
    for (let k = 0; k <= half; k += 1) power[k] /= frames;
  }

  return { power, fftSize, binHz: sampleRate / fftSize };
}

/* ------------------------------------------------------------------ *
 * Bark-Skala
 * ------------------------------------------------------------------ */

/** Bark-Frequenz (Zwicker/Terhardt): psychoakustische Tonhöhenskala. */
function hzToBark(hz: number): number {
  const f = Math.max(0, finiteOr(hz, 0));
  return 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan((f / 7500) * (f / 7500));
}

const BARK_BANDS = 24;

/** Frequenz, bei der die Bark-Skala den Wert `bark` erreicht (Bisektion). */
function barkToHz(bark: number, sampleRate: number): number {
  let lo = 0;
  let hi = sampleRate / 2;
  if (bark <= 0) return 0;
  if (hzToBark(hi) <= bark) return hi;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (hzToBark(mid) < bark) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Bandkanten und Mittenfrequenzen der 24 Bark-Bänder für eine Abtastrate. */
function barkLayout(sampleRate: number): Array<{ centerHz: number; lowHz: number; highHz: number }> {
  const edges: number[] = [];
  for (let k = 0; k <= BARK_BANDS; k += 1) {
    edges.push(barkToHz(k, sampleRate));
  }
  const bands: Array<{ centerHz: number; lowHz: number; highHz: number }> = [];
  for (let k = 0; k < BARK_BANDS; k += 1) {
    const lowHz = edges[k];
    const highHz = Math.max(edges[k + 1], lowHz + 1);
    // Arithmetische Mitte: für die Anzeige/den Vergleich ausreichend und
    // robuster als das geometrische Mittel am 0-Hz-Rand.
    bands.push({ centerHz: (lowHz + highHz) / 2, lowHz, highHz });
  }
  return bands;
}

/** Bandpegel aus einem Leistungsspektrum. */
function bandLevelsFromPower(
  power: Float64Array,
  binHz: number,
  sampleRate: number,
): BandLevel[] {
  const layout = barkLayout(sampleRate);
  const sums = new Float64Array(layout.length);
  for (let k = 1; k < power.length; k += 1) {
    const hz = k * binHz;
    const band = Math.max(0, Math.min(layout.length - 1, Math.floor(hzToBark(hz))));
    sums[band] += power[k];
  }
  return layout.map((band, i) => ({ hz: Math.round(band.centerHz), db: powerToDb(sums[i]) }));
}

/* ------------------------------------------------------------------ *
 * Spektrum
 * ------------------------------------------------------------------ */

/**
 * Misst spektrale Deskriptoren.
 *
 * WAS gemessen wird:
 *  - `centroidHz`: Energie-Schwerpunkt (Σ f·p / Σ p, p = Leistung). Tiefe
 *    Bässe ergeben kleine Werte, Zischlaute/Becken hohe.
 *  - `rolloffHz`: Frequenz, unterhalb derer 85 % der Spektralenergie liegen.
 *    Robustes Maß für "bis wohin reicht das Material".
 *  - `flatness`: geometrisches/arithmetisches Mittel der Leistung. Nahe 0
 *    = tonal (Sinus, Akkord), nahe 1 = rauschhaft (Rauschen, Zischen).
 *  - `bands`: 24 Bark-Bandpegel — die Bänder, in denen das Ohr tatsächlich
 *    auflöst (Grundlage für die Maskierungsprüfung).
 *
 * Stille liefert 0 Hz / 0 Flatness und Sentinel-Pegel, nie NaN.
 */
export function measureSpectrum(buffer: HearingBuffer): SpectrumResult {
  const sr = sampleRateOf(buffer);
  const channels = readChannels(buffer);
  const length = totalLength(channels, buffer);
  const layout = sr > 0 ? barkLayout(sr) : [];
  const silentBands: BandLevel[] = layout.map((b) => ({
    hz: Math.round(b.centerHz),
    db: SILENCE_FLOOR_DB,
  }));

  if (sr <= 0 || channels.length === 0 || length < 2) {
    return { centroidHz: 0, rolloffHz: 0, flatness: 0, bands: silentBands };
  }

  const mono = downmix(channels, length);
  const { power, binHz } = meanPowerSpectrum(mono, sr, 2048);
  const bins = power.length;

  let totalPower = 0;
  let weighted = 0;
  for (let k = 1; k < bins; k += 1) {
    totalPower += power[k];
    weighted += k * binHz * power[k];
  }

  if (!(totalPower > EPS)) {
    return { centroidHz: 0, rolloffHz: 0, flatness: 0, bands: silentBands };
  }

  const centroidHz = finiteOr(weighted / totalPower, 0);

  // 85 %-Rolloff über die kumulierte Leistung.
  const target = totalPower * 0.85;
  let cumulative = 0;
  let rolloffBin = bins - 1;
  for (let k = 1; k < bins; k += 1) {
    cumulative += power[k];
    if (cumulative >= target) {
      rolloffBin = k;
      break;
    }
  }
  const rolloffHz = finiteOr(rolloffBin * binHz, 0);

  // Flatness mit Log-Mittel, damit kleine Werte nicht unterlaufen.
  let logSum = 0;
  let count = 0;
  for (let k = 1; k < bins; k += 1) {
    logSum += Math.log(power[k] + EPS);
    count += 1;
  }
  const geoMean = Math.exp(logSum / Math.max(1, count));
  const arithMean = totalPower / Math.max(1, count);
  const flatness = arithMean > EPS ? finiteOr(Math.min(1, Math.max(0, geoMean / arithMean)), 0) : 0;

  return {
    centroidHz: Math.max(0, centroidHz),
    rolloffHz: Math.max(0, rolloffHz),
    flatness,
    bands: bandLevelsFromPower(power, binHz, sr),
  };
}

/* ------------------------------------------------------------------ *
 * Stereo
 * ------------------------------------------------------------------ */

/**
 * Misst Stereo-Breite, Korrelation und Monokompatibilität.
 *
 * WAS gemessen wird:
 *  - `widthDb = 10·log10(E_side / E_mid)` mit M = (L+R)/2, S = (L−R)/2.
 *    0 dB heißt: Seiten- und Mittenenergie gleich (breit). Mono oder
 *    links=rechts bedeutet S = 0 -> Sentinel (keine Breite).
 *  - `correlation`: Pearson-Korrelation über den ganzen Buffer. 1 =
 *    identisch (Mono-kompatibel), 0 = unkorreliert, -1 = gegenphasig
 *    (löscht sich beim Mono-Summen aus).
 *  - `monoCompatible`: der Mono-Folddown (L+R)/2 wird geprüft. Nicht
 *    kompatibel, wenn er gegenüber dem lautesten Einzelkanal um mehr als
 *    +1 dB lauter würde (Clipping-Gefahr) ODER um mehr als 6 dB leiser wird
 *    (Auslöschung; -3 dB bei unkorreliertem Material ist normal und erlaubt).
 *
 * Mono-Buffer: `correlation = 1`, `widthDb = SILENCE_FLOOR_DB`,
 * `monoCompatible = true`.
 */
export function measureStereo(buffer: HearingBuffer): StereoResult {
  const sr = sampleRateOf(buffer);
  const channels = readChannels(buffer);
  const length = totalLength(channels, buffer);

  if (sr <= 0 || length === 0 || channels.length === 0) {
    return { widthDb: SILENCE_FLOOR_DB, correlation: 1, monoCompatible: true };
  }

  // Ein Kanal = Mono: es gibt nichts zu verbreitern, aber perfekt kompatibel.
  if (channels.length === 1) {
    return { widthDb: SILENCE_FLOOR_DB, correlation: 1, monoCompatible: true };
  }

  const left = channels[0];
  const right = channels[1];

  let sumLL = 0;
  let sumRR = 0;
  let sumLR = 0;
  let sumMM = 0;
  let sumSS = 0;
  let peakL = 0;
  let peakR = 0;
  let peakMid = 0;

  for (let i = 0; i < length; i += 1) {
    const l = left[i];
    const r = right[i];
    sumLL += l * l;
    sumRR += r * r;
    sumLR += l * r;
    const m = (l + r) / 2;
    const s = (l - r) / 2;
    sumMM += m * m;
    sumSS += s * s;
    const al = Math.abs(l);
    const ar = Math.abs(r);
    const am = Math.abs(m);
    if (al > peakL) peakL = al;
    if (ar > peakR) peakR = ar;
    if (am > peakMid) peakMid = am;
  }

  const denom = Math.sqrt(sumLL * sumRR);
  const correlation = denom > EPS ? finiteOr(sumLR / denom, 0) : 0;

  const widthDb =
    sumMM > EPS && sumSS > EPS ? finiteOr(10 * Math.log10(sumSS / sumMM), SILENCE_FLOOR_DB) : SILENCE_FLOOR_DB;

  // Folddown-Vergleich: (L+R)/2 gegen den lauteren Einzelkanal.
  const peakRef = Math.max(peakL, peakR);
  let monoCompatible = true;
  if (peakRef > 1e-12) {
    const foldGainDb = 20 * Math.log10(Math.max(peakMid, 1e-12) / peakRef);
    // > +1 dB: Summe könnte clippen; < -6 dB: hörbare Auslöschung.
    monoCompatible = foldGainDb <= 1 && foldGainDb >= -6;
  }

  return {
    widthDb: Math.max(SILENCE_FLOOR_DB, finiteOr(widthDb, SILENCE_FLOOR_DB)),
    correlation: Math.max(-1, Math.min(1, correlation)),
    monoCompatible,
  };
}

/* ------------------------------------------------------------------ *
 * Onsets
 * ------------------------------------------------------------------ */

/** Median eines Zahlen-Arrays (kopiert, mutiert die Quelle nicht). */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median der absoluten Abweichung — robuste Streuung. */
function medianAbsoluteDeviation(values: number[], med: number): number {
  if (values.length === 0) return 0;
  return median(values.map((v) => Math.abs(v - med)));
}

/**
 * Erkennt Transienten (Onsets) über spektralen Fluss.
 *
 * WAS gemessen wird: Wo ändert sich das Spektrum plötzlich nach oben?
 *  - STFT: Hann, ~23 ms Fenster, 10 ms Hop.
 *  - Spectral Flux halbwellen-gleichgerichtet:
 *    SF[n] = Σ_k max(0, |X_n(k)| − log-komprimiert |X_{n−1}(k)|).
 *    Die Log-Kompression (log1p) verhindert, dass ein lauter Bass alles
 *    dominiert.
 *  - Adaptive Schwelle pro Frame: 1,5·Median + 3·MAD der vorangehenden
 *    ~120 ms, plus eine kleine relative Untergrenze (2 % des globalen
 *    Maximums), damit Stille nicht auf Rauschen triggert.
 *  - Peak-Picking: lokales Maximum, Mindestabstand 40 ms.
 *
 * Rückgabe: Onset-Zeiten in Sekunden (Frame-Beginn; Auflösung = Hop) und
 * die Dichte in Onsets/s. Stille ergibt 0 Onsets, Dichte 0.
 */
export function detectOnsets(buffer: HearingBuffer): OnsetResult {
  const sr = sampleRateOf(buffer);
  const channels = readChannels(buffer);
  const length = totalLength(channels, buffer);

  if (sr <= 0 || channels.length === 0 || length < 2) {
    return { onsetsSec: [], density: 0 };
  }

  const durationSec = length / sr;
  const mono = downmix(channels, length);

  // Fenster ~23 ms, Hop 10 ms. Für das Fenster die NÄCHSTGELEGENE
  // Zweierpotenz nehmen (1104 -> 1024 bei 48 kHz), damit die Zeitauflösung
  // nicht durch unnötiges Aufrunden auf 2048 verschlechtert wird.
  let fftSize = nearestPowerOfTwo(Math.max(256, 0.023 * sr));
  if (fftSize > 4096) fftSize = 4096;
  const hop = Math.max(1, Math.round(0.01 * sr));
  const window = hannWindow(fftSize);
  const half = fftSize >> 1;

  const frameStarts: number[] = [];
  for (let start = 0; start + fftSize <= length; start += hop) frameStarts.push(start);
  if (frameStarts.length === 0) frameStarts.push(0);

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const magnitudes: Float64Array[] = [];
  /** Fenster-RMS pro Frame: trennt echte Transienten von spektralem Zittern. */
  const frameRms: number[] = [];

  for (const start of frameStarts) {
    let energy = 0;
    for (let i = 0; i < fftSize; i += 1) {
      const idx = start + i;
      const v = idx < length ? mono[idx] * window[i] : 0;
      energy += v * v;
      re[i] = v;
      im[i] = 0;
    }
    frameRms.push(Math.sqrt(energy / fftSize));
    fftInPlace(re, im);
    const mag = new Float64Array(half + 1);
    for (let k = 0; k <= half; k += 1) {
      // log-Kompression: leise Details bleiben sichtbar, laute Bässe nicht dominant.
      mag[k] = Math.log1p(Math.hypot(re[k], im[k]));
    }
    magnitudes.push(mag);
  }

  if (magnitudes.length < 3) return { onsetsSec: [], density: 0 };

  // Halbwellen-gleichgerichteter spektraler Fluss.
  const flux = new Float64Array(magnitudes.length);
  for (let n = 1; n < magnitudes.length; n += 1) {
    let acc = 0;
    const cur = magnitudes[n];
    const prev = magnitudes[n - 1];
    for (let k = 0; k <= half; k += 1) {
      const d = cur[k] - prev[k];
      if (d > 0) acc += d;
    }
    flux[n] = acc;
  }

  let globalMax = 0;
  for (let n = 1; n < flux.length; n += 1) if (flux[n] > globalMax) globalMax = flux[n];
  if (!(globalMax > EPS)) return { onsetsSec: [], density: 0 };

  const windowFrames = Math.max(4, Math.round(0.12 * sr / hop));
  const minGapFrames = Math.max(1, Math.round(0.04 * sr / hop));
  const relFloor = 0.02 * globalMax;
  // Ein echter Onset bedeutet, dass die ENERGIE steigt. Ohne diese Prüfung
  // meldet ein gleichmäßiger Sinus Phantom-Onsets: dort zittert der
  // spektrale Fluss nur, weil die Fenstergrenzen gegen die Wellenform wandern.
  const energyRise = 1.25;

  // Die ersten Frames werden übersprungen: ein Anstieg direkt am Buffer-Anfang
  // ist nicht von "der Buffer beginnt mitten im Signal" zu unterscheiden und
  // würde bei jedem Dauerton einen Phantom-Onset bei t=0 erzeugen.
  const warmupFrames = Math.max(3, Math.round(0.03 * sr / hop));

  const onsetsSec: number[] = [];
  let lastAcceptedFrame = -Infinity;

  for (let n = warmupFrames; n < flux.length; n += 1) {
    const from = Math.max(1, n - windowFrames);
    const history: number[] = [];
    const rmsHistory: number[] = [];
    for (let m = from; m < n; m += 1) {
      history.push(flux[m]);
      rmsHistory.push(frameRms[m]);
    }
    // Adaptive Schwelle: Median + 3·MAD der letzten ~120 ms, plus eine kleine
    // relative Untergrenze, damit Stille nicht auf Rauschen triggert.
    const med = median(history);
    const mad = medianAbsoluteDeviation(history, med);
    const threshold = 1.5 * med + 3 * mad + relFloor;

    if (!(flux[n] > threshold)) continue;
    // Lokales Maximum im Fluss (mit Randtoleranz).
    const next = n + 1 < flux.length ? flux[n + 1] : -Infinity;
    if (!(flux[n] >= flux[n - 1] && flux[n] > next)) continue;
    // Energieanstieg gegenüber dem lokalen Grundpegel verlangen.
    const baseline = median(rmsHistory);
    if (!(frameRms[n] >= energyRise * baseline + 1e-6)) continue;
    if (n - lastAcceptedFrame < minGapFrames) continue;

    // Der Fluss-Peak liegt typisch 1–2 Frames hinter dem Ereignis, weil das
    // Analysefenster erst gefüllt werden muss. Deshalb den Frame-Beginn um
    // seine halbe Fensterlänge korrigieren (Fenster-Mitte) und dann im
    // Energieverlauf bis zum Beginn des Anstiegs zurückgehen.
    const centreFrame = frameStarts[n] + fftSize / 2;
    let k = n;
    while (k - 1 >= 0 && k - 1 >= n - windowFrames && frameRms[k - 1] > 0.5 * frameRms[n]) {
      k -= 1;
    }
    const refinedSample = frameStarts[k] + (k === n ? fftSize / 2 : 0);

    onsetsSec.push(finiteOr((k === n ? centreFrame : refinedSample) / sr, 0));
    lastAcceptedFrame = n;
  }

  const density = durationSec > 0 ? onsetsSec.length / durationSec : 0;
  return { onsetsSec, density: finiteOr(density, 0) };
}

/* ------------------------------------------------------------------ *
 * Maskierung
 * ------------------------------------------------------------------ */

/**
 * Schroeder-Spreading (dB) für einen Abstand Δz in Bark.
 * Beschreibt, wie stark ein Band benachbarte Bänder mit anhebt.
 */
function spreadingDb(deltaBark: number): number {
  const dz = deltaBark + 0.474;
  return 15.81 + 7.5 * dz - 17.5 * Math.sqrt(1 + dz * dz);
}

/** Bandpegel eines Buffers (24 Bark-Bänder) — Basis für die Maskierungsprüfung. */
function barkLevels(buffer: HearingBuffer): BandLevel[] {
  return measureSpectrum(buffer).bands;
}

/**
 * Schätzt das Maskierungsrisiko zwischen zwei Signalen.
 *
 * WAS gemessen wird: In welchen Bark-Bändern liegt eines der beiden Signale
 * unter der Mithörschwelle, die das andere Signal aufbaut? Genau das
 * entscheidet, ob z. B. ein Bass einen Dialog bei 2–5 kHz zudeckt.
 *
 * Drei Schritte, die bewusst so gewählt sind:
 *  1. Bandpegel beider Signale (24 Bark-Bänder).
 *  2. "Inhalt" pro Band: nur Bänder, die höchstens 40 dB unter dem lautesten
 *     Band des jeweiligen Signals liegen, tragen hörbaren Inhalt. Ohne diesen
 *     Filter würde die Schroeder-Formel, die auf beiden Seiten gegen die
 *     Stille divergiert, aus Rausch-Resten riesige Überlappungen errechnen.
 *  3. Mithörschwelle über vereinfachtes Schroeder-Spreading (jedes Band hebt
 *     seine Nachbarn, Aufwärtsausbreitung inklusive), und zwar NUR von
 *     inhaltsführenden Bändern aus.
 *
 * `overlapDb` pro Band ist die STÄRKERE der beiden Maskierungsrichtungen —
 * Maskierung ist asymmetrisch, und im Mix interessiert der Fall, der
 * tatsächlich etwas verdeckt.
 *
 * Risiko: `high` ab 12 dB im schlechtesten Band oder ≥ 8 Bändern über 6 dB;
 * `medium` ab 6 dB bzw. ≥ 3 Bändern; sonst `low`. Ist eines der Signale
 * praktisch still, gibt es nichts zu verdecken -> `low`.
 */
export function detectMaskingRisk(a: HearingBuffer, b: HearingBuffer): MaskingResult {
  const levelsA = barkLevels(a);
  const levelsB = barkLevels(b);
  const count = Math.min(levelsA.length, levelsB.length);
  if (count === 0) return { bands: [], risk: 'low', worstBandHz: 0 };

  const peakA = levelsA.reduce((m, band) => Math.max(m, band.db), SILENCE_FLOOR_DB);
  const peakB = levelsB.reduce((m, band) => Math.max(m, band.db), SILENCE_FLOOR_DB);

  // Praktisch stilles Signal: es kann nichts maskieren und nichts maskiert werden.
  if (peakA <= -80 || peakB <= -80) {
    return {
      bands: levelsA.slice(0, count).map((band) => ({ hz: band.hz, overlapDb: 0 })),
      risk: 'low',
      worstBandHz: 0,
    };
  }

  const CONTENT_RANGE_DB = 40;

  const bands: Array<{ hz: number; overlapDb: number }> = [];
  let worst = 0;
  let worstBandHz = 0;
  let maskedBands = 0;

  const indexes = levelsA.slice(0, count).map((_, i) => i);

  for (let j = 0; j < count; j += 1) {
    // Mithörschwelle, die A im Band j aufbaut (nur von Bändern mit Inhalt).
    let thresholdFromA = SILENCE_FLOOR_DB;
    let thresholdFromB = SILENCE_FLOOR_DB;
    for (let i = 0; i < count; i += 1) {
      const spread = spreadingDb(indexes[j] - indexes[i]);
      if (levelsA[i].db > peakA - CONTENT_RANGE_DB) {
        const v = levelsA[i].db + spread;
        if (v > thresholdFromA) thresholdFromA = v;
      }
      if (levelsB[i].db > peakB - CONTENT_RANGE_DB) {
        const v = levelsB[i].db + spread;
        if (v > thresholdFromB) thresholdFromB = v;
      }
    }

    const bHasContent = levelsB[j].db > peakB - CONTENT_RANGE_DB;
    const aHasContent = levelsA[j].db > peakA - CONTENT_RANGE_DB;

    // A verdeckt B nur, wenn B dort überhaupt etwas hat — und umgekehrt.
    const aMasksB = bHasContent ? Math.max(0, thresholdFromA - levelsB[j].db) : 0;
    const bMasksA = aHasContent ? Math.max(0, thresholdFromB - levelsA[j].db) : 0;
    // Deckel bei 99 dB: die Spread-Formel wächst monoton, ein sinnloser
    // Zahlenwert hilft dem Agenten nicht weiter.
    const overlap = finiteOr(Math.min(99, Math.max(aMasksB, bMasksA)), 0);

    bands.push({ hz: levelsA[j].hz, overlapDb: overlap });
    if (overlap > worst) {
      worst = overlap;
      worstBandHz = levelsA[j].hz;
    }
    if (overlap >= 6) maskedBands += 1;
  }

  let risk: 'low' | 'medium' | 'high' = 'low';
  if (worst >= 12 || maskedBands >= 8) risk = 'high';
  else if (worst >= 6 || maskedBands >= 3) risk = 'medium';

  return { bands, risk, worstBandHz: finiteOr(worstBandHz, 0) };
}

/* ------------------------------------------------------------------ *
 * Gesamt-Report
 * ------------------------------------------------------------------ */

/** true, wenn praktisch alle Samples null sind (unter -100 dBFS). */
function isEffectivelySilent(channels: Float32Array[], length: number): boolean {
  for (const ch of channels) {
    const end = Math.min(length, ch.length);
    for (let i = 0; i < end; i += 1) {
      if (Math.abs(ch[i]) > 1e-5) return false;
    }
  }
  return true;
}

/**
 * Bündelt alle Einzelmessungen in einen JSON-fähigen Report ('hearing/1').
 *
 * WAS gemessen wird: der komplette Höreindruck eines Buffers — Lautheit,
 * Spektrum/Bark-Bänder, Stereo-Breite, Onsets — plus Hinweise, die ein Agent
 * braucht, um die Zahlen nicht falsch zu interpretieren (Mono, Stille,
 * zu kurzer Buffer für 3-s-Kurzzeitlautheit).
 *
 * Der Report enthält garantiert keine NaN/Infinity-Werte, damit er direkt
 * per JSON an ein Sprachmodell gehen kann.
 */
export function analyseBuffer(buffer: HearingBuffer): HearingReport {
  const sr = sampleRateOf(buffer);
  const channels = readChannels(buffer);
  const length = totalLength(channels, buffer);
  const durationSec = sr > 0 ? length / sr : 0;
  const silent = channels.length === 0 || length === 0 || isEffectivelySilent(channels, length);

  const warnings: string[] = [];
  if (sr <= 0) warnings.push('invalidSampleRate');
  if (length === 0) warnings.push('emptyBuffer');
  if (silent && length > 0) warnings.push('silent');
  if (channels.length === 1) warnings.push('mono');
  if (channels.length > 2) warnings.push('multichannelDownmix');
  if (durationSec > 0 && durationSec < 0.4) warnings.push('shorterThan400msBlock');
  else if (durationSec < 3) warnings.push('shorterThan3sShortTerm');

  const loudness = measureLoudness(buffer);
  const spectrum = measureSpectrum(buffer);
  const stereo = measureStereo(buffer);
  const onsets = detectOnsets(buffer);

  const report: HearingReport = {
    version: 'hearing/1',
    sampleRate: finiteOr(sr, 0),
    numberOfChannels: channels.length,
    durationSec: finiteOr(durationSec, 0),
    silent,
    loudness,
    spectrum,
    stereo,
    onsets,
    warnings,
  };

  return sanitiseReport(report);
}

/**
 * Letzte Verteidigungslinie gegen NaN/Infinity im Report.
 * Kein Messpfad soll einen nicht-JSON-fähigen Wert nach außen tragen.
 */
function sanitiseReport(report: HearingReport): HearingReport {
  const db = (v: number) => (Number.isFinite(v) ? Math.max(SILENCE_FLOOR_DB, v) : SILENCE_FLOOR_DB);
  return {
    ...report,
    sampleRate: Number.isFinite(report.sampleRate) ? report.sampleRate : 0,
    durationSec: Number.isFinite(report.durationSec) ? Math.max(0, report.durationSec) : 0,
    loudness: {
      lufsIntegrated: db(report.loudness.lufsIntegrated),
      lufsShortTermMax: db(report.loudness.lufsShortTermMax),
      truePeakDb: db(report.loudness.truePeakDb),
      samplePeakDb: db(report.loudness.samplePeakDb),
    },
    spectrum: {
      centroidHz: finiteOr(report.spectrum.centroidHz, 0),
      rolloffHz: finiteOr(report.spectrum.rolloffHz, 0),
      flatness: finiteOr(report.spectrum.flatness, 0),
      bands: report.spectrum.bands.map((band) => ({ hz: finiteOr(band.hz, 0), db: db(band.db) })),
    },
    stereo: {
      widthDb: db(report.stereo.widthDb),
      correlation: Math.max(-1, Math.min(1, finiteOr(report.stereo.correlation, 0))),
      monoCompatible: report.stereo.monoCompatible === true,
    },
    onsets: {
      onsetsSec: report.onsets.onsetsSec
        .filter((t) => Number.isFinite(t) && t >= 0)
        .sort((x, y) => x - y),
      density: finiteOr(report.onsets.density, 0),
    },
  };
}
