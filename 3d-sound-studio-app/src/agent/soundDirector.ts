/**
 * Sound-Director client: builds the scene summary the model sees and executes
 * the tools the model asks for against the real React state.
 *
 * The scene lives only in the browser, so tools run here — the server function
 * is a stateless LLM step and never touches the scene.
 */
import type { SpatialEmitter } from '../types/studio';
import { findGuide } from './guides';
import { validatePlan, type PlanOp, type PlanValidation } from './plan';
import { ACTION_IDS, needsConfirmation } from './actions';
import { critiqueMix, type Critique, type SoundMeasurement } from './critic';
import type { RoomDimensions } from '../components/RoomAcousticsPanel';

/** One message in the Sound Director conversation. */
export interface AgentChatMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: Array<{ id: string; function?: { name?: string; arguments?: string } }>;
  tool_call_id?: string;
}

export interface AgentSceneSummary {
  room: { widthM: number; depthM: number; heightM: number };
  sounds: Array<{
    id: string;
    name: string;
    azimuth: number;
    elevation: number;
    distance: number;
    gainDb: number;
    spread: number;
    muted: boolean;
    kind: string;
    keyframes: number;
  }>;
}

export function buildSceneSummary(
  emitters: SpatialEmitter[],
  room: RoomDimensions,
  /** Sounds waiting in the review list, so the agent can listen to them. */
  pending?: Array<{ id: string; name: string; status: string; hasAudio: boolean }>,
): AgentSceneSummary & { pendingReview?: unknown } {
  return {
    room: { widthM: room.widthM, depthM: room.depthM, heightM: room.heightM },
    sounds: emitters.map((emitter) => ({
      id: emitter.id,
      name: emitter.name,
      azimuth: Math.round(emitter.azimuth),
      elevation: Math.round(emitter.elevation),
      distance: Number(emitter.distance.toFixed(1)),
      gainDb: Number(emitter.gainDb.toFixed(1)),
      spread: Math.round(emitter.spread ?? 0),
      muted: Boolean(emitter.muted),
      kind: emitter.kind,
      keyframes: emitter.spatialPath?.length ?? 0,
    })),
    // Without this list the agent has no id to pass to listen_sound, which is
    // why it never checked a freshly generated clip.
    ...(pending && pending.length
      ? {
          pendingReview: pending.map((item) => ({
            id: item.id,
            name: item.name,
            status: item.status,
            listenable: item.hasAudio,
          })),
        }
      : {}),
  };
}

export interface ToolHandlers {
  addSound: (args: Record<string, unknown>) => string;
  updateSound: (args: Record<string, unknown>) => string;
  setKeyframes: (args: Record<string, unknown>) => string;
  setRoom: (args: Record<string, unknown>) => string;
  /** Only reached after the user confirmed in the card. */
  deleteSound: (args: Record<string, unknown>) => string;
  /** Only reached after the user confirmed the paid action. */
  generateSound: (args: Record<string, unknown>) => Promise<string>;
  /** Optional: measured audio report for one object. */
  analyseSound?: (args: Record<string, unknown>) => Promise<string>;
  /** Effect chain for one object (reverb/material/underwater/thought). */
  setFx: (args: Record<string, unknown>) => string;
  /** Create a timeline track or place a clip on it. */
  editTrack: (args: Record<string, unknown>) => string;
  /** Mute/solo/gain of a track lane. */
  setTrackGain?: (args: Record<string, unknown>) => string;
  /** Free, licence-checked sound search. */
  searchSounds?: (args: Record<string, unknown>) => Promise<string>;
  /** Validate and apply a multi-op change plan. */
  applyPlan?: (args: Record<string, unknown>) => Promise<string>;
  /** Measure the whole mix and critique it. */
  critiqueMix?: (args: Record<string, unknown>) => Promise<string>;
  /** Take back the last change (or several), like the Undo button. */
  undoEdit?: (args: Record<string, unknown>) => string;
  /** Render a short A/B: current mix against the same mix without the change. */
  compareAB?: (args: Record<string, unknown>) => Promise<string>;
  /**
   * Universal executor: runs any action id from the catalogue. This is what
   * makes the agent as capable as the interface instead of limited to a handful
   * of hand-written tools.
   */
  runAction: (action: string, args: Record<string, unknown>) => Promise<string>;
  /** Build a whole scene from a blueprint. Returns the ops it would apply. */
  buildBlueprint?: (blueprintId: string) => string;
  /**
   * Let the agent actually LISTEN: send a candidate's audio to the ear endpoint
   * and return what the model hears. Numeric analysis cannot tell whether a clip
   * sounds like the thing it should be; this can.
   */
  listenToSound?: (args: Record<string, unknown>) => Promise<string>;
}

/**
 * Run a tool whose confirmation the user just accepted.
 * Destructive and paid actions come through here and nowhere else.
 */
export async function executeConfirmedTool(
  call: { id?: string; function?: { name?: string; arguments?: string } },
  handlers: ToolHandlers,
): Promise<ToolOutcome> {
  const name = call?.function?.name ?? '';
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call?.function?.arguments ?? '{}') as Record<string, unknown>;
  } catch {
    return { name, result: JSON.stringify({ error: 'Ungültige Argumente.' }), requiresConfirmation: false };
  }
  try {
    if (name === 'delete_sound') {
      return { name, result: handlers.deleteSound(args), requiresConfirmation: false };
    }
    if (name === 'generate_sound') {
      return { name, result: await handlers.generateSound(args), requiresConfirmation: false };
    }
    return { name, result: JSON.stringify({ error: `Nicht bestätigbar: ${name}` }), requiresConfirmation: false };
  } catch (error) {
    return {
      name,
      result: JSON.stringify({ error: String((error as Error).message ?? error) }),
      requiresConfirmation: false,
    };
  }
}

export interface ToolOutcome {
  name: string;
  result: string;
  requiresConfirmation: boolean;
  /** Present when the caller must ask the user before running the action. */
  pending?: {
    /** Human-readable question for the confirmation card. */
    title: string;
    detail: string;
    /** Tool call to run once the user agrees. */
    call: { id?: string; function?: { name?: string; arguments?: string } };
  };
}

/** Execute one tool call and return the text that goes back to the model. */
export async function executeAgentTool(
  call: { id?: string; function?: { name?: string; arguments?: string } },
  handlers: ToolHandlers,
): Promise<ToolOutcome> {
  const name = call?.function?.name ?? '';
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(call?.function?.arguments ?? '{}') as Record<string, unknown>;
  } catch {
    return {
      name,
      result: JSON.stringify({ error: 'Ungültige Tool-Argumente (kein JSON).' }),
      requiresConfirmation: false,
    };
  }

  try {
    switch (name) {
      case 'add_sound':
        return { name, result: handlers.addSound(args), requiresConfirmation: false };
      case 'update_sound':
        return { name, result: handlers.updateSound(args), requiresConfirmation: false };
      case 'set_keyframes':
        return { name, result: handlers.setKeyframes(args), requiresConfirmation: false };
      case 'set_room':
        return { name, result: handlers.setRoom(args), requiresConfirmation: false };
      case 'read_guide': {
        const id = typeof args.id === 'string' ? args.id : '';
        const guide = findGuide(id);
        return {
          name,
          result: JSON.stringify(
            guide ? { id: guide.id, title: guide.title, body: guide.body } : { error: `Kein Guide ${id}` },
          ),
          requiresConfirmation: false,
        };
      }
      case 'listen_sound': {
        if (!handlers.listenToSound) {
          return { name, result: JSON.stringify({ error: 'Hören nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: await handlers.listenToSound(args), requiresConfirmation: false };
      }
      case 'build_scene': {
        const blueprint = typeof args.blueprint === 'string' ? args.blueprint : '';
        if (!handlers.buildBlueprint) {
          return { name, result: JSON.stringify({ error: 'Vorlagen nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: handlers.buildBlueprint(blueprint), requiresConfirmation: false };
      }
      case 'run_action': {
        const action = typeof args.action === 'string' ? args.action : '';
        if (!ACTION_IDS.has(action)) {
          return {
            name,
            result: JSON.stringify({
              error: `Unbekannte Aktion ${action}`,
              hint: 'Nutze inspect_actions, um die erlaubten IDs zu sehen.',
            }),
            requiresConfirmation: false,
          };
        }
        const inner = (args.args && typeof args.args === 'object' ? args.args : {}) as Record<string, unknown>;
        if (needsConfirmation(action)) {
          return {
            name,
            result: JSON.stringify({
              status: 'pending_confirmation',
              hint: 'Dem Nutzer wird eine Bestätigungskarte gezeigt.',
            }),
            requiresConfirmation: true,
            pending: {
              title: `Aktion ausführen: ${action}?`,
              detail: `Diese Aktion ist nicht umkehrbar oder kostet Geld. Argumente: ${JSON.stringify(inner).slice(0, 180)}`,
              call,
            },
          };
        }
        return {
          name,
          result: await handlers.runAction(action, inner),
          requiresConfirmation: false,
        };
      }
      case 'search_sounds': {
        if (!handlers.searchSounds) {
          return { name, result: JSON.stringify({ error: 'Suche nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: await handlers.searchSounds(args), requiresConfirmation: false };
      }
      case 'apply_plan': {
        if (!handlers.applyPlan) {
          return { name, result: JSON.stringify({ error: 'Plan nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: await handlers.applyPlan(args), requiresConfirmation: false };
      }
      case 'set_fx':
        return { name, result: handlers.setFx(args), requiresConfirmation: false };
      case 'edit_track':
        return { name, result: handlers.editTrack(args), requiresConfirmation: false };
      case 'set_track_gain':
        if (!handlers.setTrackGain) {
          return { name, result: JSON.stringify({ error: 'nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: handlers.setTrackGain(args), requiresConfirmation: false };
      case 'undo_edit': {
        if (!handlers.undoEdit) {
          return { name, result: JSON.stringify({ error: 'Undo nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: handlers.undoEdit(args), requiresConfirmation: false };
      }
      case 'compare_ab': {
        if (!handlers.compareAB) {
          return { name, result: JSON.stringify({ error: 'Vergleich nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: await handlers.compareAB(args), requiresConfirmation: false };
      }
      case 'critique_mix': {
        if (!handlers.critiqueMix) {
          return { name, result: JSON.stringify({ error: 'Kritik nicht verfügbar' }), requiresConfirmation: false };
        }
        return { name, result: await handlers.critiqueMix(args), requiresConfirmation: false };
      }
      case 'analyse_sound': {
        if (!handlers.analyseSound) {
          return {
            name,
            result: JSON.stringify({ error: 'Analyse nicht verfügbar' }),
            requiresConfirmation: false,
          };
        }
        return {
          name,
          result: await handlers.analyseSound(args),
          requiresConfirmation: false,
        };
      }
      case 'delete_sound': {
        const target = typeof args.id === 'string' ? args.id : '';
        return {
          name,
          result: JSON.stringify({
            status: 'pending_confirmation',
            hint: 'Dem Nutzer wird eine Bestätigungskarte gezeigt. Warte auf seine Antwort.',
          }),
          requiresConfirmation: true,
          pending: {
            title: 'Sound löschen?',
            detail: `Objekt ${target} wird entfernt. Das lässt sich mit Undo zurücknehmen.`,
            call,
          },
        };
      }
      case 'generate_sound': {
        const prompt = typeof args.prompt === 'string' ? args.prompt : '';
        const label = typeof args.name === 'string' ? args.name : '';
        return {
          name,
          result: JSON.stringify({
            status: 'pending_confirmation',
            hint: 'Dem Nutzer wird eine Bestätigungskarte gezeigt, weil ElevenLabs Guthaben kostet.',
          }),
          requiresConfirmation: true,
          pending: {
            title: 'Klang erzeugen? (kostenpflichtig)',
            detail: `ElevenLabs erzeugt „${label || prompt}". Jeder Aufruf kostet Guthaben.`,
            call,
          },
        };
      }
      default:
        return {
          name,
          result: JSON.stringify({ error: `Unbekanntes Tool: ${name}` }),
          requiresConfirmation: false,
        };
    }
  } catch (error) {
    return {
      name,
      result: JSON.stringify({ error: String((error as Error).message ?? error) }),
      requiresConfirmation: false,
    };
  }
}
