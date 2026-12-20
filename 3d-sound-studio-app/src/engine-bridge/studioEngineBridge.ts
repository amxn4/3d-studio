import * as core from '../vendor/engine-core/index.js';
import type { RoomAcoustics, SpatialEmitter, TimelineTrack } from '../types/studio';
import { ownerSpatialEmittersToScene } from './legacy/index.js';
export interface StudioEngineState {
  sceneId: string;
  revision: number;
  hash: string;
  nodes: number;
  audioSources: number;
  colliders: number;
  warnings: string[];
  lastAction: string;
}

export interface AcousticProbe {
  sourceId: string;
  distanceM: number;
  delayMs: number;
  direct: boolean;
  reflections: number;
  gain: number;
}

export interface SceneAudit {
  sceneId: string;
  nodes: Array<{ id: string; kind: string; position: { x: number; y: number; z: number } }>;
  sources: Array<{
    id: string;
    name: string;
    kind: string;
    groupId: string | null;
    gain: number;
    muted: boolean;
    anchor: string | null;
  }>;
  tracks: number;
  unmatchedUiEmitters: string[];
}

export interface StudioEngineBridge {
  /** Rebuild canonical scene from current UI state; returns a compact status. */
  sync(input: {
    emitters: SpatialEmitter[];
    tracks: TimelineTrack[];
    acoustics: RoomAcoustics;
    environment: string;
  }): StudioEngineState;
  /** Plan a prompt against the live canonical scene. Rejects unsupported prompts. */
  plan(prompt: string): {
    planId: string;
    runId: string;
    operations: number;
    steps: Array<{ step_id: string; label: string; op_ids: string[]; status?: string }>;
    unresolved: Array<{ id: string; kind: string; prompt: string }>;
    warnings: string[];
  };
  /** Preview + apply the last planned operation set through the core transaction. */
  commitPlanned(): { revision: number; hash: string; nodes: number };
  /** Drop only the pending prompt plan; committed scene is untouched. */
  discardPlanned(): void;
  /** Read-only acoustic probe for a UI source position vs. the listener. */
  probe(sourceId: string): AcousticProbe | null;
  /** Structural audit of the canonical document (what the UI actually feeds). */
  audit(): SceneAudit;
  status(): StudioEngineState;
  dispose(): void;
}

interface CoreEngine {
  revision: number;
  hash: string;
  getScene(): unknown;
  previewPlan(plan: unknown): { patch_id: string };
  applyPlan(plan: unknown, approval: { approvedPatchId: string }): {
    revision: number;
    hash: string;
    scene: { nodes: unknown[] };
  };
}
interface MappedScene {
  sceneId: string;
  revision?: number;
  nodes: unknown[];
  audioSources: unknown[];
  colliders: unknown[];
}

interface Vec3 { x: number; y: number; z: number }

const coreApi = core as unknown as {
  queryAcoustics: (
    scene: unknown,
    source: Vec3,
    listener: Vec3,
    options?: Record<string, unknown>,
  ) => unknown;
  OperationExecutor: new (scene: unknown, options?: unknown) => CoreEngine;
  createScene: (input: Record<string, unknown>) => unknown;
  planScenePrompt: (prompt: string, options: Record<string, unknown>) => PlannedPrompt;
};

interface PlannedPrompt {
  plan_id: string;
  run_id: string;
  operations: unknown[];
  steps: Array<{ step_id: string; label: string; op_ids: string[]; status?: string }>;
  unresolved: Array<{ id: string; kind: string; prompt: string }>;
  warnings: string[];
}

const SCENE_ID = 'studio-live-session';

/**
 * Bridges the owner UI's in-memory studio state into the canonical scene engine.
 * UI stays the presentation owner; canonical documents and revisions live here.
 * This does not touch Web Audio, DOM, or any owner archive file.
 */
export function createStudioEngineBridge(): StudioEngineBridge {
  let engine: CoreEngine = new coreApi.OperationExecutor(
    coreApi.createScene({ sceneId: SCENE_ID, name: '3D Sound Studio session', duration: 30 }),
    { capabilities: { primitives: ['plane', 'box', 'sphere', 'cylinder'] } },
  );
  let pending: PlannedPrompt | null = null;
  let lastAction = 'initialized';
  let lastUiEmitters: SpatialEmitter[] = [];

  function meta(warnings: string[] = []): StudioEngineState {
    const scene = engine.getScene() as unknown as MappedScene;
    return {
      sceneId: scene.sceneId,
      revision: engine.revision,
      hash: engine.hash,
      nodes: scene.nodes.length,
      audioSources: scene.audioSources.length,
      colliders: scene.colliders.length,
      warnings,
      lastAction,
    };
  }

  return {
    sync(input) {
      lastUiEmitters = input.emitters;
      const { scene, report } = ownerSpatialEmittersToScene({
        emitters: input.emitters,
        tracks: input.tracks,
        acoustics: input.acoustics,
        sceneId: SCENE_ID,
        name: '3D Sound Studio session',
        environment: input.environment,
      });
      const warnings = [...(report?.warnings ?? [])].slice(0, 6);
      try {
        // Re-seat the whole mapped document; keeps revision monotonic as one edit.
        engine = new coreApi.OperationExecutor(scene, { capabilities: { primitives: ['plane', 'box', 'sphere', 'cylinder'] } });
        lastAction = `synced ${scene.nodes.length} nodes / ${scene.audioSources.length} sources from UI`;
        return meta(warnings);
      } catch (error) {
        lastAction = `sync rejected: ${(error as Error).message}`;
        return meta([...warnings, lastAction]);
      }
    },

    plan(prompt) {
      const scene = engine.getScene() as unknown as MappedScene;
      const planned = coreApi.planScenePrompt(prompt, {
        sceneId: scene.sceneId,
        baseRevision: engine.revision,
        seed: 7,
        requestId: 'studio-prompt',
      });
      pending = planned;
      lastAction = `planned ${planned.operations.length} operations`;
      return {
        planId: planned.plan_id,
        runId: planned.run_id,
        operations: planned.operations.length,
        steps: planned.steps,
        unresolved: planned.unresolved,
        warnings: planned.warnings,
      };
    },

    commitPlanned() {
      if (!pending) throw new Error('No planned prompt is awaiting approval.');
      const preview = engine.previewPlan(pending);
      const applied = engine.applyPlan(
        { ...pending, mode: 'apply' },
        { approvedPatchId: preview.patch_id },
      );
      pending = null;
      lastAction = `applied revision ${applied.revision}`;
      return { revision: applied.revision, hash: applied.hash, nodes: applied.scene.nodes.length };
    },

    discardPlanned() {
      pending = null;
      lastAction = 'prompt plan discarded';
    },

    probe(sourceId) {
      type ProbeNode = { id: string; transform: { position: Vec3 }; worldTransform?: { position: Vec3 } };
      type ProbeSource = { id: string; spatial?: { nodeId?: string; position?: Vec3 } };
      const scene = engine.getScene() as unknown as { nodes: ProbeNode[]; audioSources: ProbeSource[] };
      const source = scene.audioSources.find((item) => item.id === sourceId);
      if (!source) return null;
      let position: Vec3 | null = null;
      if (source.spatial?.nodeId) {
        const node = scene.nodes.find((item) => item.id === source.spatial?.nodeId);
        position = node ? node.worldTransform?.position ?? node.transform.position : null;
      } else if (source.spatial?.position) {
        position = source.spatial.position;
      }
      if (!position) return null;
      try {
        const result = coreApi.queryAcoustics(
          scene,
          position,
          { x: 0, y: 1.45, z: 0 },
          { maxPaths: 4 },
        ) as { distance: number; delaySeconds: number; direct: boolean; gain: number; reflections?: unknown[] };
        return {
          sourceId,
          distanceM: result.distance,
          delayMs: result.delaySeconds * 1000,
          direct: result.direct,
          reflections: result.reflections?.length ?? 0,
          gain: result.gain,
        };
      } catch {
        return null;
      }
    },

    audit() {
      type AuditNode = { id: string; kind?: string; enabled?: boolean; transform: { position: Vec3 } };
      type AuditSource = {
        id: string; name?: string; kind?: string; groupId?: string; gain?: number;
        muted?: boolean; spatial?: { nodeId?: string };
        extensions?: { ownerStudio?: { emitterId?: string } };
      };
      const scene = engine.getScene() as unknown as {
        sceneId: string; nodes: AuditNode[]; audioSources: AuditSource[];
        timeline?: { tracks?: unknown[] };
      };
      const uiIds = new Set(lastUiEmitters.map((emitter) => emitter.id));
      const mapped = new Set(
        scene.audioSources
          .map((source) => source.extensions?.ownerStudio?.emitterId)
          .filter((value): value is string => typeof value === 'string'),
      );
      return {
        sceneId: scene.sceneId,
        nodes: scene.nodes.map((node) => ({
          id: node.id,
          kind: String(node.kind ?? 'mesh'),
          position: node.transform?.position ?? { x: 0, y: 0, z: 0 },
        })),
        sources: scene.audioSources.map((source) => ({
          id: source.id,
          name: String(source.name ?? source.id),
          kind: String(source.kind ?? 'sound'),
          groupId: source.groupId ?? null,
          gain: Number(source.gain ?? 1),
          muted: Boolean(source.muted),
          anchor: source.spatial?.nodeId ?? null,
        })),
        tracks: scene.timeline?.tracks?.length ?? 0,
        unmatchedUiEmitters: lastUiEmitters
          .map((emitter) => emitter.id)
          .filter((id) => uiIds.has(id) && !mapped.has(id)),
      };
    },

    status() {
      return meta();
    },

    dispose() {
      pending = null;
      lastAction = 'disposed';
    },
  };
}
