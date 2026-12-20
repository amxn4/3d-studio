/**
 * plan.ts — Änderungsplan für den Sound-Agenten: erst planen, dann prüfen,
 * dann anwenden.
 *
 * WARUM DIESES MODUL EXISTIERT
 * Ein Sprachmodell, das die Szene über einzelne Tool-Aufrufe verändert, rät
 * faktisch: jeder Aufruf ist sofort wirksam, es gibt keinen Ort, an dem man
 * das Ganze vorher ansehen könnte. Ein "ach nein, doch anders" kostet dann
 * einen zweiten, dritten Aufruf — und die Szene ist zwischendurch kaputt.
 *
 * Der Ausweg ist ein Plan: eine *Datenliste* von Operationen, die man
 * vollständig prüfen kann, bevor irgendetwas hörbar wird. Dieses Modul ist
 * die Prüfstelle. Es ist absichtlich eine reine Funktion:
 *
 *   validatePlan(raw, scene) -> { ok, issues, normalized }
 *
 *  - kein Zustand, keine Seiteneffekte, keine Imports (nur Typen),
 *  - niemals eine Exception: `raw` kommt aus einem LLM, also aus einer Quelle,
 *    die strukturell alles liefern darf (null, String, halbe Objekte, NaN).
 *
 * ZWEI AUSGABEN, NICHT EINE
 * `issues` sagt, was falsch ist. `normalized` sagt, was gemeint war. Beides
 * getrennt zu halten ist der Kern: bei `ok: false` will man typischerweise
 * nicht "nichts", sondern den *Absichtsplan* sehen, um ihn zu reparieren
 * (dem Modell zurückgeben: "dein Plan, korrigiert, übernimm ihn so").
 * Deshalb enthält `normalized` auch bei Fehlern alle *erkennbaren*
 * Operationen, mit geklemmten Zahlen und sortierten Keyframes. Unbekannte
 * Operationen sind die einzige Ausnahme: was man nicht lesen kann, kann man
 * nicht darstellen.
 *
 * ZWEI FEHLERKLASSEN
 *  - `error`  : der Plan ist so nicht anwendbar (unbekannte ID, unbekannte
 *               Operation, leerer Plan). `ok` wird dann false.
 *  - `warning`: der Plan ist anwendbar, aber wahrscheinlich nicht gemeint
 *               (unsortierte Keyframes, zu viele Keyframes, Löschen des
 *               letzten Sounds, doppeltes Update derselben ID).
 * Eine Warnung blockiert nie. Der Aufrufer entscheidet, ob er nachfragt.
 *
 * WARUM GEKLEMMT UND NICHT VERWORFEN
 * Ein Wert von 999° Azimut ist kein Tippfehler im Feldnamen, sondern eine
 * gemeinte Richtung mit falscher Einheit oder falschem Vorzeichen. Ihn zu
 * verwerfen würde die Absicht löschen; ihn zu übernehmen würde die Szene
 * kaputt machen (hinten/hinten). Klemmen auf den Rand der Hörsphäre erhält
 * die Absicht ("so weit wie möglich nach rechts") und bleibt hörbar korrekt.
 * Gleichzeitig wird jeder Klemmschnitt als `out_of_range` gemeldet, damit die
 * Korrektur sichtbar bleibt und nicht stillschweigend passiert.
 */

/* ------------------------------------------------------------------ *
 * Grenzen
 * ------------------------------------------------------------------ */

/**
 * Wertebereiche der Szene.
 *
 * Begründung der Grenzen (psychoakustisch/technisch, nicht willkürlich):
 *  - azimuth ±180°  : volle Horizontalebene; mehr ist keine Richtung mehr.
 *  - elevation ±90° : Zenit/Nadir; darüber hinaus gibt es keinen Ort.
 *  - distance 0.3–120 m : unter 0.3 m liegt eine Quelle praktisch im Ohr
 *    (Nahfeld, Pegel explodiert, kein Raumeindruck), über ~120 m trägt der
 *    Pegel keine Ortung mehr, nur noch Ferne.
 *  - gainDb -48…+6 : unter -48 dB ist ein Element unhörbar (dann gehört es
 *    gelöscht, nicht gemutet); über +6 dB ist der Kopfraum weg und der
 *    Summenbus clippt.
 *  - spread 0…100  : 0 = punktförmig, 100 = völlig diffus; ausserhalb gibt
 *    es keine Bedeutung.
 *  - Raum 2…60 m   : kleinere Räume sind keine Räume (Kammer/Gehäuse),
 *    grössere sind keine Innenräume mehr, sondern Aussenfeld.
 *  - wet 0…1       : Hallanteil als Verhältnis, >1 ist keine Nassmenge mehr,
 *    sondern eine Verstärkung (und klingt wie ein Fehler).
 *  - depth 0…1     : Unterwasser-Tiefe normiert; 1 = voll gedämpft.
 *  - amount 0…1    : Denk-/Innenraum-Anteil normiert.
 *  - t 0…600 s     : Startzeit im Loop; negativ gibt es nicht, und ein Loop
 *    über 10 Minuten ist für diese Szene kein Loop mehr.
 */
export const PLAN_LIMITS = {
  azimuth: { min: -180, max: 180 },
  elevation: { min: -90, max: 90 },
  distance: { min: 0.3, max: 120 },
  gainDb: { min: -48, max: 6 },
  spread: { min: 0, max: 100 },
  roomM: { min: 2, max: 60 },
  wet: { min: 0, max: 1 },
  depth: { min: 0, max: 1 },
  amount: { min: 0, max: 1 },
  keyframeT: { min: 0, max: 600 },
} as const;

/**
 * Obergrenze für Keyframes pro Sound.
 *
 * Acht Punkte reichen für Anfang, Ende, zwei Wechsel und vier Stützpunkte.
 * Mehr Punkte machen die Choreografie unruhig (das Ohr hört dann Zappeln statt
 * Bewegung), kosten Rechenzeit pro Frame und sind fast immer ein Zeichen
 * dafür, dass das Modell eine Kurve in Punkte ausmultipliziert hat, statt
 * Anfang und Ende zu nennen.
 */
export const MAX_KEYFRAMES = 8;

/* ------------------------------------------------------------------ *
 * Öffentliche Typen
 * ------------------------------------------------------------------ */

/** Eine einzelne Operation im Plan. */
export type PlanOp =
  | {
      op: 'add_sound';
      name: string;
      azimuth?: number;
      elevation?: number;
      distance?: number;
      gainDb?: number;
      spread?: number;
      timbre?: string;
    }
  | {
      op: 'update_sound';
      id: string;
      azimuth?: number;
      elevation?: number;
      distance?: number;
      gainDb?: number;
      spread?: number;
      muted?: boolean;
    }
  | {
      op: 'set_keyframes';
      id: string;
      keys: Array<{ t: number; azimuth: number; elevation?: number; distance?: number }>;
    }
  | { op: 'set_room'; widthM?: number; depthM?: number; heightM?: number }
  | {
      op: 'set_fx';
      id: string;
      reverb?: { room: string; wet: number } | null;
      material?: { mode: string } | null;
      underwater?: { depth: number } | null;
      thought?: { amount: number } | null;
    }
  | { op: 'delete_sound'; id: string };

/** Ein Befund zur Prüfung. `opIndex` = Position im rohen Plan, -1 = Plan-Ebene. */
export interface ValidationIssue {
  opIndex: number;
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

/** Ergebnis der Prüfung. `normalized` ist immer gefüllt (siehe Modul-Doc). */
export interface PlanValidation {
  ok: boolean;
  issues: ValidationIssue[];
  normalized: PlanOp[];
}

/** Ausschnitt der Szene, gegen den geprüft wird. */
export interface PlanScene {
  sounds: Array<{ id: string; name: string }>;
  room: { widthM: number; depthM: number; heightM: number };
}

/* ------------------------------------------------------------------ *
 * Regel-Codes (zentral, damit Caller nicht auf Strings tippen müssen)
 * ------------------------------------------------------------------ */

/**
 * Alle Codes, die dieses Modul erzeugen kann.
 *
 * `invalid_shape` ist der einzige Code, der über die fachlichen Regeln
 * hinausgeht: er beschreibt eine *erkennbare*, aber unvollständige Operation
 * (z. B. `add_sound` ohne Namen). Fachlich ist das kein Wert-Fehler und keine
 * unbekannte Operation — es ist eine kaputte Struktur.
 */
export const PLAN_CODES = {
  unknownOp: 'unknown_op',
  unknownSound: 'unknown_sound',
  outOfRange: 'out_of_range',
  keysNotSorted: 'keys_not_sorted',
  keysTooMany: 'keys_too_many',
  deleteLastSound: 'delete_last_sound',
  emptyPlan: 'empty_plan',
  duplicateId: 'duplicate_id',
  invalidShape: 'invalid_shape',
} as const;

/* ------------------------------------------------------------------ *
 * Interne Helfer
 * ------------------------------------------------------------------ */

/** Kontext einer Operation, damit Helfer Befunde an der richtigen Stelle melden. */
interface OpContext {
  opIndex: number;
  issues: ValidationIssue[];
}

/** Zahl auf drei Nachkommastellen — hält normalisierte Pläne reproduzierbar. */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Für Fehlermeldungen: beschreibt den rohen Wert, ohne zu werfen. */
function describeValue(value: unknown): string {
  if (typeof value === 'string') return `"${value.length > 24 ? value.slice(0, 24) + '…' : value}"`;
  if (typeof value === 'number') return String(value);
  if (value === null) return 'null';
  if (value === undefined) return 'nichts';
  if (Array.isArray(value)) return 'eine Liste';
  return `ein ${typeof value}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Zahl aus einem LLM-Feld lesen.
 *
 * Modelle liefern Zahlen gelegentlich als String (`"45"`). Das ist eindeutig
 * gemeint und wird übernommen, statt den ganzen Plan an einer Typfrage
 * scheitern zu lassen. Alles andere, was keine endliche Zahl ergibt, wird
 * als `out_of_range` gemeldet und auf den sicheren Rand gesetzt.
 */
function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

/**
 * Optionales Zahlenfeld lesen, prüfen und klemmen.
 *
 * Rückgabe `undefined` heisst: Feld war nicht gesetzt (keine Änderung).
 */
function readNumber(
  value: unknown,
  limits: { readonly min: number; readonly max: number },
  label: string,
  ctx: OpContext,
): number | undefined {
  if (value === undefined || value === null) return undefined;

  const parsed = toFiniteNumber(value);

  if (parsed === undefined || Number.isNaN(parsed)) {
    // Kein Zahlwert: die Absicht ist unbekannt, also auf die Untergrenze —
    // das ist der einzige Rand, der garantiert im erlaubten Bereich liegt und
    // hörbar nichts kaputt macht (leise/klein/neutral).
    ctx.issues.push({
      opIndex: ctx.opIndex,
      code: PLAN_CODES.outOfRange,
      severity: 'error',
      message: `${label} ist keine Zahl (${describeValue(value)}); ersatzweise ${limits.min} übernommen.`,
    });
    return limits.min;
  }

  if (!Number.isFinite(parsed)) {
    // -Infinity/Infinity: Vorzeichen ist Information, also dorthin klemmen.
    const edge = parsed < 0 ? limits.min : limits.max;
    ctx.issues.push({
      opIndex: ctx.opIndex,
      code: PLAN_CODES.outOfRange,
      severity: 'error',
      message: `${label} ist unendlich (${String(parsed)}); auf ${edge} geklemmt.`,
    });
    return edge;
  }

  const clamped = Math.min(limits.max, Math.max(limits.min, parsed));
  if (clamped !== parsed) {
    ctx.issues.push({
      opIndex: ctx.opIndex,
      code: PLAN_CODES.outOfRange,
      severity: 'error',
      message: `${label} ${parsed} liegt außerhalb von ${limits.min}..${limits.max}; auf ${clamped} geklemmt (Absicht erhalten, Wert korrigiert).`,
    });
  }
  return round3(clamped);
}

/** Optionale Zeichenkette lesen (leere Strings gelten als "nicht gesetzt"). */
function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Optionales Boolean lesen; akzeptiert auch "true"/"false" aus JSON-Texten. */
function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1) return true;
  if (value === 'false' || value === 0) return false;
  return undefined;
}

function pushInvalidShape(ctx: OpContext, message: string): void {
  ctx.issues.push({
    opIndex: ctx.opIndex,
    code: PLAN_CODES.invalidShape,
    severity: 'error',
    message,
  });
}

function describeKnownIds(scene: PlanScene): string {
  if (scene.sounds.length === 0) return 'die Szene ist leer';
  return `bekannt: ${scene.sounds
    .slice(0, 6)
    .map((s) => s.id)
    .join(', ')}${scene.sounds.length > 6 ? ', …' : ''}`;
}

/**
 * Prüft, ob eine Sound-ID in der Szene existiert — und meldet es, wenn nicht.
 *
 * Das ist die häufigste Fehlerklasse überhaupt: das Modell erfindet eine ID
 * ("rain_loop"), weil es den Namen kennt, nicht die ID. Ohne diese Prüfung
 * würde die Operation lautlos verpuffen und das Modell meldete "erledigt".
 */
function soundExists(id: string, scene: PlanScene, ctx: OpContext, opName: string): boolean {
  if (scene.sounds.some((s) => s.id === id)) return true;
  ctx.issues.push({
    opIndex: ctx.opIndex,
    code: PLAN_CODES.unknownSound,
    severity: 'error',
    message: `${opName} zeigt auf die Sound-ID "${id}", die in der Szene nicht existiert (${describeKnownIds(scene)}).`,
  });
  return false;
}

/* ------------------------------------------------------------------ *
 * Normalisierung pro Operation
 * ------------------------------------------------------------------ */

type AddSoundOp = Extract<PlanOp, { op: 'add_sound' }>;
type UpdateSoundOp = Extract<PlanOp, { op: 'update_sound' }>;
type KeyframesOp = Extract<PlanOp, { op: 'set_keyframes' }>;
type RoomOp = Extract<PlanOp, { op: 'set_room' }>;
type FxOp = Extract<PlanOp, { op: 'set_fx' }>;
type DeleteSoundOp = Extract<PlanOp, { op: 'delete_sound' }>;

function normalizeAddSound(op: Record<string, unknown>, ctx: OpContext): AddSoundOp | undefined {
  const name = readText(op.name);
  if (name === undefined) {
    pushInvalidShape(ctx, 'add_sound braucht einen nicht-leeren Namen (name), sonst ist der Sound nicht ansprechbar.');
    return undefined;
  }

  const out: AddSoundOp = { op: 'add_sound', name };
  const azimuth = readNumber(op.azimuth, PLAN_LIMITS.azimuth, 'azimuth', ctx);
  if (azimuth !== undefined) out.azimuth = azimuth;
  const elevation = readNumber(op.elevation, PLAN_LIMITS.elevation, 'elevation', ctx);
  if (elevation !== undefined) out.elevation = elevation;
  const distance = readNumber(op.distance, PLAN_LIMITS.distance, 'distance', ctx);
  if (distance !== undefined) out.distance = distance;
  const gainDb = readNumber(op.gainDb, PLAN_LIMITS.gainDb, 'gainDb', ctx);
  if (gainDb !== undefined) out.gainDb = gainDb;
  const spread = readNumber(op.spread, PLAN_LIMITS.spread, 'spread', ctx);
  if (spread !== undefined) out.spread = spread;

  if (op.timbre !== undefined && op.timbre !== null) {
    const timbre = readText(op.timbre);
    if (timbre === undefined) {
      pushInvalidShape(ctx, `add_sound.timbre muss Text sein (erhalten: ${describeValue(op.timbre)}); Feld wird ignoriert.`);
    } else {
      out.timbre = timbre;
    }
  }
  return out;
}

function normalizeUpdateSound(
  op: Record<string, unknown>,
  scene: PlanScene,
  ctx: OpContext,
): UpdateSoundOp | undefined {
  const id = readText(op.id);
  if (id === undefined) {
    pushInvalidShape(ctx, 'update_sound braucht die ID des Sounds (id).');
    return undefined;
  }
  // Auch bei unbekannter ID wird die (geklemmte) Operation zurückgegeben: der
  // Aufrufer/Fixer soll sehen, was gemeint war.
  soundExists(id, scene, ctx, 'update_sound');

  const out: UpdateSoundOp = { op: 'update_sound', id };
  const azimuth = readNumber(op.azimuth, PLAN_LIMITS.azimuth, 'azimuth', ctx);
  if (azimuth !== undefined) out.azimuth = azimuth;
  const elevation = readNumber(op.elevation, PLAN_LIMITS.elevation, 'elevation', ctx);
  if (elevation !== undefined) out.elevation = elevation;
  const distance = readNumber(op.distance, PLAN_LIMITS.distance, 'distance', ctx);
  if (distance !== undefined) out.distance = distance;
  const gainDb = readNumber(op.gainDb, PLAN_LIMITS.gainDb, 'gainDb', ctx);
  if (gainDb !== undefined) out.gainDb = gainDb;
  const spread = readNumber(op.spread, PLAN_LIMITS.spread, 'spread', ctx);
  if (spread !== undefined) out.spread = spread;

  if (op.muted !== undefined && op.muted !== null) {
    const muted = readBoolean(op.muted);
    if (muted === undefined) {
      pushInvalidShape(ctx, `update_sound.muted muss true/false sein (erhalten: ${describeValue(op.muted)}); Feld wird ignoriert.`);
    } else {
      out.muted = muted;
    }
  }
  return out;
}

function normalizeKeyframes(
  op: Record<string, unknown>,
  scene: PlanScene,
  ctx: OpContext,
): KeyframesOp | undefined {
  const id = readText(op.id);
  if (id === undefined) {
    pushInvalidShape(ctx, 'set_keyframes braucht die ID des Sounds (id).');
    return undefined;
  }
  soundExists(id, scene, ctx, 'set_keyframes');

  if (!Array.isArray(op.keys)) {
    pushInvalidShape(ctx, `set_keyframes.keys muss eine Liste sein (erhalten: ${describeValue(op.keys)}).`);
    return undefined;
  }

  const keys: KeyframesOp['keys'] = [];
  for (let i = 0; i < op.keys.length; i += 1) {
    const rawKey = op.keys[i];
    if (!isPlainObject(rawKey)) {
      pushInvalidShape(ctx, `set_keyframes.keys[${i}] ist kein Objekt (${describeValue(rawKey)}); Punkt wird übersprungen.`);
      continue;
    }
    const t = readNumber(rawKey.t, PLAN_LIMITS.keyframeT, `keys[${i}].t`, ctx);
    const azimuth = readNumber(rawKey.azimuth, PLAN_LIMITS.azimuth, `keys[${i}].azimuth`, ctx);
    if (t === undefined || azimuth === undefined) {
      pushInvalidShape(ctx, `set_keyframes.keys[${i}] braucht t und azimuth; Punkt wird übersprungen.`);
      continue;
    }
    const key: KeyframesOp['keys'][number] = { t, azimuth };
    const elevation = readNumber(rawKey.elevation, PLAN_LIMITS.elevation, `keys[${i}].elevation`, ctx);
    if (elevation !== undefined) key.elevation = elevation;
    const distance = readNumber(rawKey.distance, PLAN_LIMITS.distance, `keys[${i}].distance`, ctx);
    if (distance !== undefined) key.distance = distance;
    keys.push(key);
  }

  // Reihenfolge prüfen, BEVOR sortiert wird — sonst könnte man die Meldung
  // nie mehr auslösen und der Aufrufer merkt nicht, dass das Modell unsortiert
  // gedacht hat (was auf andere Felder hinweisen kann).
  const unsortedIndex = keys.findIndex((key, i) => i > 0 && key.t < keys[i - 1].t);
  if (unsortedIndex > 0) {
    ctx.issues.push({
      opIndex: ctx.opIndex,
      code: PLAN_CODES.keysNotSorted,
      severity: 'warning',
      message: `Keyframes sind nicht nach t sortiert (keys[${unsortedIndex}].t = ${keys[unsortedIndex].t} liegt vor keys[${unsortedIndex - 1}].t = ${keys[unsortedIndex - 1].t}); in normalized sortiert.`,
    });
  }

  const sorted = keys.slice().sort((a, b) => a.t - b.t);

  if (sorted.length > MAX_KEYFRAMES) {
    ctx.issues.push({
      opIndex: ctx.opIndex,
      code: PLAN_CODES.keysTooMany,
      severity: 'warning',
      message: `${sorted.length} Keyframes überschreiten das sinnvolle Maß von ${MAX_KEYFRAMES} (jeder Punkt kostet Rechenzeit und macht die Bewegung zappelig); übernommen, aber ein Start- und ein Endpunkt tragen meist mehr.`,
    });
  }

  return { op: 'set_keyframes', id, keys: sorted };
}

function normalizeRoom(op: Record<string, unknown>, ctx: OpContext): RoomOp {
  const out: RoomOp = { op: 'set_room' };
  const widthM = readNumber(op.widthM, PLAN_LIMITS.roomM, 'widthM', ctx);
  if (widthM !== undefined) out.widthM = widthM;
  const depthM = readNumber(op.depthM, PLAN_LIMITS.roomM, 'depthM', ctx);
  if (depthM !== undefined) out.depthM = depthM;
  const heightM = readNumber(op.heightM, PLAN_LIMITS.roomM, 'heightM', ctx);
  if (heightM !== undefined) out.heightM = heightM;
  return out;
}

/** `null` heisst "Effekt entfernen", `undefined` heisst "nicht anfassen". */
function readReverb(value: unknown, ctx: OpContext): FxOp['reverb'] {
  if (value === null) return null;
  if (!isPlainObject(value)) {
    pushInvalidShape(ctx, `set_fx.reverb muss ein Objekt {room, wet} oder null sein (erhalten: ${describeValue(value)}); ignoriert.`);
    return undefined;
  }
  const room = readText(value.room);
  const wet = readNumber(value.wet, PLAN_LIMITS.wet, 'reverb.wet', ctx);
  if (room === undefined || wet === undefined) {
    pushInvalidShape(ctx, 'set_fx.reverb braucht room (Text) und wet (0..1); ignoriert.');
    return undefined;
  }
  return { room, wet };
}

function readMaterial(value: unknown, ctx: OpContext): FxOp['material'] {
  if (value === null) return null;
  if (!isPlainObject(value)) {
    pushInvalidShape(ctx, `set_fx.material muss ein Objekt {mode} oder null sein (erhalten: ${describeValue(value)}); ignoriert.`);
    return undefined;
  }
  const mode = readText(value.mode);
  if (mode === undefined) {
    pushInvalidShape(ctx, 'set_fx.material braucht mode (Text); ignoriert.');
    return undefined;
  }
  return { mode };
}

function readUnderwater(value: unknown, ctx: OpContext): FxOp['underwater'] {
  if (value === null) return null;
  if (!isPlainObject(value)) {
    pushInvalidShape(ctx, `set_fx.underwater muss ein Objekt {depth} oder null sein (erhalten: ${describeValue(value)}); ignoriert.`);
    return undefined;
  }
  const depth = readNumber(value.depth, PLAN_LIMITS.depth, 'underwater.depth', ctx);
  if (depth === undefined) {
    pushInvalidShape(ctx, 'set_fx.underwater braucht depth (0..1); ignoriert.');
    return undefined;
  }
  return { depth };
}

function readThought(value: unknown, ctx: OpContext): FxOp['thought'] {
  if (value === null) return null;
  if (!isPlainObject(value)) {
    pushInvalidShape(ctx, `set_fx.thought muss ein Objekt {amount} oder null sein (erhalten: ${describeValue(value)}); ignoriert.`);
    return undefined;
  }
  const amount = readNumber(value.amount, PLAN_LIMITS.amount, 'thought.amount', ctx);
  if (amount === undefined) {
    pushInvalidShape(ctx, 'set_fx.thought braucht amount (0..1); ignoriert.');
    return undefined;
  }
  return { amount };
}

function normalizeFx(
  op: Record<string, unknown>,
  scene: PlanScene,
  ctx: OpContext,
): FxOp | undefined {
  const id = readText(op.id);
  if (id === undefined) {
    pushInvalidShape(ctx, 'set_fx braucht die ID des Sounds (id).');
    return undefined;
  }
  soundExists(id, scene, ctx, 'set_fx');

  const out: FxOp = { op: 'set_fx', id };
  if ('reverb' in op) {
    const reverb = readReverb(op.reverb, ctx);
    if (reverb !== undefined) out.reverb = reverb;
  }
  if ('material' in op) {
    const material = readMaterial(op.material, ctx);
    if (material !== undefined) out.material = material;
  }
  if ('underwater' in op) {
    const underwater = readUnderwater(op.underwater, ctx);
    if (underwater !== undefined) out.underwater = underwater;
  }
  if ('thought' in op) {
    const thought = readThought(op.thought, ctx);
    if (thought !== undefined) out.thought = thought;
  }
  return out;
}

function normalizeDeleteSound(
  op: Record<string, unknown>,
  scene: PlanScene,
  ctx: OpContext,
): DeleteSoundOp | undefined {
  const id = readText(op.id);
  if (id === undefined) {
    pushInvalidShape(ctx, 'delete_sound braucht die ID des Sounds (id).');
    return undefined;
  }
  soundExists(id, scene, ctx, 'delete_sound');
  return { op: 'delete_sound', id };
}

/* ------------------------------------------------------------------ *
 * Öffentliche Prüfung
 * ------------------------------------------------------------------ */

/**
 * Prüft einen rohen Plan gegen die Szene und gibt Befunde + normalisierten
 * Plan zurück. Wirft nie.
 *
 * @param raw   beliebiger Wert (typischerweise JSON aus einem LLM-Tool-Call).
 *              Ein JSON-String, der eine Liste enthält, wird geparst — Modelle
 *              liefern das Feld `plan` regelmäßig als Text statt als Array.
 * @param scene Sounds (id + name) und Raummasse der aktuellen Szene. Die
 *              Namen werden nur menschenlesbar mitgeführt, geprüft wird auf
 *              `id` — IDs sind stabil, Namen ändern sich.
 */
export function validatePlan(raw: unknown, scene: PlanScene): PlanValidation {
  const issues: ValidationIssue[] = [];
  const normalized: PlanOp[] = [];

  const safeScene: PlanScene = {
    sounds: Array.isArray(scene?.sounds) ? scene.sounds : [],
    room: {
      widthM: Number(scene?.room?.widthM) || 0,
      depthM: Number(scene?.room?.depthM) || 0,
      heightM: Number(scene?.room?.heightM) || 0,
    },
  };

  // JSON-Text, der eine Liste enthält, ist inhaltlich ein Plan.
  let input: unknown = raw;
  if (typeof input === 'string') {
    const text = input.trim();
    if (text.startsWith('[')) {
      try {
        input = JSON.parse(text);
      } catch {
        // bleibt ein String -> unten als unknown_op gemeldet
      }
    }
  }

  if (input === null || input === undefined) {
    issues.push({
      opIndex: -1,
      code: PLAN_CODES.emptyPlan,
      severity: 'error',
      message: 'Der Plan ist leer (null/undefined) — es gibt nichts anzuwenden.',
    });
    return { ok: false, issues, normalized };
  }

  if (!Array.isArray(input)) {
    issues.push({
      opIndex: -1,
      code: PLAN_CODES.unknownOp,
      severity: 'error',
      message: `Ein Plan muss eine Liste von Operationen sein (erhalten: ${describeValue(input)}).`,
    });
    return { ok: false, issues, normalized };
  }

  if (input.length === 0) {
    issues.push({
      opIndex: -1,
      code: PLAN_CODES.emptyPlan,
      severity: 'error',
      message: 'Der Plan enthält keine Operationen — es gibt nichts anzuwenden.',
    });
    return { ok: false, issues, normalized };
  }

  // Für die Querschnittsregeln am Ende mitschreiben.
  const updatedIds = new Map<string, number>();
  const deletedExistingOps: number[] = [];
  let addedSounds = 0;

  for (let opIndex = 0; opIndex < input.length; opIndex += 1) {
    const rawOp = input[opIndex];
    const ctx: OpContext = { opIndex, issues };

    if (!isPlainObject(rawOp)) {
      issues.push({
        opIndex,
        code: PLAN_CODES.unknownOp,
        severity: 'error',
        message: `Operation ${opIndex} ist kein Objekt (erhalten: ${describeValue(rawOp)}).`,
      });
      continue;
    }

    const kind = rawOp.op;
    if (typeof kind !== 'string') {
      issues.push({
        opIndex,
        code: PLAN_CODES.unknownOp,
        severity: 'error',
        message: `Operation ${opIndex} hat kein Feld "op" (erhalten: ${describeValue(kind)}).`,
      });
      continue;
    }

    // Eine defekte Operation darf den ganzen Plan nicht sprengen: alles, was
    // hier unerwartet wirft, wird zu einem Befund statt zu einer Exception.
    try {
      switch (kind) {
        case 'add_sound': {
          const op = normalizeAddSound(rawOp, ctx);
          if (op) {
            normalized.push(op);
            addedSounds += 1;
          }
          break;
        }
        case 'update_sound': {
          const op = normalizeUpdateSound(rawOp, safeScene, ctx);
          if (op) {
            normalized.push(op);
            const first = updatedIds.get(op.id);
            if (first === undefined) {
              updatedIds.set(op.id, opIndex);
            } else {
              issues.push({
                opIndex,
                code: PLAN_CODES.duplicateId,
                severity: 'warning',
                message: `update_sound auf "${op.id}" kommt mehrfach vor (zuerst an Position ${first}); die Operationen werden der Reihe nach angewendet, die spätere gewinnt.`,
              });
            }
          }
          break;
        }
        case 'set_keyframes': {
          const op = normalizeKeyframes(rawOp, safeScene, ctx);
          if (op) normalized.push(op);
          break;
        }
        case 'set_room': {
          normalized.push(normalizeRoom(rawOp, ctx));
          break;
        }
        case 'set_fx': {
          const op = normalizeFx(rawOp, safeScene, ctx);
          if (op) normalized.push(op);
          break;
        }
        case 'delete_sound': {
          const op = normalizeDeleteSound(rawOp, safeScene, ctx);
          if (op) {
            normalized.push(op);
            if (safeScene.sounds.some((s) => s.id === op.id)) deletedExistingOps.push(opIndex);
          }
          break;
        }
        default: {
          issues.push({
            opIndex,
            code: PLAN_CODES.unknownOp,
            severity: 'error',
            message: `Unbekannte Operation "${kind}". Erlaubt: add_sound, update_sound, set_keyframes, set_room, set_fx, delete_sound.`,
          });
        }
      }
    } catch (error) {
      issues.push({
        opIndex,
        code: PLAN_CODES.unknownOp,
        severity: 'error',
        message: `Operation ${opIndex} ("${kind}") liess sich nicht lesen: ${(error as Error)?.message ?? String(error)}.`,
      });
    }
  }

  // Querschnittsregel: die Szene darf nicht leer werden.
  const finalCount = safeScene.sounds.length - deletedExistingOps.length + addedSounds;
  if (finalCount <= 0 && deletedExistingOps.length > 0) {
    issues.push({
      opIndex: deletedExistingOps[deletedExistingOps.length - 1],
      code: PLAN_CODES.deleteLastSound,
      severity: 'warning',
      message: `Dieser Plan würde die Szene leer lassen (${safeScene.sounds.length} vorhanden, ${deletedExistingOps.length} gelöscht, ${addedSounds} neu). Eine leere Szene hat keinen Grund zu klingen — erst löschen, wenn etwas Neues an seine Stelle tritt.`,
    });
  }

  return {
    ok: issues.every((issue) => issue.severity !== 'error'),
    issues,
    normalized,
  };
}
