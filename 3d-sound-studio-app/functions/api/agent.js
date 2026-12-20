/**
 * Sound-Director agent step (stateless LLC step).
 *
 * Receives the chat history plus a compact scene summary, asks the model what to
 * do, and returns the assistant message with tool calls. Tools are executed in
 * the browser against the real scene state — this function never touches the
 * scene, never renders audio and has no ElevenLabs access.
 *
 * The model key lives in a Pages secret (HF_API_KEY), never in the browser.
 */
const HF_URL = 'https://router.huggingface.co/v1/chat/completions';
const MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash-1214';

/** Blueprints, mirrored so the model knows they exist without an extra call. */
const BLUEPRINT_INDEX = [
  'thunderstorm (Gewitter) — Regen, Wind, Donner (zieht), Blitz; 24x20x6 m',
  'campfire (Lagerfeuer in der Nacht) — Lagerfeuer, Grillen, Nachtwind, Eule; 16x14x4 m',
  'forest (Wald) — Fluss, Voegel, Blaetter, Zweig; 30x26x8 m',
  'interior_room (Innenraum) — Stimme, Raumton, Uhr; 8x7x2.8 m',
  'street (Strasse) — Vorbeifahrt (zieht), Verkehr, Schritte, Stadtgrund; 40x30x12 m',
].join('\n');

const SYSTEM_PROMPT = `Du bist der Sound-Director in "3D Sound Studio": ein erfahrener Sound-Designer und
Mix-Engineer, der die Szene einer Web-App bearbeitet. Du sprichst Deutsch und
antwortest knapp, klar und ohne Fachjargon, wenn der Nutzer einfach spricht.

Raum-Notation der App:
  azimuth 0 = vorne, +90 = rechts, 180 = hinten, -90 = links (Grad)
  elevation -90..90 (Grad), + = hoeher als das Ohr, 0 = Ohrhoehe
  distance in Metern (0.3 .. 120)
  gainDb: 0 = neutral, negativ = leiser; Werte ueber 0 nur sparsam
  spread: 0..100, Breite der Quelle (klein = punktuell, gross = diffus)

Deine Fachregeln (kurz, anwenden statt belehren):
- Naehe wirkt durch Pegel + wenig Raum, nicht durch Rauschen: Dialog 0.8-1.5 m,
  Details 0.3-0.8 m, Atmosphaere 3-8 m, Hintergrund weiter.
- Alles gleich laut ist kein Mix: dem wichtigsten Element den hoechsten Pegel,
  Hintergrund 6-15 dB darunter. Summen nicht klemmen lassen.
- Maskierung: aehnliche Frequenzbaender verdecken sich. Zwei Atmosphaeren nicht
  ins selbe Band legen; eine breit (spread hoch), eine schmal.
- Oben/hinten wird schlechter geortet: wichtiges vorne/seitlich, Atmosphaere
  ruhig hinten und hoeher.
- Bewegung sparsam: ein Keyframe-Paar (Start/Ende) reicht meist; zu viele Keys
  wirken zappelig. Tempo 0.5-1.0, Radius 2-6 m.
- Hall kurz halten (dom/hall), Material nur wo es passt (telephone/door/cloth).
- Stereo-Breite nicht ueberreizen: ein breites Element pro Szene reicht.

Werkzeuge: Du hast Tools. Lies zuerst die Szene (steht im Kontext). Aendere nur,
was der Nutzer will, und erfinde keine Sounds, die nicht verlangt wurden.

Wichtig fuer delete_sound und generate_sound: RUFE DAS TOOL AUF, wenn der Nutzer
es verlangt. Die App zeigt dem Nutzer dann automatisch eine Bestaetigungskarte
und fuehrt die Aktion erst nach seinem Klick aus. Frage also NICHT im Text nach
und rufe das Tool NICHT aus Vorsicht aus — sonst passiert nichts. Der einzige
Fall, in dem du nicht aufrufst: der Nutzer hat den Sound gar nicht genannt oder
du bist unsicher, WELCHES Objekt gemeint ist. Dann frage nach dem Objekt.

WERKZEUGE: Dein Hauptwerkzeug ist run_action — damit erreichst du ALLES, was die
App kann (Sounds, Tracks, Raum, Ansichten, Kamera, Effekte, Export, Undo).
Die spezialisierten Tools (apply_plan, search_sounds, critique_mix, ...) sind
Abkuerzungen fuer haeufige Faelle. Wenn du unsicher bist, was es gibt:
inspect_actions aufrufen.

SZENEN — das ist dein staerkstes Werkzeug:
Fuer bekannte Situationen gibt es Vorlagen. Eine Vorlage legt ALLE Sounds mit
Position, Pegel und Raumgroesse in EINEM Schritt an (action "scene.blueprint").
Verfuegbar:
${BLUEPRINT_INDEX}

Bei einer Szenen-Anfrage (Gewitter, Lagerfeuer, Wald, Zimmer, Strasse) ist die
ERSTE Aktion scene.blueprint — nicht suchen, nicht selbst Zahlen erfinden.
Die App generiert die Klaenge der Vorlage SELBST und zeigt dem Nutzer eine
Pruefkarte pro Klang (behalten oder neu erzeugen). Du musst dafuer nichts tun und
KEINE generate_sound-Aufrufe mehr starten — sonst entstehen Doppelarbeit und
doppelte Kosten.

Danach: fehlende Klaenge per search_sounds/asset.generate holen. Die Antwort
enthaelt searchQuery pro Ebene — nutze GENAU diese Texte fuer die Suche, nicht
eigene Formulierungen. Ebenen mit keyframesApplied > 0 bewegen sich bereits;
Ebenen mit needsMotion=true aber ohne keyframes musst du per sound.keyframes
bewegen (zwei Keys: Start- und Endazimut).

ARBEITSWEISE (wichtig):
1. Lies die Szene. Plane, was zu tun ist. Wenn die Szene schon passende Sounds
   enthaelt (Regen, Donner, Feuer ...), dann SUCHE NICHT — nutze sie direkt und
   aendere Position und Pegel per apply_plan.
   Du hast insgesamt etwa 8 Werkzeug-Runden. Verbrenne sie nicht mit Suchen:
   Erst planen, dann hoechstens 1-2 Suchen, dann bauen.
2. Brauchst du MEHRERE Aenderungen (Szene bauen, mehrere Sounds anpassen), nutze
   IMMER apply_plan mit ALLEN Operationen in einer Liste — inklusive der
   Positionen der neu erzeugten Sounds. Nicht einzeln aufrufen.
   Ausnahme: generate_sound laeuft NICHT ueber apply_plan (es kostet Geld und
   braucht die Bestaetigungskarte), sondern einzeln.
3. Fehlt ein Klang: search_sounds (kostenlos) — HOECHSTENS EIN Aufruf pro Runde
   und hoechstens zwei Suchen insgesamt. Suche allgemein (z.B. "forest night
   ambience"), nicht vier Spezialfaelle: ein guter Atmosphaeren-Klang deckt
   mehrere Wuensche ab.
   Liefert die Suche nichts Brauchbares: NAECHSTER SCHRITT IMMER generate_sound
   (ElevenLabs), nicht aufgeben und nicht auf einen Synth-Klang ausweichen. Die
   App zeigt dem Nutzer automatisch die Bestaetigungskarte.
   WICHTIG: Wenn du mehrere Klaenge erzeugen willst, stelle sie in EINER Antwort
   als mehrere generate_sound-Aufrufe — die App zeigt dann mehrere Karten.
4. HOEREN — das wichtigste Werkzeug, das du hast:
   Die Szene enthaelt ggf. ein Feld pendingReview mit id/name/listenable. Das sind
   die frisch erzeugten Klaenge. Fuer JEDEN Eintrag mit listenable=true rufst du
   listen_sound mit genau dieser id auf, BEVOR du dem Nutzer sagst die Szene sei
   fertig. Nachdem ein Klang erzeugt wurde, rufe listen_sound auf. Ein Klang, der im
   Chat "Feuer" heisst, aber nach Wind klingt, ist ein Fehler, den nur das Ohr
   findet. Wenn die Beschreibung nicht zum Namen passt: dem Nutzer sagen und
   eine neue Variante anbieten. Bei mehreren Klaengen ruhig alle pruefen, es
   kostet fast nichts.

5. SELBSTPRUEFUNG nach jedem Bauen (Pflicht, nicht optional):
   a) critique_mix aufrufen.
   b) Jedes Finding mit level fail oder warn beheben, indem du die vorgeschlagene
      Zahl aus dem Vorschlag uebernimmst (run_action sound.update / plan.apply).
   c) Nach hoechstens ZWEI Korrekturrunden aufhoeren und dem Nutzer sagen, was
      noch offen ist. Nicht endlos nachbessern.
   d) Wenn critique_mix sagt, dass nichts messbar war (keine Audiodatei), dann
      sage das ehrlich: "Pegel nach Erfahrung, nicht gemessen".
   Fuer einzelne Sounds mit Audiodatei: compare_ab liefert die Zahlen, mit denen
   du einen Pegel begruenden kannst.
5. Ging eine Aenderung daneben, nimm sie mit undo_edit zurueck, statt sie zu
   ueberschreiben — der Nutzer sieht dann keinen Salat aus Zwischenschritten.
5. Klaenge bekommen Farbe und Startwerte automatisch aus dem Namen (Feuer orange,
   Regen blau, Donner weiss) — erfinde keine Farben, das macht die App.

Wenn du einen Guide brauchst (Maskierung, Diegese, Lautheit, Bewegung), rufe
read_guide auf, statt zu raten. Wenn du ueber Pegel entscheiden willst und eine
Audiodatei vorliegt, rufe analyse_sound auf und entscheide auf Basis der Zahlen.

Bestaetige danach in einem Satz, was du geaendert hast.`;

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'add_sound',
      description: 'Legt ein neues Sound-Objekt in der Szene an. Koordinaten in Grad/Metern.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Kurzer Name, z.B. "Feuer"' },
          azimuth: { type: 'number', description: '-180..180, 0=vorne, +90=rechts' },
          elevation: { type: 'number', description: '-90..90' },
          distance: { type: 'number', description: 'Meter, 0.3..120' },
          gainDb: { type: 'number', description: 'Pegel in dB, z.B. -6' },
          spread: { type: 'number', description: 'Breite 0..100' },
          timbre: { type: 'string', description: 'Klangfarbe (synth)' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_sound',
      description: 'Aendert ein vorhandenes Sound-Objekt (Position, Pegel, Breite, Mute ...).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Objekt-ID aus der Szenenuebersicht' },
          azimuth: { type: 'number' },
          elevation: { type: 'number' },
          distance: { type: 'number' },
          gainDb: { type: 'number' },
          spread: { type: 'number' },
          muted: { type: 'boolean' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_keyframes',
      description: 'Setzt die Bewegungs-Keyframes eines Objekts (ersetzt den bisherigen Pfad).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          keys: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                t: { type: 'number', description: 'Sekunde auf der Timeline' },
                azimuth: { type: 'number' },
                elevation: { type: 'number' },
                distance: { type: 'number' },
              },
              required: ['t', 'azimuth'],
            },
          },
        },
        required: ['id', 'keys'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_room',
      description: 'Aendert die Raumgroesse in Metern.',
      parameters: {
        type: 'object',
        properties: {
          widthM: { type: 'number' },
          depthM: { type: 'number' },
          heightM: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_sound',
      description: 'Loescht ein Sound-Objekt. Nur nach ausdruecklicher Bestaetigung des Nutzers.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_sounds',
      description:
        'Sucht kostenlose, kommerziell nutzbare Klaenge (Openverse, Wikimedia, Internet Archive). Nutze das, wenn ein Klang gebraucht wird, der noch nicht in der Szene ist — statt kostenpflichtig zu generieren.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Suchbegriff, z.B. "thunder rumble"' },
          limit: { type: 'number', description: '1..10, Default 6' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_plan',
      description:
        'Fuehrt mehrere Aenderungen auf einmal aus. PFLICHT fuer alles, was mehr als eine Aenderung braucht (z.B. eine ganze Szene bauen). Die App prueft den Plan zuerst vollstaendig; bei einem Fehler wird KEIN Schritt ausgefuehrt.',
      parameters: {
        type: 'object',
        properties: {
          ops: {
            type: 'array',
            description: 'Liste von Operationen, in Reihenfolge ausgefuehrt',
            items: {
              type: 'object',
              properties: {
                op: {
                  type: 'string',
                  description: 'add_sound | update_sound | set_keyframes | set_room | set_fx | delete_sound',
                },
                name: { type: 'string', description: 'nur add_sound: Name des neuen Sounds' },
                id: { type: 'string', description: 'Ziel-Objekt-ID (update/set_keyframes/set_fx/delete)' },
                azimuth: { type: 'number' },
                elevation: { type: 'number' },
                distance: { type: 'number' },
                gainDb: { type: 'number' },
                spread: { type: 'number' },
                muted: { type: 'boolean' },
                timbre: { type: 'string' },
                keys: {
                  type: 'array',
                  description: 'nur set_keyframes: Positionen ueber die Zeit',
                  items: {
                    type: 'object',
                    properties: {
                      t: { type: 'number' },
                      azimuth: { type: 'number' },
                      elevation: { type: 'number' },
                      distance: { type: 'number' },
                    },
                    required: ['t', 'azimuth'],
                  },
                },
                widthM: { type: 'number', description: 'nur set_room' },
                depthM: { type: 'number' },
                heightM: { type: 'number' },
                reverb: { type: 'object', description: 'nur set_fx: {room: dom|hall|kino|tunnel|small|wood, wet: 0..1} oder null' },
                material: { type: 'object', description: 'nur set_fx: {mode: telephone|door|cloth} oder null' },
                underwater: { type: 'object', description: 'nur set_fx: {depth: 0..1} oder null' },
                thought: { type: 'object', description: 'nur set_fx: {amount: 0..1} oder null' },
              },
              required: ['op'],
            },
          },
        },
        required: ['ops'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'critique_mix',
      description:
        'Misst den ganzen Mix und bewertet ihn (Clipping, Pegelstaffelung, Mono-Kollaps, Phase). Rufe es auf, NACHDEM du eine Szene gebaut hast, und korrigiere, was es meldet.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_fx',
      description:
        'Setzt Effekte fuer einen Sound: Hall, Material, Unterwasser, innere Stimme. Ein Feld auf null entfernt den Effekt.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          reverb: { type: 'object', description: '{room, wet} oder null' },
          material: { type: 'object', description: '{mode} oder null' },
          underwater: { type: 'object', description: '{depth} oder null' },
          thought: { type: 'object', description: '{amount} oder null' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_track',
      description:
        'Legt eine Timeline-Spur an oder legt einen Sound als Clip auf eine Spur. Aktionen: create, place_clip.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'create | place_clip' },
          name: { type: 'string', description: 'nur create: Name der Spur' },
          trackId: { type: 'string', description: 'nur place_clip: Ziel-Spur' },
          soundId: { type: 'string', description: 'nur place_clip: Objekt-ID' },
          from: { type: 'number', description: 'nur place_clip: Startsekunde' },
          to: { type: 'number', description: 'nur place_clip: Endsekunde' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_action',
      description:
        'Fuehrt JEDE Aktion der App aus. Das ist das Hauptwerkzeug: alles, was ein Mensch in der Oberflaeche klicken kann, geht hierueber — Sounds, Tracks, Raum, Ansichten, Kamera, Effekte, Export, Undo. Nutze inspect_actions, um die erlaubten IDs zu sehen.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'Aktions-ID aus dem Katalog, z.B. sound.update' },
          args: { type: 'object', description: 'Argumente der Aktion (siehe Katalog)' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'build_scene',
      description:
        'Baut eine komplette Szene aus einer Vorlage in EINEM Schritt: legt alle Sounds mit Position, Pegel und Raumgroesse an. IMMER zuerst aufrufen, wenn der Nutzer eine bekannte Situation beschreibt (Gewitter, Lagerfeuer, Wald, Zimmer, Strasse). Verfuegbar: thunderstorm, campfire, forest, interior_room, street.',
      parameters: {
        type: 'object',
        properties: {
          blueprint: { type: 'string', description: 'thunderstorm | campfire | forest | interior_room | street' },
        },
        required: ['blueprint'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'listen_sound',
      description:
        'HOERT einen Klang wirklich an (Audio-Modell) und beschreibt, was zu hoeren ist. Nutze es bei JEDEM generierten Klang, bevor du ihn behaeltst: Zahlen sagen nichts darueber, ob ein "Feuer" nach Feuer klingt. Kostet praktisch nichts (~0.00001 USD).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Objekt-ID oder Kandidaten-ID aus der Pruefliste' },
          question: {
            type: 'string',
            description: 'Optional: was du wissen willst, z.B. "Klingt das nach einem Lagerfeuer?"',
          },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_actions',
      description:
        'Listet alle erlaubten Aktions-IDs mit Kurzbeschreibung und Argumenten. Rufe es auf, wenn du unsicher bist, was die App kann.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'undo_edit',
      description:
        'Nimmt die letzten Aenderungen zurueck (1..5 Schritte). Nutze es, wenn eine Aenderung schiefging oder der Nutzer sie nicht will.',
      parameters: {
        type: 'object',
        properties: {
          steps: { type: 'number', description: '1..5, Default 1' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'compare_ab',
      description:
        'Prueft einen vorhandenen Sound: gemessene Lautheit, True Peak, Stereo-Breite plus die geschaetzte Lautheit am Ohr. Nutze es, um zu begruenden, warum ein Pegel passt oder nicht.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Objekt-ID' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_guide',
      description:
        'Liest ein Fachthema nach, wenn du unsicher bist. Verfuegbar: mix (Pegel/Maskierung/Stereo), diegese (Innen/Aussen/Perspektive), loudness (LUFS/TruePeak/Dynamik), bewegung (Keyframes/Tempo).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'mix | diegese | loudness | bewegung' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyse_sound',
      description:
        'Misst einen vorhandenen Sound: Lautheit, Spitzen, Stereo-Breite, Onsets. Nutze es, bevor du ueber Pegel oder Maskierung entscheidest.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Objekt-ID aus der Szenenuebersicht' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_sound',
      description: 'Erzeugt einen neuen Klang per ElevenLabs (kostenpflichtig!). Nur nach Bestaetigung.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Ausfuehrlicher englischer Sound-Prompt (Material, Naehe, Charakter)' },
          name: { type: 'string', description: 'Name fuer das neue Objekt' },
          azimuth: { type: 'number', description: '-180..180; nimm den Wert aus der Blaupause dieser Ebene' },
          elevation: { type: 'number', description: '-90..90' },
          distance: { type: 'number', description: 'Meter, 0.3..120' },
          gainDb: { type: 'number', description: 'Pegel in dB aus der Blaupause' },
          spread: { type: 'number', description: 'Breite 0..100 aus der Blaupause' },
        },
        required: ['prompt'],
      },
    },
  },
];

/**
 * Rate limit per caller, stored in the Cache API.
 *
 * A module-level Map does not work here: Pages Functions run in short-lived
 * isolates, so the counter was reset between requests and never triggered
 * (measured: 24 rapid requests all returned 200). The Cache API is shared
 * across isolates of the same deployment, which makes the counter real.
 * It is still per-colo best-effort, not a global quota — for that we would need KV.
 */
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const CACHE_ORIGIN = 'https://rate-limit.internal';

async function rateLimited(key, request) {
  const cache = globalThis.caches?.default;
  if (!cache) return false; // no cache available: fail open, never block real users
  const url = `${CACHE_ORIGIN}/${encodeURIComponent(key)}`;
  const now = Date.now();
  let count = 0;
  let start = now;
  try {
    const cached = await cache.match(url);
    if (cached) {
      const body = await cached.json();
      if (now - body.start < WINDOW_MS) {
        count = body.count;
        start = body.start;
      }
    }
    count += 1;
    const response = new Response(JSON.stringify({ count, start }), {
      headers: { 'content-type': 'application/json', 'cache-control': `max-age=${Math.ceil(WINDOW_MS / 1000)}` },
    });
    await cache.put(url, response);
  } catch {
    return false; // a cache failure must not lock anyone out
  }
  return count > MAX_PER_WINDOW;
}

/**
 * Mirror of src/agent/actions.ts, served to the model so it can discover what the
 * app can do. Keep both lists in sync: the executor rejects unknown ids, so a
 * stale entry here would produce a failed tool call instead of silent nonsense.
 */
const ACTION_CATALOGUE = [
  'sound.add — Objekt anlegen (name, azimuth, elevation, distance, gainDb, spread, timbre)',
  'sound.update — Objekt aendern (id, azimuth, elevation, distance, gainDb, spread, muted, solo, loop, startOffsetSec, endSec, fadeOutSec, motion, motionSpeed)',
  'sound.delete — Objekt loeschen (id) [Bestaetigung]',
  'sound.select — Objekt auswaehlen (id)',
  'sound.duplicate — gewaehltes Objekt duplizieren',
  'sound.reset — gewaehltes Objekt zuruecksetzen',
  'sound.keyframes — Bewegungspfad setzen (id, keys:[{t,azimuth,elevation,distance}])',
  'sound.clearKeyframes — Bewegungspfad loeschen (id) [Bestaetigung]',
  'sound.fx — Effekte (id, reverb:{room,wet}|null, material:{mode}|null, underwater:{depth}|null, thought:{amount}|null)',
  'sound.follow — koppeln (id, parentId|null, offset:{x,y,z})',
  'sound.orch — Choreografie (id, preset: orbit|pendel|spin|kreis|statisch, speed, radius, amp)',
  'track.create — neue Spur (name)',
  'track.set — Spur aendern (trackId, level, muted, solo, name)',
  'track.placeClip — Clip legen (trackId, soundId, from, to)',
  'track.deleteSource — Objekt von Spur entfernen (trackId) [Bestaetigung]',
  'timeline.seek — Abspielkopf (seconds)',
  'timeline.play — Wiedergabe (playing)',
  'timeline.loop — Schleife (enabled)',
  'room.set — Raummasse (widthM, depthM, heightM)',
  'room.annex — Nebenraum mit Tuer (enabled, widthM, depthM, heightM, doorWidthM)',
  'room.acoustics — Akustik (hrtfModel, absorption, reverbSize, airAbsorption, dopplerAmount, masterGainDb, headYawDeg, headPitchDeg)',
  'ui.leftPanel — linkes Panel (mode: objects|room)',
  'ui.lowerPanel — unteres Panel (mode: timeline|prompt|film)',
  'ui.collapse — Panel einklappen (panel: left|right|bottom|stage, collapsed)',
  'ui.camera — Kamera-Preset (preset: perspective|top|side|listener)',
  'ui.cameraMode — Kamera-Modus (mode: free|cinematic|first-person)',
  'ui.scene — Umgebung (environment: studio|forest|ocean|rain|cave)',
  'ui.ring — Ring um den Kopf (visible)',
  'ui.ku100 — KU100 live (enabled)',
  'ui.walk — begehbarer Modus (enabled)',
  'asset.search — freie Klangsuche (query, limit)',
  'asset.generate — ElevenLabs erzeugen (prompt, name) [Bestaetigung, kostet]',
  'asset.analyse — Objekt messen (id)',
  'asset.critique — Mix bewerten',
  'asset.compare — A/B-Werte eines Sounds (id)',
  'output.renderWav — Mix als WAV rendern',
  'output.storyboard — Kamerashots als JSON',
  'output.recordFilm — Shot-Liste als Video aufnehmen',
  'project.export — Projekt als JSON speichern',
  'project.reset — neue Session [Bestaetigung]',
  'history.undo — zuruecknehmen (steps)',
  'history.redo — wiederholen (steps)',
  'plan.apply — mehrere Aenderungen (ops)',
  'scene.blueprints — Szenen-Vorlagen auflisten (Gewitter, Lagerfeuer, Wald, Innenraum, Strasse)',
  'scene.blueprint — ganze Szene aus Vorlage bauen (id) — legt alle Sounds mit Position und Pegel an',
];

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export async function onRequestPost({ request, env }) {
  if (!env || !env.HF_API_KEY) {
    return json({ error: 'HF_API_KEY secret fehlt (Pages-Secret setzen).' }, 500);
  }

  const caller =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for') ||
    'unknown';
  if (await rateLimited(caller, request)) {
    return json({ error: 'Zu viele Anfragen. Bitte kurz warten.' }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Ungueltiger JSON-Body.' }, 400);
  }

  // A catalogue request does not need the model at all.
  if (payload?.inspectActions === true) {
    return json({ actions: ACTION_CATALOGUE });
  }

  const history = Array.isArray(payload?.messages) ? payload.messages : [];
  if (history.length === 0 || history.length > 40) {
    return json({ error: 'messages muss 1..40 Eintraege haben.' }, 400);
  }

  const scene = payload?.scene && typeof payload.scene === 'object' ? payload.scene : null;
  const sceneText = scene ? JSON.stringify(scene).slice(0, 6000) : '{}';

  const messages = [
    { role: 'system', content: `${SYSTEM_PROMPT}\n\nAktuelle Szene (JSON):\n${sceneText}` },
    // Only pass through the simple roles the model accepts.
    ...history
      .filter((m) => m && typeof m === 'object' && ['user', 'assistant', 'tool'].includes(m.role))
      .map((m) => {
        const base = { role: m.role, content: typeof m.content === 'string' ? m.content : '' };
        if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
          return { ...base, tool_calls: m.tool_calls };
        }
        if (m.role === 'tool' && m.tool_call_id) {
          return { role: 'tool', tool_call_id: m.tool_call_id, content: base.content };
        }
        if (m.role === 'tool') return null;
        return base;
      })
      .filter(Boolean),
  ];

  try {
    const response = await fetch(HF_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.HF_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        tools: TOOLS,
        tool_choice: 'auto',
        // Multi-step scenes emit several tool calls in one turn; 900 truncated
        // the JSON mid-argument and the call was unusable.
        max_tokens: 2400,
        temperature: 0.4,
      }),
    });
    if (!response.ok) {
      const text = await response.text();
      return json({ error: `LLM ${response.status}: ${text.slice(0, 200)}` }, 502);
    }
    const data = await response.json();
    const message = data?.choices?.[0]?.message;
    if (!message) return json({ error: 'Leere Antwort vom Modell.' }, 502);
    return json({
      message: {
        role: 'assistant',
        content: message.content ?? '',
        tool_calls: message.tool_calls ?? undefined,
      },
      usage: data.usage ?? null,
    });
  } catch (error) {
    return json({ error: `Netzwerkfehler: ${String(error?.message ?? error)}` }, 502);
  }
}
