/**
 * Action catalogue for the Sound Director.
 *
 * Instead of a dozen hand-written tools, the agent calls one tool with an action
 * id from this catalogue. Every action the interface can perform is listed here
 * with its arguments, so the agent can do anything a user can do — including
 * things nobody built a dedicated tool for.
 *
 * CozyClay uses the same idea (one `run_action` tool, actions as data). The
 * catalogue is data, not code the model can invent: an unknown id is rejected.
 */

export interface ActionSpec {
  id: string;
  /** One line the model reads in the tool description. */
  summary: string;
  /** Argument names with a short type hint, e.g. "id: string, gainDb: -48..6". */
  args: string;
  /** Needs confirmation before it runs (destructive or costs money). */
  confirm?: boolean;
}

/**
 * Grouped by area. Keep this list in sync with the executor in App.tsx —
 * `ACTION_IDS` is checked there, and a missing case returns a clear error.
 */
export const ACTIONS: ActionSpec[] = [
  // ---- sounds ----
  { id: 'sound.add', summary: 'Neues Sound-Objekt anlegen', args: 'name: string, azimuth?, elevation?, distance?, gainDb?, spread?, timbre?' },
  { id: 'sound.update', summary: 'Objekt ändern (Position, Pegel, Breite, Stumm, Solo, Loop, Start/Ende)', args: 'id: string, azimuth?, elevation?, distance?, gainDb?, spread?, muted?, solo?, loop?, startOffsetSec?, endSec?, fadeOutSec?, motion?, motionSpeed?' },
  { id: 'sound.delete', summary: 'Objekt löschen', args: 'id: string', confirm: true },
  { id: 'sound.select', summary: 'Objekt auswählen (Panel zeigt es)', args: 'id: string' },
  { id: 'sound.duplicate', summary: 'Gewähltes Objekt duplizieren', args: '(keine)' },
  { id: 'sound.reset', summary: 'Gewähltes Objekt auf Standardwerte zurücksetzen', args: '(keine)' },
  { id: 'sound.keyframes', summary: 'Bewegungspfad setzen (ersetzt den bisherigen)', args: 'id: string, keys: [{t, azimuth, elevation?, distance?}]' },
  { id: 'sound.clearKeyframes', summary: 'Bewegungspfad löschen', args: 'id: string', confirm: true },
  { id: 'sound.fx', summary: 'Effekte setzen (Hall, Material, Unterwasser, innere Stimme)', args: 'id: string, reverb?: {room, wet}|null, material?: {mode}|null, underwater?: {depth}|null, thought?: {amount}|null' },
  { id: 'sound.follow', summary: 'Objekt an ein anderes koppeln', args: 'id: string, parentId: string|null, offset?: {x,y,z}' },
  { id: 'sound.orch', summary: 'Choreografie anwenden (orbit, pendel, spin, kreis, statisch)', args: 'id: string, preset: string, speed?, radius?, amp?' },

  // ---- tracks & timeline ----
  { id: 'track.create', summary: 'Neue Timeline-Spur', args: 'name?: string' },
  { id: 'track.set', summary: 'Spur ändern (Pegel, stumm, solo, Name)', args: 'trackId: string, level?: 0..1.5, muted?, solo?, name?' },
  { id: 'track.placeClip', summary: 'Objekt als Clip auf eine Spur legen', args: 'trackId: string, soundId: string, from: number, to: number' },
  { id: 'track.deleteSource', summary: 'Objekt von einer Spur entfernen', args: 'trackId: string', confirm: true },
  { id: 'timeline.seek', summary: 'Abspielkopf setzen', args: 'seconds: 0..30' },
  { id: 'timeline.play', summary: 'Wiedergabe starten oder stoppen', args: 'playing: boolean' },
  { id: 'timeline.loop', summary: 'Schleife ein/aus', args: 'enabled: boolean' },

  // ---- room & acoustics ----
  { id: 'room.set', summary: 'Raumgrösse in Metern', args: 'widthM?, depthM?, heightM?' },
  { id: 'room.annex', summary: 'Nebenraum mit Tür ein/aus und einstellen', args: 'enabled: boolean, widthM?, depthM?, heightM?, doorWidthM?' },
  { id: 'room.acoustics', summary: 'Akustik-Parameter (HRTF-Modell, Absorption, Hall, Doppler, Ausgang)', args: 'hrtfModel?, absorption?, reverbSize?, airAbsorption?, dopplerAmount?, masterGainDb?, headYawDeg?, headPitchDeg?' },

  // ---- views & UI ----
  { id: 'ui.leftPanel', summary: 'Linkes Panel: objects oder room', args: "'objects'|'room'" },
  { id: 'ui.lowerPanel', summary: 'Unteres Panel: timeline, prompt oder film', args: "'timeline'|'prompt'|'film'" },
  { id: 'ui.collapse', summary: 'Panel ein-/ausklappen', args: "'left'|'right'|'bottom'|'stage', collapsed: boolean" },
  { id: 'ui.camera', summary: 'Kamera-Preset', args: "'perspective'|'top'|'side'|'listener'" },
  { id: 'ui.cameraMode', summary: 'Kamera-Modus', args: "'free'|'cinematic'|'first-person'" },
  { id: 'ui.scene', summary: 'Szenenumgebung', args: "'studio'|'forest'|'ocean'|'rain'|'cave'" },
  { id: 'ui.ring', summary: 'Ring um den Kopf ein/aus', args: 'visible: boolean' },
  { id: 'ui.ku100', summary: 'Live-Wiedergabe über KU100-HRIRs', args: 'enabled: boolean' },
  { id: 'ui.walk', summary: 'Begehbarer Modus ein/aus', args: 'enabled: boolean' },

  // ---- assets & output ----
  { id: 'asset.search', summary: 'Kostenlose Klangsuche (Openverse/Wikimedia/Archive)', args: 'query: string, limit?: 1..10' },
  { id: 'asset.generate', summary: 'Klang per ElevenLabs erzeugen (kostenpflichtig)', args: 'prompt: string, name?: string', confirm: true },
  { id: 'asset.analyse', summary: 'Objekt messen (LUFS, Peak, Stereo, Onsets)', args: 'id: string' },
  { id: 'asset.critique', summary: 'Ganzen Mix messen und bewerten', args: '(keine)' },
  { id: 'asset.compare', summary: 'A/B: gemessene Werte eines Sounds plus geschätzte Lautheit am Ohr', args: 'id: string' },
  { id: 'output.renderWav', summary: 'Mix als WAV rendern und herunterladen', args: '(keine)' },
  { id: 'output.storyboard', summary: 'Kamerashots als JSON exportieren', args: '(keine)' },
  { id: 'output.recordFilm', summary: 'Shot-Liste als Video aufnehmen', args: '(keine)' },

  // ---- projects & history ----
  { id: 'project.export', summary: 'Projekt als JSON speichern', args: '(keine)' },
  { id: 'project.reset', summary: 'Neue Session (Studio-Reset)', args: '(keine)', confirm: true },
  { id: 'history.undo', summary: 'Letzte Änderungen zurücknehmen', args: 'steps?: 1..5' },
  { id: 'history.redo', summary: 'Zurückgenommene Änderungen wiederholen', args: 'steps?: 1..5' },
  { id: 'plan.apply', summary: 'Mehrere Änderungen auf einmal (wird zuerst geprüft)', args: 'ops: [...]' },
  { id: 'scene.blueprint', summary: 'Ganze Szene aus einer Vorlage bauen (Gewitter, Lagerfeuer, Wald, Innenraum, Strasse)', args: 'id: string' },
  { id: 'scene.blueprints', summary: 'Verfügbare Szenen-Vorlagen auflisten', args: '(keine)' },
];

export const ACTION_IDS = new Set(ACTIONS.map((action) => action.id));

/** Compact list for the tool description: id — summary (args). */
export function actionIndex(): string {
  return ACTIONS.map((action) => `${action.id} — ${action.summary} (${action.args})`).join('\n');
}

/** Actions that must never run without an explicit user confirmation. */
export function needsConfirmation(id: string): boolean {
  return ACTIONS.some((action) => action.id === id && action.confirm);
}
