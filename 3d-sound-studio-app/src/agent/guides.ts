/**
 * Fachwissen für den Sound Director, on demand statt im Prompt.
 *
 * Ein grosser System-Prompt kostet bei jedem Turn Tokens und verwässert die
 * Aufmerksamkeit. Die CozyClay-Recherche zeigt den besseren Weg: kurze
 * Verfahrensregeln im Prompt, Fachdetails erst liefern, wenn das Modell danach
 * fragt. Dieses Modul hält die Details und liefert sie als Tool-Ergebnis.
 */

export interface Guide {
  id: string;
  title: string;
  /** Short line the model sees in the tool description. */
  summary: string;
  body: string;
}

export const GUIDES: Guide[] = [
  {
    id: 'mix',
    title: 'Mix und Pegel',
    summary: 'Pegelstaffelung, Maskierung, Stereo-Breite, Kopfraum',
    body: `Pegelstaffelung (gainDb, 0 = neutral)
- Dialog/Stimme führt: -3 bis -6 dB, nahe (0.8-1.5 m), Breite 10-30.
- Haupt-Sound (was die Aufmerksamkeit tragen soll): -6 bis -9 dB.
- Atmosphaere (Regen, Wind, Wald): -12 bis -20 dB, weiter weg (4-12 m), Breite 50-90.
- Ganz leise Details nur, wenn sie eine Geschichte tragen; sonst weg lassen.
- Summe: nie so laut, dass der Limiter dauernd greift. Lieber einzeln runter.

Maskierung
- Zwei Elemente im selben Frequenzband verdecken sich. Regen (breit, hoch) und
  Wind (breit, tief) gehen zusammen; zwei breite Hoehenlagen streiten.
- Faustregel: ein breites Element pro Szene, der Rest schmal und gezielt.
- Wenn zwei Sounds dasselbe erzaehlen, ist einer zu viel.

Stereo und Raum
- Breite ist kein Ersatz für Position: spread hoch = diffus und schwer zu orten.
- Alles, was geortet werden soll (Stimme, einzelner Effekt), bleibt schmal.
- Ein breites Element hinten fuellt den Raum, ohne den Fokus zu nehmen.`,
  },
  {
    id: 'diegese',
    title: 'Diegese und Perspektive',
    summary: 'Innen/Aussen, Naehe, Hoerperspektive, Uebergaenge',
    body: `Diegese: klingt der Raum mit?
- Innenraum: kurzer Hall, wenig Hoehen, Stimmen trockener.
- Aussen: offener, mehr Hoehen, kaum Hall, Atmosphaere traegt den Raum.
- Ein Innen-Sound ohne Hall wirkt wie ein Fremdkoerper; ein Aussen-Sound mit
  viel Hall wirkt wie eine Hoehle.

Perspektive
- Eine Quelle weiter weg wird leiser UND dunkler (Luft daempft Hoehen). Der
  Tiefpass allein macht es nicht, der Pegel muss mit.
- Sehr nahe Quellen (0.3-0.8 m) haben wenig Raumanteil; das Ohr hoert sie fast
  trocken. Naehe entsteht durch Pegel und Detail, nicht durch Rauschen.
- Hinter dem Kopf: Hoehen werden gedaempft, Ortung ist schlechter. Wichtiges
  gehoert nach vorne oder seitlich.

Uebergaenge
- Ein harter Wechsel zwischen zwei Sounds braucht einen Grund (Schnitt, Tuer).
- Fuer einen weichen Uebergang lieber zwei Keyframes mit etwas Abstand als
  viele kleine Schritte.`,
  },
  {
    id: 'loudness',
    title: 'Lautheit und Dynamik',
    summary: 'LUFS, True Peak, Crest, wann normalisieren',
    body: `Messwerte, die zaehlen
- Integrated Loudness (LUFS): der gehoerte Gesamtpegel. Sprachinhalt liegt
  typisch bei -16 bis -23 LUFS; Streaming normalisiert meist auf -14 bis -16.
- True Peak: Spitzen zwischen den Samples. Ueber -1 dBTP wird es riskant, weil
  Encoder clippen koennen.
- Crest/PLR (Peak minus RMS): wie lebendig es ist. Unter etwa 8 dB klingt es
  platt und komprimiert; 12-20 dB ist bei Naturatmosphaeren normal.

Wann normalisieren
- Nicht auf maximale Lautheit ziehen, sondern auf eine Ziel-Lautheit und dann
  Spitzen mit dem Limiter baendigen.
- Ein Dynamikverlust faellt staerker auf als ein paar dB zu leise.
- Stille ist ein Gestaltungsmittel: nicht jede Luecke fuellen.`,
  },
  {
    id: 'bewegung',
    title: 'Bewegung und Keyframes',
    summary: 'Wann Bewegung hilft, wie viele Keys, Tempo',
    body: `Wann Bewegung
- Bewegung erzaehlt eine Geschichte (etwas faehrt vorbei, jemand geht). Ohne
  Grund ist sie Ablenkung.
- Ein statischer Sound an der richtigen Stelle wirkt oft besser als ein Orbit.

Wie viele Keys
- Zwei Keys (Start und Ende) reichen fuer eine geradlinige Bewegung.
- Drei nur, wenn die Bahn eine Kurve macht. Mehr wirken zappelig.
- Keyframes nicht im Sekundentakt setzen; die Engine interpoliert selbst.

Tempo und Radius
- Tempo 0.5-1.0 wirkt ruhig; darueber wird es hektisch.
- Radius 2-6 m ist der normale Bereich. Unter 1 m klebt es am Kopf, ueber 15 m
  ist es Hintergrund.
- Fuer einen Vorbeiflug: Start seitlich vorne, Ende seitlich hinten, gleiche
  Hoehe, Abstand 1-3 Sekunden.`,
  },
];

export function findGuide(id: string): Guide | undefined {
  return GUIDES.find((guide) => guide.id === id);
}

/** Compact list for the tool description — one line per guide. */
export function guideIndex(): string {
  return GUIDES.map((guide) => `${guide.id}: ${guide.summary}`).join('\n');
}
