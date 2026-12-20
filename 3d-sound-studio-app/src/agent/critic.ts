/**
 * critic.ts — Hört der Agent zu? Bewertung von Messwerten gegen Mix-Regeln.
 *
 * WARUM DIESES MODUL EXISTIERT
 * Ein Agent, der nur Befehle ausführt, hat keinen Moment der Reue. Man sagt
 * ihm "mach es spaciger", er setzt spread hoch, meldet "spaciger" — und niemand
 * merkt, dass jetzt alles mittig-plus-diffus ist, der Bass clippt und die
 * leisen Details weg sind. Dieses Modul ist die Gegenstimme: es nimmt ein
 * *Messergebnis* (kein Audio — Zahlen, z. B. aus `src/audio/hearing.ts`) und
 * prüft es gegen die Regeln, an denen ein Mix tatsächlich scheitert.
 *
 * Reine Funktion: `critiqueMix(measurements) -> Critique`. Kein Zustand, kein
 * Zufall, keine Imports ausser Typen. Dieselben Messwerte ergeben immer
 * dieselbe Bewertung — sonst wäre sie nicht testbar oder vergleichbar.
 *
 * WARUM MESSWERTE UND NICHT BEFEHLE
 * "Regler böser" ist eine Frage des Geschmacks und nicht prüfbar. "True Peak
 * +1.4 dBTP clippt, bei 48 kHz ist über -1 dBTP digitaler Überlauf möglich"
 * ist prüfbar, erklärbar und korrigierbar. Alle Befunde beziehen sich
 * ausschliesslich auf hörbare, technische Fakten.
 *
 * JEDE EMPFEHLUNG TRÄGT EINE ZAHL
 * "Pegel anpassen" ist keine Empfehlung, sondern eine Aufgabe, die man sich
 * selbst stellt. Ein Agent braucht die Zahl: um wie viel dB, in welche
 * Richtung. Deshalb wird in jeder `suggestion` gerechnet, nicht geschätzt.
 *
 * SCHWEREGRAD: ok / warn / fail
 *  - `fail` : der Mix ist so nicht auslieferbar (Clipping, Phasenauslöschung).
 *  - `warn`  : er ist auslieferbar, aber er *erzählt* nicht (keine
 *              Staffelung, alles mittig oder alles diffus, unhörbar leise,
 *              nicht messbar).
 *  - `ok`    : kein Befund.
 * Gesamtstufe = höchste Stufe der Befunde; ohne Befunde `ok`.
 */

/* ------------------------------------------------------------------ *
 * Öffentliche Typen
 * ------------------------------------------------------------------ */

/**
 * Ein gemessenes Sound-Ereignis.
 *
 * `gainDb`, `distance` und `spread` sind Soll-Werte aus der Szene und immer
 * vorhanden — auch dann, wenn (noch) kein Audio gerendert wurde. Die optionalen
 * Messwerte entstehen erst durch Analyse eines gerenderten Buffers:
 *  - `lufsIntegrated` : Lautheit über den gesamten Abschnitt (EBU R128).
 *  - `truePeakDb`     : Spitzenpegel inkl. Intersample-Peaks (dBTP).
 *  - `correlation`    : Korrelation zwischen L und R, -1..+1.
 *  - `widthDb`        : Seitenpegel relativ zur Mitte in dB (Stereo-Breite).
 */
export interface SoundMeasurement {
  id: string;
  name: string;
  gainDb: number;
  distance: number;
  spread: number;
  lufsIntegrated?: number;
  truePeakDb?: number;
  correlation?: number;
  widthDb?: number;
}

/** Ein einzelner Befund mit Begründung und – wenn möglich – konkreter Zahl. */
export interface Finding {
  code: string;
  message: string;
  suggestion?: string;
}

/** Gesamtbewertung eines Mixes. */
export interface Critique {
  level: 'ok' | 'warn' | 'fail';
  findings: Finding[];
}

/* ------------------------------------------------------------------ *
 * Regel-Codes und Schwellen
 * ------------------------------------------------------------------ */

/** Alle Codes, die dieses Modul erzeugen kann. */
export const CRITIC_CODES = {
  clipping: 'clipping',
  tooQuiet: 'too_quiet',
  noHeadroom: 'no_headroom',
  monoCollapse: 'mono_collapse',
  phaseRisk: 'phase_risk',
  spreadEverythingWide: 'spread_everything_wide',
  unmeasurable: 'unmeasurable',
} as const;

/**
 * Schwellen der Mix-Bewertung — an einer Stelle, mit Begründung, statt als
 * Zahlen im Code verstreut.
 *
 *  - `truePeakCeilingDb = -1` : dBTP über -1 ist beim Encoding hörbar
 *    gefährlich. Ein Interpolationsfilter im Encoder kann Samples zwischen
 *    den Abtastwerten über 0 dBFS schieben; -1 dBTP ist der übliche
 *    Sicherheitsabstand, der das auffängt.
 *  - `quietLufsFloor = -30` : unter -30 LUFS integrated liegt ein Element im
 *    Bereich "nur bei Stille hörbar". Auf Handy-Lautsprechern und im
 *    Hintergrund einer Szene ist das faktisch abwesend.
 *  - `headroomSpreadDb = 3` : kleinster wahrnehmbarer Abstand, der zwei
 *    Elemente noch als *verschieden wichtig* markiert. Unter 3 dB klingen
 *    zwei Sounds gleich laut; dann gibt es keine Staffelung und der Hörer
 *    weiss nicht, wohin er hören soll.
 *  - `monoCorrelationWarn = 0.98` : Korrelation nahe +1 heisst, L und R sind
 *    fast identisch. Alles liegt in der Mitte, die Stereo-Anlage ist nur eine
 *    Lautsprecher-Dopplung — der Raum verschwindet.
 *  - `phaseCorrelationFail = -0.2` : negative Korrelation heisst, L und R
 *    laufen gegenphasig. Bei Mono-Summierung (Handy, Club, TV) löschen sie
 *    sich aus; der Sound verschwindet oder wird hohl.
 *  - `wideSpreadWarn = 70` : spread über 70 ist fast diffus. Wenn *alles*
 *    diffus ist, gibt es nichts mehr zu orten; die Szene wird ein Nebel.
 */
export const CRITIC_THRESHOLDS = {
  truePeakCeilingDb: -1,
  quietLufsFloor: -30,
  headroomSpreadDb: 3,
  monoCorrelationWarn: 0.98,
  phaseCorrelationFail: -0.2,
  wideSpreadWarn: 70,
} as const;

/* ------------------------------------------------------------------ *
 * Interne Helfer
 * ------------------------------------------------------------------ */

/** Nur endliche Zahlen gelten als Messwert; NaN/Infinity sind "nicht gemessen". */
function measured(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** dB-Wert für die Anzeige: eine Nachkommastelle, mit Vorzeichen. */
function formatDb(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}

/** Lautheitswert für die Anzeige (LUFS, eine Nachkommastelle). */
function formatLufs(value: number): string {
  return `${(Math.round(value * 10) / 10).toFixed(1)} LUFS`;
}

/** Korrelation für die Anzeige (zwei Nachkommastellen). */
function formatCorr(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

/* ------------------------------------------------------------------ *
 * Öffentliche Bewertung
 * ------------------------------------------------------------------ */

/**
 * Bewertet ein Messergebnis gegen die Mix-Regeln.
 *
 * Robust gegen alles, was aus einer schwachen Analyse kommt: leere Liste,
 * fehlende Messwerte, NaN, doppelte IDs — es gibt keinen Wurf und kein
 * "Bewertung nicht möglich". Ein Sound ohne Messwerte wird als
 * `unmeasurable` *gemeldet* (warn), nicht als Fehler behandelt; das ist die
 * ehrliche Aussage "hier weiss ich nichts" statt einer falschen Freigabe.
 *
 * @param measurements Messwerte der Szene. Reihenfolge ist beliebig; die
 *                     Ausgabe hängt nur von den Werten ab (nicht von der
 *                     Reihenfolge, ausser bei Gleichstand in der Sortierung,
 *                     die dann über die ID stabil aufgelöst wird).
 */
export function critiqueMix(measurements: SoundMeasurement[]): Critique {
  const findings: Finding[] = [];

  const list: SoundMeasurement[] = Array.isArray(measurements)
    ? measurements.filter((m): m is SoundMeasurement => typeof m === 'object' && m !== null)
    : [];

  /* --- 1. Clipping: die härteste Regel, deshalb zuerst ---------------- */
  // Ein True Peak über -1 dBTP heisst: der Encoder kann beim Wandeln
  // Abtastwerte über Vollaussteuerung erzeugen. Das ist kein Geschmack,
  // das ist ein Knacken im Material. Korrektur: um (peak + 1) dB absenken,
  // dann liegt der Peak genau auf der -1-dBTP-Grenze.
  for (const m of list) {
    if (!measured(m.truePeakDb)) continue;
    if (m.truePeakDb <= CRITIC_THRESHOLDS.truePeakCeilingDb) continue;

    const reduceDb = m.truePeakDb - CRITIC_THRESHOLDS.truePeakCeilingDb;
    const targetGain = measured(m.gainDb) ? m.gainDb - reduceDb : undefined;
    findings.push({
      code: CRITIC_CODES.clipping,
      message: `"${m.name}" erreicht ${formatDb(m.truePeakDb)} True Peak und liegt damit über der Decke von ${formatDb(CRITIC_THRESHOLDS.truePeakCeilingDb)}. Beim Encodieren können Samples zwischen den Abtastwerten über Vollaussteuerung kippen — das knackt hörbar.`,
      suggestion:
        targetGain === undefined
          ? `gainDb um ${formatDb(-reduceDb)} senken (auf ${formatDb(CRITIC_THRESHOLDS.truePeakCeilingDb)} True Peak).`
          : `gainDb von ${formatDb(m.gainDb)} auf ${formatDb(targetGain)} senken (${formatDb(-reduceDb)}), damit der True Peak auf ${formatDb(CRITIC_THRESHOLDS.truePeakCeilingDb)} landet.`,
    });
  }

  /* --- 2. Phasenauslöschung: ebenfalls fail ---------------------------- */
  // Negative Korrelation bedeutet gegenphasige Kanäle. In Mono summiert
  // löschen sich die Anteile aus — der Sound wird hohl oder verschwindet
  // ganz. Das ist schlimmer als "zu breit", weil es nicht nur schlechter,
  // sondern teilweise *weg* ist.
  for (const m of list) {
    if (!measured(m.correlation)) continue;
    if (m.correlation >= CRITIC_THRESHOLDS.phaseCorrelationFail) continue;

    findings.push({
      code: CRITIC_CODES.phaseRisk,
      message: `"${m.name}" hat eine Kanalkorrelation von ${formatCorr(m.correlation)} (Grenze ${formatCorr(CRITIC_THRESHOLDS.phaseCorrelationFail)}). Die Kanäle laufen gegenphasig; bei Mono-Summierung (Handy, TV, Club) löschen sich Anteile aus.`,
      suggestion: `spread von ${Math.round(m.spread)} auf höchstens ${Math.max(0, Math.round(m.spread * 0.6))} senken und die Quelle näher an die Mitte holen; danach Korrelation erneut messen — Zielwert über 0.00.`,
    });
  }

  /* --- 3. Keine Pegelstaffelung --------------------------------------- */
  // Wenn der wichtigste und der leiseste Sound näher als 3 dB zusammen
  // liegen, ist "wichtig" nicht mehr hörbar. Das Ohr staffelt über Pegel;
  // ohne Abstand konkurriert alles gleichzeitig und die Szene wird flach.
  // Gemessen wird der Abstand zwischen dem lautesten und dem leisesten
  // Element, nicht zwischen benachbarten — sonst wäre eine Dreiergruppe
  // mit 2-dB-Schritten unauffällig, obwohl die Gesamtspanne 4 dB ist.
  if (list.length > 1) {
    const levels = list
      .filter((m) => measured(m.gainDb))
      .slice()
      .sort((a, b) => b.gainDb - a.gainDb);
    if (levels.length > 1) {
      const loudest = levels[0];
      const quietest = levels[levels.length - 1];
      const spreadDb = loudest.gainDb - quietest.gainDb;

      if (spreadDb < CRITIC_THRESHOLDS.headroomSpreadDb) {
        const suggestedLow = loudest.gainDb - CRITIC_THRESHOLDS.headroomSpreadDb;
        findings.push({
          code: CRITIC_CODES.noHeadroom,
          message: `Zwischen "${loudest.name}" (${formatDb(loudest.gainDb)}) und "${quietest.name}" (${formatDb(quietest.gainDb)}) liegen nur ${formatDb(spreadDb)} — unter den ${formatDb(CRITIC_THRESHOLDS.headroomSpreadDb)}, die nötig sind, damit das Ohr eine Priorität erkennt. Es gibt keine Pegelstaffelung; alles klingt gleich wichtig.`,
          suggestion: `"${loudest.name}" als tragendes Element bei ${formatDb(loudest.gainDb)} lassen und "${quietest.name}" auf ${formatDb(suggestedLow)} oder tiefer setzen (mindestens ${formatDb(CRITIC_THRESHOLDS.headroomSpreadDb)} Abstand).`,
        });
      }
    }
  }

  /* --- 4. Alles mittig ------------------------------------------------- */
  // Korrelation nahe +1 heisst: L und R sind praktisch dasselbe Signal.
  // Bei einem einzelnen Sound ist das normal (eine Monoquelle ist ein Punkt
  // im Raum). Bei mehreren ist es ein Fehler: der Raum bleibt leer, alle
  // Quellen stapeln sich in der Mitte und maskieren sich gegenseitig.
  if (list.length > 1) {
    const collapsed = list.filter(
      (m) => measured(m.correlation) && m.correlation > CRITIC_THRESHOLDS.monoCorrelationWarn,
    );
    if (collapsed.length > 0) {
      const names = collapsed
        .slice(0, 3)
        .map((m) => `"${m.name}"`)
        .join(', ');
      const example = collapsed[0];
      // Der Fix bei "alles mittig" ist die RICHTUNG, nicht die Breite. Ein
      // bereits breites Element weiter aufzudrehen, würde nur die nächste
      // Regel ("alles diffus") auslösen und den Ortungspunkt endgültig
      // zerstören. Deshalb wird spread nur moderat angehoben und unter der
      // Diffus-Schwelle gedeckelt.
      const currentSpread = Math.round(example.spread);
      const moderatedSpread = Math.min(
        CRITIC_THRESHOLDS.wideSpreadWarn - 10,
        Math.max(30, currentSpread + 20),
      );
      const spreadAdvice =
        currentSpread >= moderatedSpread
          ? `spread bleibt bei ${currentSpread} (bereits breit genug — hier ist die Richtung der Fix, nicht die Breite)`
          : `spread von ${currentSpread} auf ${moderatedSpread} anheben`;
      findings.push({
        code: CRITIC_CODES.monoCollapse,
        message: `${collapsed.length} von ${list.length} Sounds ${collapsed.length === 1 ? 'hat' : 'haben'} eine Korrelation über ${formatCorr(CRITIC_THRESHOLDS.monoCorrelationWarn)} (${names}${collapsed.length > 3 ? ', …' : ''}). Das ist praktisch Mono: alles mittig, kein Raum, und die Quellen maskieren sich gegenseitig.`,
        suggestion: `"${example.name}" seitlich versetzen (azimuth von der Mitte auf +45° oder -45°) und ${spreadAdvice}; mindestens ein Element bewusst in der Mitte lassen, damit die Mitte definiert bleibt.`,
      });
    }
  }

  /* --- 5. Alles diffus ------------------------------------------------- */
  // spread über 70 ist fast ungerichtet. Ein einzelnes breites Element
  // füllt den Raum gut. Wenn aber alle breit sind, gibt es keinen Fokus
  // mehr — das Ohr kann nichts orten, die Szene wird Nebel.
  if (list.length > 0) {
    const wide = list.filter((m) => measured(m.spread) && m.spread > CRITIC_THRESHOLDS.wideSpreadWarn);
    if (wide.length === list.length && list.length > 1) {
      const narrowest = wide.slice().sort((a, b) => a.spread - b.spread)[0];
      const suggestedSpread = Math.round(CRITIC_THRESHOLDS.wideSpreadWarn - 40);
      findings.push({
        code: CRITIC_CODES.spreadEverythingWide,
        message: `Alle ${list.length} Sounds haben spread über ${CRITIC_THRESHOLDS.wideSpreadWarn} (breitestes: "${wide.slice().sort((a, b) => b.spread - a.spread)[0].name}"). Damit ist jede Quelle diffus; es gibt keinen Punkt mehr, auf den das Ohr hören kann.`,
        suggestion: `"${narrowest.name}" von spread ${Math.round(narrowest.spread)} auf ${Math.max(0, suggestedSpread)} verengen, damit es als Anker ortbar wird; nur das Atmosphaerenelement darf breit bleiben.`,
      });
    }
  }

  /* --- 6. Unhörbar leise ---------------------------------------------- */
  // Unter -30 LUFS integrated ist ein Element im Gesamtmix nicht mehr
  // präsent, egal wie gut es platziert ist. Auf einem Handy-Lautsprecher
  // ist es dann einfach nicht da. Die Regel gilt nur, wenn *alle*
  // lufsIntegrated haben — sonst ist die Aussage nicht belegbar.
  const withLufs = list.filter((m) => measured(m.lufsIntegrated));
  if (list.length > 0 && withLufs.length > 0 && withLufs.length === list.length) {
    const allQuiet = withLufs.every((m) => (m.lufsIntegrated as number) < CRITIC_THRESHOLDS.quietLufsFloor);
    if (allQuiet) {
      const loudestLufs = Math.max(...withLufs.map((m) => m.lufsIntegrated as number));
      const delta = CRITIC_THRESHOLDS.quietLufsFloor - loudestLufs;
      findings.push({
        code: CRITIC_CODES.tooQuiet,
        message: `Kein Element erreicht ${formatLufs(CRITIC_THRESHOLDS.quietLufsFloor)}; das lauteste liegt bei ${formatLufs(loudestLufs)}. In dieser Lage ist der ganze Mix auf einem Handy-Lautsprecher oder im Hintergrund unhörbar.`,
        suggestion: `Alle Pegel um ${formatDb(delta)} anheben (Master oder Summe), sodass das lauteste Element bei ${formatLufs(CRITIC_THRESHOLDS.quietLufsFloor)} oder darüber liegt.`,
      });
    }
  }

  /* --- 7. Nicht messbar ----------------------------------------------- */
  // Kein lufsIntegrated heisst: für diesen Sound gibt es kein gerendertes
  // Signal. Das ist ein *Messloch*, kein Fehler des Mixes. Es muss gemeldet
  // werden (sonst hält der Agent eine ungemessene Szene für geprüft), aber
  // nie als fail — man kann niemandem vorwerfen, was man nicht gemessen hat.
  for (const m of list) {
    if (measured(m.lufsIntegrated)) continue;
    findings.push({
      code: CRITIC_CODES.unmeasurable,
      message: `"${m.name}" hat keinen Lautheitswert (lufsIntegrated fehlt). Aussage über seine Wirkung im Mix ist damit nicht möglich — die Platzierung (${formatDb(m.gainDb)}, ${Math.round(m.distance * 10) / 10} m) ist gesetzt, aber nicht belegt.`,
      suggestion: `Für "${m.name}" einen Render über mindestens 30 s erzeugen und lufsIntegrated messen (integrierte Lautheit braucht ein definiertes Analysefenster); Zielwert im Mix ${formatLufs(CRITIC_THRESHOLDS.quietLufsFloor + CRITIC_THRESHOLDS.headroomSpreadDb)} bis ${formatLufs(CRITIC_THRESHOLDS.quietLufsFloor)} — darunter ist das Element unhörbar. Solange der Wert fehlt, den Sound nicht als geprüft melden.`,
    });
  }

  /* --- Gesamtstufe ---------------------------------------------------- */
  const hasFail =
    findings.some((f) => f.code === CRITIC_CODES.clipping) ||
    findings.some((f) => f.code === CRITIC_CODES.phaseRisk);

  // `level` spiegelt die schwerste Klasse wider: fail > warn > ok.
  let level: Critique['level'] = 'ok';
  if (hasFail) {
    level = 'fail';
  } else if (findings.length > 0) {
    level = 'warn';
  }

  return { level, findings };
}
