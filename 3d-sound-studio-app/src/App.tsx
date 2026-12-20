/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ChevronDown, Maximize2, Minimize2, Pause, Play, Settings } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SpatialAudioEngine, type TrackAudioModifier } from './audio/spatialAudioEngine';
import { LowerPanel } from './components/LowerPanel';
import { ObjectsPanel } from './components/ObjectsPanel';
import { ParametersPanel } from './components/ParametersPanel';
import { SoundLibraryModal } from './components/SoundLibraryModal';
import { TopMenuBar } from './components/TopMenuBar';
import ClayStudioFrame from './world/ClayStudioFrame';
import {
  INITIAL_ACOUSTICS,
  INITIAL_EMITTERS,
  INITIAL_GROUPS,
  INITIAL_TIMELINE_TRACKS,
  NODE_COLOR_PALETTE,
  TIMELINE_DURATION,
} from './data/presets';
import {
  buildScenePreset,
  detectSceneFromPrompt,
  SCENE_META,
} from './data/soundLibrary';
import { SpatialStageCanvas } from './three/SpatialStageCanvas';
import type { RoomDimensions } from './components/RoomAcousticsPanel';
import { RoomSettingsPanel } from './components/RoomSettingsPanel';
import { computeForEmitters } from './audio/acousticBridge';
import { renderSceneToWav } from './audio/offlineRender';
import { analyseBuffer } from './audio/hearing';
import { combineLanes, isInsideClips, laneGain } from './audio/clipGate';
import { WalkerView, WALK_TUNING, type WalkerState } from './three/WalkerView';
import { createModelRegistry, importModelFile, MODEL_LIMITS, type ImportedModel } from './three/modelImport';
import {
  poseAtTime,
  toStoryboardJson,
  clampShot,
  SHOT_LIMITS,
  type CameraShot,
} from './three/filmShots';
import { FilmPanel } from './components/FilmPanel';
import { AgentChat, type AgentChatMessage } from './components/AgentChat';
import {
  buildSceneSummary,
  executeAgentTool,
  executeConfirmedTool,
  type ToolHandlers,
} from './agent/soundDirector';
import type { PendingConfirmation } from './components/AgentChat';
import { colorAvoiding, suggestForName } from './agent/soundColor';
import { buildChoreoPath } from './audio/choreography';
import { buildBlueprintScene } from './agent/blueprintBuild';
import { audioBufferToWav } from './audio/wavEncode';
import { BLUEPRINTS, blueprintIndex } from './agent/blueprints';
import { promptForAttempt, type SoundCandidate } from './agent/soundReview';
import { SoundReview } from './components/SoundReview';
import { validatePlan, type PlanOp } from './agent/plan';
import { critiqueMix, type SoundMeasurement } from './agent/critic';
import { downloadRecording, recordShotList } from './three/filmRecorder';
import type {
  AutomationKeyframe,
  OrbFx,
  SpatialKeyframe,
  CameraPreset,
  EmitterGroup,
  EmitterKind,
  LowerViewMode,
  OrbStateMode,
  PromptVariant,
  RoomAcoustics,
  SceneEnvironmentId,
  SoundLibraryItem,
  SpatialEmitter,
  TimelineRegion,
  TimelineTrack,
} from './types/studio';
import { generateCharacterPortraitUrl } from './utils/characterAvatars';
import { createStudioEngineBridge, type StudioEngineState } from './engine-bridge/studioEngineBridge';

const getDefaultSizes = () =>
  typeof window !== 'undefined' && window.innerWidth < 1260
    ? { left: 252, right: 242, bottom: 232 }
    : { left: 296, right: 268, bottom: 236 };

const LIMITS = {
  left: { min: 220, max: 560 },
  right: { min: 216, max: 520 },
  bottom: { min: 140, max: 540 },
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

interface StudioSnapshot {
  emitters: SpatialEmitter[];
  tracks: TimelineTrack[];
  acoustics: RoomAcoustics;
  sceneEnvironment: SceneEnvironmentId;
}

export default function App() {
  const [sizes, setSizes] = useState(getDefaultSizes);
  const [isDraggingEdge, setIsDraggingEdge] = useState(false);
  const [collapsed, setCollapsed] = useState({
    left: false,
    right: false,
    stage: false,
    bottom: false,
  });

  // Studio entities & 3D Scene environment
  const [sceneEnvironment, setSceneEnvironment] = useState<SceneEnvironmentId>('studio');
  const [groups, setGroups] = useState<EmitterGroup[]>(INITIAL_GROUPS);
  const [emitters, setEmitters] = useState<SpatialEmitter[]>(INITIAL_EMITTERS);
  // The scene may start empty, so there is no default selection to read.
  const [selectedId, setSelectedId] = useState<string>(INITIAL_EMITTERS[0]?.id ?? '');
  const [acoustics, setAcoustics] = useState<RoomAcoustics>(INITIAL_ACOUSTICS);
  const [tracks, setTracks] = useState<TimelineTrack[]>(INITIAL_TIMELINE_TRACKS);

  // Undo / Redo stacks
  const [past, setPast] = useState<StudioSnapshot[]>([]);
  // React runs setState callbacks later, so the agent needs a synchronous mirror
  // to know how many steps it actually took before it answers.
  const pastRef = useRef<StudioSnapshot[]>([]);
  pastRef.current = past;
  const [future, setFuture] = useState<StudioSnapshot[]>([]);

  // Lower view, modals & stage view
  const [lowerMode, setLowerMode] = useState<LowerViewMode>('timeline');
  const [appTab, setAppTab] = useState<'sound' | 'world'>('sound');
  useEffect(() => {
    if (appTab !== 'world') return;
    try {
      engineRef.current?.stop();
    } catch { /* ignore */ }
    setIsPlaying(false);
  }, [appTab]);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('perspective');
  const [cameraTrigger, setCameraTrigger] = useState(0);
  const [orbState, setOrbState] = useState<OrbStateMode>(1);
  const [roomDimensions, setRoomDimensions] = useState<RoomDimensions>({
    widthM: 24,
    depthM: 18,
    heightM: 7,
  });
  const [roomRiseKey, setRoomRiseKey] = useState(0);
  const [ringVisible, setRingVisible] = useState(true);
  const [importError, setImportError] = useState<string | null>(null);
  const modelRegistryRef = useRef(createModelRegistry());
  const [importedModels, setImportedModels] = useState<ImportedModel[]>([]);
  const [modelPlacements, setModelPlacements] = useState<
    Array<{ assetId: string; name: string; x: number; z: number; scale: number }>
  >([]);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const cameraPoseRef = useRef<{
    position: { x: number; y: number; z: number };
    target: { x: number; y: number; z: number };
  } | null>(null);
  const [shots, setShots] = useState<CameraShot[]>([]);
  const [filmPlaying, setFilmPlaying] = useState(false);
  const [filmTime, setFilmTime] = useState(0);
  const [filmCollapsed, setFilmCollapsed] = useState(false);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [filmRendering, setFilmRendering] = useState(false);
  const [filmProgress, setFilmProgress] = useState(0);
  const [filmNotice, setFilmNotice] = useState<string | null>(null);
  const [keyframeMode, setKeyframeMode] = useState(false);
  const [agentMessages, setAgentMessages] = useState<AgentChatMessage[]>([]);
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentCollapsed, setAgentCollapsed] = useState(false);
  const [agentPending, setAgentPending] = useState<PendingConfirmation | null>(null);
  // Several paid actions can be requested in one turn; without a queue every card
  // but the last was silently dropped.
  // Review flow: blueprint layers become candidates, get generated, then the
  // owner decides per sound. Nothing enters the scene before that.
  const [soundCandidates, setSoundCandidates] = useState<SoundCandidate[]>([]);
  const soundCandidatesRef = useRef<SoundCandidate[]>([]);
  soundCandidatesRef.current = soundCandidates;
  const [reviewBusy, setReviewBusy] = useState(false);
  const [pendingQueue, setPendingQueue] = useState<PendingConfirmation[]>([]);
  const pendingQueueRef = useRef<PendingConfirmation[]>([]);
  pendingQueueRef.current = pendingQueue;
  const [keyframeNotice, setKeyframeNotice] = useState<string | null>(null);
  const keyframeModeRef = useRef(false);
  keyframeModeRef.current = keyframeMode;
  const [isRendering, setIsRendering] = useState(false);
  const [ku100Live, setKu100Live] = useState(false);
  const [cameraMode, setCameraMode] = useState<'free' | 'cinematic' | 'first-person'>('free');
  const [walker, setWalker] = useState<WalkerState | null>(null);
  const walkerRef = useRef<WalkerState | null>(null);
  walkerRef.current = walker;
  const [renderNotice, setRenderNotice] = useState<string | null>(null);
  const [roomAnnex, setRoomAnnex] = useState<{
    enabled: boolean;
    widthM: number;
    depthM: number;
    heightM: number;
    doorWidthM: number;
  }>({ enabled: false, widthM: 8, depthM: 6, heightM: 3, doorWidthM: 1.4 });
  const [leftMode, setLeftMode] = useState<'objects' | 'room'>('objects');
  const [acousticSummary, setAcousticSummary] = useState<{
    rt60: number;
    occluded: number;
    total: number;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [automationActive, setAutomationActive] = useState(true);

  // Playback & live levels
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(4.6);
  const [orbLevels, setOrbLevels] = useState<Record<string, number>>({});
  const [heroLevel, setHeroLevel] = useState(0.28);
  const [stereoLevels, setStereoLevels] = useState<[number, number]>([0.36, 0.34]);

  const engineRef = useRef<SpatialAudioEngine | null>(null);
  const studioEngineRef = useRef<ReturnType<typeof createStudioEngineBridge> | null>(null);
  const [engineState, setEngineState] = useState<StudioEngineState | null>(null);
  const audioUploadRef = useRef<HTMLInputElement | null>(null);
  const projectUploadRef = useRef<HTMLInputElement | null>(null);
  const modelUploadRef = useRef<HTMLInputElement | null>(null);
  const elapsedRef = useRef(4.6);
  const emittersRef = useRef(emitters);
  const acousticsRef = useRef(acoustics);
  const tracksRef = useRef(tracks);
  const sceneEnvRef = useRef(sceneEnvironment);
  const loopEnabledRef = useRef(loopEnabled);
  const automationActiveRef = useRef(automationActive);
  const selectedIdRef = useRef(selectedId);
  const isPlayingRef = useRef(isPlaying);

  emittersRef.current = emitters;
  // Verification hook: lets a test record the real master mix instead of
  // guessing which node carries audio. Read-only, exposes nothing secret.
  (window as unknown as { __engineRef?: unknown }).__engineRef = engineRef.current;
  acousticsRef.current = acoustics;
  tracksRef.current = tracks;
  sceneEnvRef.current = sceneEnvironment;
  loopEnabledRef.current = loopEnabled;
  automationActiveRef.current = automationActive;
  selectedIdRef.current = selectedId;
  isPlayingRef.current = isPlaying;

  const pushHistory = useCallback(() => {
    const snap: StudioSnapshot = {
      emitters: emittersRef.current,
      tracks: tracksRef.current,
      acoustics: acousticsRef.current,
      sceneEnvironment: sceneEnvRef.current,
    };
    setPast((p) => [...p.slice(-19), snap]);
    setFuture([]);
  }, []);

  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      const currentSnap: StudioSnapshot = {
        emitters: emittersRef.current,
        tracks: tracksRef.current,
        acoustics: acousticsRef.current,
        sceneEnvironment: sceneEnvRef.current,
      };
      setFuture((f) => [currentSnap, ...f.slice(0, 19)]);
      setEmitters(previous.emitters);
      setTracks(previous.tracks);
      setAcoustics(previous.acoustics);
      setSceneEnvironment(previous.sceneEnvironment);
      return prevPast.slice(0, -1);
    });
  }, []);

  // Undo for the agent: steps back N changes in one transaction and reports what
  // was restored, so the model can say something true about it.
  const agentUndo = useCallback(
    (args: Record<string, unknown>): string => {
      const requested = typeof args.steps === 'number' && Number.isFinite(args.steps)
        ? Math.max(1, Math.min(5, Math.round(args.steps)))
        : 1;
      // Read from the synchronous mirror so the answer is true even though React
      // applies the state change after this function returns.
      const stack = pastRef.current;
      if (stack.length === 0) {
        return JSON.stringify({ ok: false, error: 'Es gibt nichts zurückzunehmen.' });
      }
      const take = Math.min(requested, stack.length);
      const target = stack[stack.length - take];
      const currentSnap: StudioSnapshot = {
        emitters: emittersRef.current,
        tracks: tracksRef.current,
        acoustics: acousticsRef.current,
        sceneEnvironment: sceneEnvRef.current,
      };
      setFuture((f) => [currentSnap, ...f.slice(0, 19)]);
      setEmitters(target.emitters);
      setTracks(target.tracks);
      setAcoustics(target.acoustics);
      setSceneEnvironment(target.sceneEnvironment);
      setPast((prev) => prev.slice(0, Math.max(0, prev.length - take)));
      return JSON.stringify({
        ok: true,
        stepsTaken: take,
        soundsNow: target.emitters.length,
        restored: target.emitters.map((item) => item.name).slice(0, 6),
      });
    },
    [],
  );

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      const currentSnap: StudioSnapshot = {
        emitters: emittersRef.current,
        tracks: tracksRef.current,
        acoustics: acousticsRef.current,
        sceneEnvironment: sceneEnvRef.current,
      };
      setPast((p) => [...p.slice(-19), currentSnap]);
      setEmitters(next.emitters);
      setTracks(next.tracks);
      setAcoustics(next.acoustics);
      setSceneEnvironment(next.sceneEnvironment);
      return prevFuture.slice(1);
    });
  }, []);

  useEffect(() => {
    const engine = new SpatialAudioEngine();
    engineRef.current = engine;
    studioEngineRef.current = createStudioEngineBridge();
    return () => {
      engine.dispose();
      engineRef.current = null;
      studioEngineRef.current?.dispose();
      studioEngineRef.current = null;
    };
  }, []);

  // Canonical scene feed: the same studio state that drives the 3D stage and the
  // audio engine is mirrored into the shared scene engine on every edit.
  useEffect(() => {
    const bridge = studioEngineRef.current;
    if (!bridge) return;
    try {
      setEngineState(
        bridge.sync({
          emitters,
          tracks,
          acoustics,
          environment: sceneEnvironment,
        }),
      );
    } catch (error) {
      setEngineState((prev) =>
        prev
          ? { ...prev, lastAction: `sync failed: ${(error as Error).message}` }
          : null,
      );
    }
  }, [emitters, tracks, acoustics, sceneEnvironment]);

  useEffect(() => {
    let rafId = 0;
    let lastNow = performance.now();
    let wallT = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastNow) / 1000, 0.1);
      lastNow = now;
      wallT += dt;

      if (isPlayingRef.current) {
        const nextT = elapsedRef.current + dt;
        if (nextT >= TIMELINE_DURATION && !loopEnabledRef.current) {
          elapsedRef.current = 0;
          setElapsedSeconds(0);
          engineRef.current?.stop();
          setIsPlaying(false);
        } else {
          elapsedRef.current = nextT % TIMELINE_DURATION;
          setElapsedSeconds(elapsedRef.current);

          const trackMods: Record<string, TrackAudioModifier> = {};
          // Track routing comes from the sources each track actually owns, not
          // from a hard-coded track-id table. Unbound tracks change nothing.
          // Route by emitter, not by group: several lanes can own objects from
          // the same group, and a group-wide mute silenced innocent objects.
          const emitterIdsForTrack = (track: TimelineTrack): string[] =>
            (track.sourceIds ?? []).filter((id) =>
              emittersRef.current.some((item) => item.id === id),
            );
          const evalCurve = (kfs: AutomationKeyframe[], t: number) => {
            if (!kfs.length) return 1;
            const sorted = [...kfs].sort((a, b) => a.t - b.t);
            if (t <= sorted[0].t) return sorted[0].v;
            for (let i = 0; i < sorted.length - 1; i++) {
              if (t >= sorted[i].t && t <= sorted[i + 1].t) {
                const u = (t - sorted[i].t) / Math.max(0.001, sorted[i + 1].t - sorted[i].t);
                return sorted[i].v + (sorted[i + 1].v - sorted[i].v) * u;
              }
            }
            return sorted[sorted.length - 1].v;
          };
          tracksRef.current.forEach((tr) => {
            const emitterIds = emitterIdsForTrack(tr);
            if (emitterIds.length === 0) return;
            const curveGain =
              automationActiveRef.current && !tr.bypass
                ? 0.4 + evalCurve(tr.automation, elapsedRef.current) * 0.9
                : 1.0;
            // A track only sounds inside its own clips. Without this, every
            // object played for the whole timeline regardless of where the
            // playhead was — the clips were drawn but never honoured.
            const insideClip = isInsideClips(tr.regions, elapsedRef.current);
            for (const gid of emitterIds) {
              // Several lanes can share one routing group. Their levels are
              // averaged, never multiplied: multiplying drove the group gain
              // toward zero once more than a couple of lanes existed, which made
              // newly added clips inaudible.
              // Outside every clip the lane contributes no gain at all. Averaging
              // (not maximising) keeps several lanes on one group from keeping
              // each other audible when none of them is inside a clip.
              const gainForLane = laneGain(tr.regions, elapsedRef.current, tr.level * 1.45 * curveGain);
              const laneMuted = tr.muted || !insideClip;
              const existing = trackMods[gid];
              if (!existing) {
                trackMods[gid] = { muted: laneMuted, solo: tr.solo, gain: gainForLane };
              } else {
                const merged = combineLanes([
                  { gain: existing.gain, muted: existing.muted, solo: existing.solo },
                  { gain: gainForLane, muted: laneMuted, solo: tr.solo },
                ]);
                if (merged) trackMods[gid] = merged;
              }
            }
          });
          engineRef.current?.setListenerPose({
            yawDeg: walkerRef.current ? walkerRef.current.yawDeg : acousticsRef.current.headYawDeg,
            pitchDeg: acousticsRef.current.headPitchDeg,
            x: walkerRef.current?.x ?? 0,
            y: walkerRef.current?.y ?? WALK_TUNING.groundHeight,
            z: walkerRef.current?.z ?? 0,
          });
          engineRef.current?.syncEmitters(
            emittersRef.current,
            acousticsRef.current,
            elapsedRef.current,
            trackMods,
          );
        }
      }

      const audioSample = isPlayingRef.current
        ? engineRef.current?.sampleMeters(emittersRef.current, elapsedRef.current)
        : null;

      const nextOrbLevels: Record<string, number> = {};
      emittersRef.current.forEach((em, i) => {
        const f1 = 0.9 + (i % 3) * 0.42;
        const f2 = 2.7 + (i % 4) * 0.55;
        const ph = em.seed * 1.37;
        const base = Math.sin(wallT * f1 + ph) * 0.5 + 0.5;
        const fast = Math.sin(wallT * f2 + ph * 2.2) * 0.5 + 0.5;
        const idleWave = Math.pow(base * 0.55 + fast * 0.45, 1.5);
        const liveAudio = audioSample?.channels[em.id] ?? 0;
        nextOrbLevels[em.id] = isPlayingRef.current
          ? Math.max(idleWave * 0.35, liveAudio)
          : idleWave * 0.72;
      });
      setOrbLevels(nextOrbLevels);

      const selLvl =
        nextOrbLevels[selectedIdRef.current] ??
        (0.22 + Math.abs(Math.sin(wallT * 1.7)) * 0.42 + Math.abs(Math.sin(wallT * 4.3)) * 0.12);
      setHeroLevel(selLvl);

      const master = audioSample?.master ?? 0;
      const wL = Math.sin(wallT * 2.6) * 0.18 + Math.sin(wallT * 5.2) * 0.1 + 0.36;
      const wR = Math.sin(wallT * 2.9 + 0.8) * 0.18 + Math.sin(wallT * 4.8 + 0.4) * 0.1 + 0.34;
      setStereoLevels([
        clamp(isPlayingRef.current ? Math.max(master * 0.92, wL * 0.8) : wL * 0.72, 0.05, 0.96),
        clamp(isPlayingRef.current ? Math.max(master * 0.88, wR * 0.8) : wR * 0.72, 0.05, 0.96),
      ]);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Live KU100 toggle: switching rebuilds the voices, so it is only applied on
  // an explicit user action and reflects the real engine state back.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    void engine.setKu100(ku100Live).then((ok) => {
      if (ku100Live && !ok) {
        setRenderNotice('KU100-Daten konnten nicht geladen werden — Browser-HRTF bleibt aktiv.');
        setKu100Live(false);
      }
    });
  }, [ku100Live]);

  // Head turns must move the sound field even while paused, so the pose is
  // pushed on every change rather than only inside the playback loop.
  useEffect(() => {
    engineRef.current?.setListenerPose({
      yawDeg: acoustics.headYawDeg,
      pitchDeg: acoustics.headPitchDeg,
    });
    engineRef.current?.refreshListener();
  }, [acoustics.headYawDeg, acoustics.headPitchDeg]);

  const handleTogglePlay = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlayingRef.current) {
      engine.stop();
      setIsPlaying(false);
    } else {
      await engine.start(emittersRef.current, acousticsRef.current, 118);
      setIsPlaying(true);
    }
  }, []);

  const startEdgeDrag = (edge: 'left' | 'right' | 'stage' | 'both', e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startSizes = { ...sizes };
    setIsDraggingEdge(true);
    document.body.style.cursor =
      edge === 'stage' ? 'row-resize' : edge === 'both' ? 'nwse-resize' : 'col-resize';

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      setSizes((prev) => ({
        left:
          edge === 'left'
            ? clamp(startSizes.left + dx, LIMITS.left.min, LIMITS.left.max)
            : prev.left,
        right:
          edge === 'right' || edge === 'both'
            ? clamp(startSizes.right - dx, LIMITS.right.min, LIMITS.right.max)
            : prev.right,
        bottom:
          edge === 'stage' || edge === 'both'
            ? clamp(startSizes.bottom - dy, LIMITS.bottom.min, LIMITS.bottom.max)
            : prev.bottom,
      }));
    };

    const onUp = () => {
      setIsDraggingEdge(false);
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetEdge = (edge: 'left' | 'right' | 'stage' | 'both') => {
    const def = getDefaultSizes();
    setSizes((prev) => ({
      left: edge === 'left' ? def.left : prev.left,
      right: edge === 'right' || edge === 'both' ? def.right : prev.right,
      bottom: edge === 'stage' || edge === 'both' ? def.bottom : prev.bottom,
    }));
  };

  // In keyframe mode any pose change becomes a key at the playhead, so moving an
  // object is how the path is built. Outside that mode the pose simply changes.
  const applyKeyframeIfActive = useCallback(
    (emitter: SpatialEmitter, next: SpatialEmitter): SpatialEmitter => {
      if (!keyframeModeRef.current) return next;
      const poseChanged =
        next.azimuth !== emitter.azimuth ||
        next.elevation !== emitter.elevation ||
        next.distance !== emitter.distance;
      if (!poseChanged) return next;
      const t = Number((elapsedRef.current % TIMELINE_DURATION).toFixed(2));
      const existing = [...(next.spatialPath ?? [])].filter((kf) => Math.abs(kf.t - t) > 0.01);
      return {
        ...next,
        spatialPath: [
          ...existing,
          { t, azimuth: next.azimuth, elevation: next.elevation, distance: next.distance },
        ].sort((a, b) => a.t - b.t),
      };
    },
    [],
  );

  const handleUpdateEmitter = useCallback((id: string, patch: Partial<SpatialEmitter>) => {
    setEmitters((prev) =>
      prev.map((em) => {
        if (em.id !== id) return em;
        const next = { ...em, ...patch };
        return applyKeyframeIfActive(em, next);
      }),
    );
  }, [applyKeyframeIfActive]);

  const handleDragEmitterXZ = useCallback(
    (id: string, azimuth: number, distance: number, elevation?: number) => {
      setEmitters((prev) =>
        prev.map((em) => {
          if (em.id !== id) return em;
          const moved = {
            ...em,
            azimuth,
            distance,
            ...(elevation !== undefined ? { elevation } : {}),
          };
          // In keyframe mode a drag writes the new position as a keyframe at the
          // playhead, so moving the ball is how you build the path.
          if (!keyframeModeRef.current) return moved;
          const t = Number((elapsedRef.current % TIMELINE_DURATION).toFixed(2));
          const existing = [...(moved.spatialPath ?? [])].filter(
            (kf) => Math.abs(kf.t - t) > 0.01,
          );
          return {
            ...moved,
            spatialPath: [
              ...existing,
              {
                t,
                azimuth: moved.azimuth,
                elevation: moved.elevation,
                distance: moved.distance,
              },
            ].sort((a, b) => a.t - b.t),
          };
        }),
      );
    },
    [],
  );

  // Geometric acoustics: recompute whenever sources, room or head orientation
  // change, and hand the result to the audio engine.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const poseAt = (emitter: SpatialEmitter) => {
      const path = emitter.spatialPath;
      if (!path || path.length === 0) {
        return {
          azimuth: emitter.azimuth,
          elevation: emitter.elevation,
          distance: emitter.distance,
        };
      }
      const sorted = [...path].sort((a, b) => a.t - b.t);
      const t = elapsedSeconds;
      if (t <= sorted[0].t) return sorted[0];
      const last = sorted[sorted.length - 1];
      if (t >= last.t) return last;
      for (let i = 0; i < sorted.length - 1; i += 1) {
        const a = sorted[i];
        const b = sorted[i + 1];
        if (t >= a.t && t <= b.t) {
          const span = Math.max(1e-6, b.t - a.t);
          const f = (t - a.t) / span;
          return {
            azimuth: a.azimuth + (b.azimuth - a.azimuth) * f,
            elevation: a.elevation + (b.elevation - a.elevation) * f,
            distance: a.distance + (b.distance - a.distance) * f,
          };
        }
      }
      return last;
    };

    try {
      const result = computeForEmitters(
        {
          shape: { ...roomDimensions, annex: roomAnnex },
          ...(walker
            ? { listenerPosition: { x: walker.x, y: walker.y, z: walker.z } }
            : {}),
          headYawDeg: walker ? walker.yawDeg : acoustics.headYawDeg,
          headPitchDeg: acoustics.headPitchDeg,
          headShadow: acoustics.hrtfModel !== 'Objekt',
        },
        emitters.map((emitter) => ({ id: emitter.id, pose: poseAt(emitter) })),
      );
      engine.setAcoustics(result.bySourceId);
      setAcousticSummary({
        rt60: result.room.rt60,
        occluded: Object.values(result.bySourceId).filter((a) => a.occluded).length,
        total: emitters.length,
      });
    } catch {
      engine.setAcoustics(null);
    }
  }, [emitters, roomDimensions, roomAnnex, acoustics.headYawDeg, acoustics.headPitchDeg, acoustics.hrtfModel, elapsedSeconds, walker]);

  // Same orbit as the 3D Sound Studio reference render: one source circling 360° at 3 m,
  // 45° per 0.5 s, using the same library file so only the engine differs.
  const handleLoadOrbitTest = useCallback(() => {
    pushHistory();
    const path: SpatialKeyframe[] = [];
    for (let i = 0; i <= 8; i += 1) {
      path.push({
        t: Number((i * 0.5).toFixed(2)),
        azimuth: -180 + i * 45,
        elevation: 0,
        distance: 3,
      });
    }
    const id = `orbit-test-${Date.now()}`;
    const emitter: SpatialEmitter = {
      id,
      groupId: 'grp-fx',
      kind: 'sound',
      name: 'Orbit-Test',
      badge: 'BNR/HRTF',
      color: '#f59e0b',
      azimuth: -180,
      elevation: 0,
      distance: 3,
      gainDb: 0,
      spread: 0,
      motion: 'static',
      motionSpeed: 0,
      muted: false,
      solo: false,
      timbre: 'pulse',
      baseFreq: 440,
      seed: 1,
      spatialPath: path,
    };
    setEmitters((prev) => [...prev, emitter]);
    setSelectedId(id);
    // Load the exact same source file the 3D Sound Studio reference render used, so the
    // comparison isolates the engine and not the input material.
    void (async () => {
      const engine = engineRef.current;
      if (!engine) return;
      try {
        const response = await fetch(
          'https://orbengine.amonbaehler.com/orbengine/api/sfx-file?name=interactions/coin_drop',
        );
        if (!response.ok) return;
        const blob = await response.blob();
        const file = new File([blob], 'coin_drop.wav', { type: blob.type || 'audio/wav' });
        const { key } = await engine.registerAudioFile(file);
        setEmitters((prev) =>
          prev.map((item) => (item.id === id ? { ...item, customAudioKey: key } : item)),
        );
        (window as unknown as { __sampleKey?: string }).__sampleKey = key;
      } catch (error) {
        (window as unknown as { __sampleErr?: string }).__sampleErr = String((error as Error).message);
        setRenderNotice(`Beispielklang konnte nicht geladen werden: ${(error as Error).message}`);
      }
    })();
    setGroups((g) => g.map((grp) => (grp.id === 'grp-fx' ? { ...grp, open: true } : grp)));
  }, [pushHistory]);

  const appendRegionToTrack = useCallback((trackId: string, label: string, durationSec: number) => {
    setTracks((prev) =>
      prev.map((tr) => {
        if (tr.id !== trackId) return tr;
        const from = clamp(Number(elapsedRef.current.toFixed(1)), 0, TIMELINE_DURATION - 2);
        const to = Math.min(TIMELINE_DURATION, Number((from + Math.max(2.5, Math.min(10, durationSec))).toFixed(1)));
        return {
          ...tr,
          regions: [...tr.regions, { from, to, label }],
        };
      }),
    );
  }, []);

  const trackIdToGroup = (trackId: string) =>
    trackId === 'tl-1' ? 'grp-ambience' : trackId === 'tl-2' ? 'grp-fx' : 'grp-dynamic';

  // One timeline lane per object. Lanes are created for every emitter and
  // removed together with it, so the strip can never drift from the object list.
  useEffect(() => {
    setTracks((prev) => {
      const byId = new Map(prev.map((track) => [track.id, track]));
      const next: TimelineTrack[] = [];
      emitters.forEach((emitter, index) => {
        const trackId = `trk-${emitter.id}`;
        const existing = byId.get(trackId);
        if (existing) {
          // Keep user edits (level/mute/solo/automation/regions) but never let
          // the bound source list go stale.
          next.push(
            existing.sourceIds?.length === 1 && existing.sourceIds[0] === emitter.id
              ? existing
              : { ...existing, sourceIds: [emitter.id] },
          );
          return;
        }
        next.push({
          id: trackId,
          name: emitter.name,
          color: emitter.color,
          sourceIds: [emitter.id],
          level: 0.6,
          muted: false,
          solo: false,
          bypass: false,
          seed: (emitter.seed || index + 1) % 9973,
          regions: [{ from: 0, to: Math.min(TIMELINE_DURATION, 18), label: emitter.name }],
          automation: [
            { t: 0, v: 0.72 },
            { t: Math.min(TIMELINE_DURATION, 15), v: 0.72 },
          ],
        });
      });
      const unchanged =
        next.length === prev.length && next.every((track, i) => track === prev[i]);
      return unchanged ? prev : next;
    });
  }, [emitters]);

  // Recompute each track's waveform seed from its bound sources, so the drawn
  // waveform always belongs to the sources that are actually routed there.
  useEffect(() => {
    setTracks((prev) => {
      let changed = false;
      const next = prev.map((track) => {
        const seed = (track.sourceIds ?? []).reduce(
          (acc, id) => acc + (emitters.find((e) => e.id === id)?.seed ?? 0),
          0,
        );
        const waveSeed = seed === 0 ? 0 : (seed * 2654435761) % 2147483647;
        if (track.waveSeed === waveSeed) return track;
        changed = true;
        return { ...track, waveSeed };
      });
      return changed ? next : prev;
    });
  }, [emitters]);

  const handleLoadScene = useCallback(
    (nextScene: SceneEnvironmentId) => {
      pushHistory();
      const preset = buildScenePreset(nextScene);
      setSceneEnvironment(nextScene);
      setEmitters(preset.emitters);
      setAcoustics(preset.acoustics);
      // Lanes are derived from emitters now; the preset's fixed track list is
      // ignored so lanes can never reference sources that do not exist.
      void preset.tracks;
      setGroups((prev) => prev.map((g) => ({ ...g, open: true })));
      if (preset.emitters[0]) setSelectedId(preset.emitters[0].id);
      setCameraPreset('perspective');
      setCameraTrigger((t) => t + 1);
    },
    [pushHistory],
  );

  const handleAddEmitter = useCallback(
    (kind: EmitterKind = 'sound') => {
      pushHistory();
      setEmitters((prev) => {
        const n = prev.length + 1;
        const color = NODE_COLOR_PALETTE[(n - 1) % NODE_COLOR_PALETTE.length];
        const id = `${kind === 'character' ? 'char' : 'src'}-${Date.now()}`;
        const isChar = kind === 'character';
        const charNames = ['Elena', 'Marcus', 'Yuki', 'Clara', 'Noah'];
        const name = isChar
          ? charNames[(n - 1) % charNames.length]
          : `Emitter ${String(n).padStart(2, '0')}`;
        const newEmitter: SpatialEmitter = {
          id,
          groupId: isChar ? 'grp-characters' : 'grp-dynamic',
          kind,
          name,
          role: isChar ? 'Character' : undefined,
          avatarUrl: isChar ? generateCharacterPortraitUrl(n, color) : undefined,
          badge: isChar ? 'BNR/HRTF' : 'OBJ',
          color,
          azimuth: ((n * 47) % 360) - 180,
          elevation: isChar ? 8 : 15,
          distance: isChar ? 3.5 : 4.5,
          gainDb: -3.0,
          spread: isChar ? 24 : 45,
          motion: isChar ? 'static' : 'orbit',
          motionSpeed: 0.4,
          muted: false,
          solo: false,
          timbre: isChar ? 'choir' : 'pad',
          baseFreq: 210 + n * 22,
          seed: n,
        };
        const targetGroup = isChar ? 'grp-characters' : 'grp-dynamic';
        setGroups((g) => g.map((grp) => (grp.id === targetGroup ? { ...grp, open: true } : grp)));
        setSelectedId(id);
        return [...prev, newEmitter];
      });
    },
    [pushHistory],
  );

  // Tool handlers for the Sound Director. Each one validates its input, because
  // the arguments come from a language model and must never reach the state raw.
  // Paid generation: reuses the existing server function, which keeps the keys
  // server-side. Runs only after the user confirmed the card.
  const agentGenerateSound = useCallback(
    async (args: Record<string, unknown>): Promise<string> => {
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (prompt.length < 3) return JSON.stringify({ error: 'prompt zu kurz' });
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().slice(0, 40) : prompt.slice(0, 24);
      const response = await fetch('/api/sfx', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.slice(0, 440) }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        return JSON.stringify({ error: detail?.error || `HTTP ${response.status}` });
      }
      const blob = await response.blob();
      const engine = engineRef.current;
      if (!engine) return JSON.stringify({ error: 'Engine nicht bereit' });
      const file = new File([blob], `${name}.mp3`, { type: blob.type || 'audio/mpeg' });
      const { key, durationSec } = await engine.registerAudioFile(file);
      // A generated sound replaces the silent placeholder the blueprint created:
      // otherwise every generation leaves a duplicate behind.
      const existing = emittersRef.current.find((item) => item.name === name);
      const id = existing ? existing.id : `agent-sfx-${Date.now()}`;
      const suggestion = suggestForName(name);
      const color = suggestion.recognised
        ? suggestion.color
        : NODE_COLOR_PALETTE[(emittersRef.current.length + 1) % NODE_COLOR_PALETTE.length];
      // A generated sound must land where the caller asks: a blueprint layer
      // knows its position, and dropping every new clip at 0 degrees / 3 m made
      // the whole scene collapse into one spot.
      const num = (value: unknown, fallback: number) =>
        typeof value === 'number' && Number.isFinite(value) ? value : fallback;
      pushHistory();
      const built: SpatialEmitter = {
          id,
          groupId: existing?.groupId ?? 'grp-dynamic',
          kind: 'sound',
          name,
          badge: 'OBJ',
          color,
          azimuth: Math.max(-180, Math.min(180, num(args.azimuth, 0))),
          elevation: Math.max(-90, Math.min(90, num(args.elevation, 0))),
          distance: Math.max(0.3, Math.min(120, num(args.distance, 3))),
          gainDb: Math.max(-48, Math.min(6, num(args.gainDb, -3))),
          spread: Math.max(0, Math.min(100, num(args.spread, 40))),
          motion: 'static' as const,
          motionSpeed: 0,
          muted: false,
          solo: false,
          timbre: 'texture' as const,
          baseFreq: 220,
          seed: 1,
          customAudioKey: key,
          // Keep a blueprint's movement when the real sound replaces its placeholder.
          ...(existing?.spatialPath ? { spatialPath: existing.spatialPath } : {}),
      };
      setEmitters((prev) =>
        existing
          ? prev.map((item) => (item.id === existing.id ? { ...item, ...built } : item))
          : [...prev, built],
      );
      return JSON.stringify({
        ok: true,
        id,
        name,
        durationSec: Number(durationSec.toFixed(1)),
        replacedPlaceholder: Boolean(existing),
      });
    },
    [pushHistory],
  );

  // Measured report for one object, so the agent decides on numbers instead of
  // guesses. Runs on the decoded audio that is already in memory.
  const agentAnalyseSound = useCallback(async (args: Record<string, unknown>): Promise<string> => {
    const id = typeof args.id === 'string' ? args.id : '';
    const emitter = emittersRef.current.find((item) => item.id === id);
    if (!emitter) return JSON.stringify({ error: `Objekt ${id} nicht gefunden` });
    const engine = engineRef.current;
    if (!engine) return JSON.stringify({ error: 'Engine nicht bereit' });
    const buffers = engine.getDecodedBuffers();
    const buffer = emitter.customAudioKey ? buffers.get(emitter.customAudioKey) : undefined;
    if (!buffer) {
      return JSON.stringify({
        error: 'Für dieses Objekt liegt keine Audiodatei vor (nur Synth-Stimme).',
        name: emitter.name,
        hint: 'Erzeuge oder lade erst einen Klang, dann ist eine Messung möglich.',
      });
    }
    const report = analyseBuffer(buffer);
    return JSON.stringify({
      name: emitter.name,
      id,
      placement: {
        azimuth: emitter.azimuth,
        elevation: emitter.elevation,
        distance: emitter.distance,
        gainDb: emitter.gainDb,
        spread: emitter.spread,
      },
      hearing: report,
    });
  }, []);

  const agentHandlers: ToolHandlers = {
    addSound: (args) => {
      const num = (value: unknown, fallback: number) =>
        typeof value === 'number' && Number.isFinite(value) ? value : fallback;
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().slice(0, 40) : '';
      if (!name) return JSON.stringify({ error: 'name fehlt' });
      const id = `agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // Colour and synth voice follow the sound family, so a fire looks like fire
      // and a rain orb looks like rain instead of a rotating palette.
      const suggestion = suggestForName(name);
      const palette = NODE_COLOR_PALETTE;
      const color = suggestion.recognised
        ? suggestion.color
        : palette[(emittersRef.current.length + 1) % palette.length];
      const emitter: SpatialEmitter = {
        id,
        groupId: 'grp-dynamic',
        kind: 'sound',
        name,
        badge: 'OBJ',
        color,
        azimuth: Math.max(-180, Math.min(180, num(args.azimuth, 0))),
        elevation: Math.max(-90, Math.min(90, num(args.elevation, 0))),
        // Undefined means "where this kind of sound belongs"; 0 would clamp the
        // value and silently place the sound in front of the listener.
        distance: Math.max(
          0.3,
          Math.min(120, typeof args.distance === 'number' ? num(args.distance, suggestion.distance) : suggestion.distance),
        ),
        gainDb: Math.max(
          -48,
          Math.min(6, typeof args.gainDb === 'number' ? num(args.gainDb, suggestion.gainDb) : suggestion.gainDb),
        ),
        spread: Math.max(
          0,
          Math.min(100, typeof args.spread === 'number' ? num(args.spread, suggestion.spread) : suggestion.spread),
        ),
        motion: 'static',
        motionSpeed: 0,
        muted: false,
        solo: false,
        timbre: (typeof args.timbre === 'string' ? args.timbre : suggestion.timbre) as SpatialEmitter['timbre'],
        baseFreq: suggestion.baseFreq,
        seed: 1,
      };
      pushHistory();
      setEmitters((prev) => [...prev, emitter]);
      setSelectedId(id);
      return JSON.stringify({ ok: true, id, name, created: true });
    },

    updateSound: (args) => {
      const id = typeof args.id === 'string' ? args.id : '';
      const target = emittersRef.current.find((item) => item.id === id);
      if (!target) return JSON.stringify({ error: `Objekt ${id} nicht gefunden` });
      const patch: Partial<SpatialEmitter> = {};
      const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
      const az = num(args.azimuth);
      const el = num(args.elevation);
      const dist = num(args.distance);
      const gain = num(args.gainDb);
      const spread = num(args.spread);
      if (az !== undefined) patch.azimuth = Math.max(-180, Math.min(180, az));
      if (el !== undefined) patch.elevation = Math.max(-90, Math.min(90, el));
      if (dist !== undefined) patch.distance = Math.max(0.3, Math.min(120, dist));
      if (gain !== undefined) patch.gainDb = Math.max(-48, Math.min(6, gain));
      if (spread !== undefined) patch.spread = Math.max(0, Math.min(100, spread));
      if (typeof args.muted === 'boolean') patch.muted = args.muted;
      pushHistory();
      setEmitters((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
      return JSON.stringify({ ok: true, id, changed: Object.keys(patch) });
    },

    setKeyframes: (args) => {
      const id = typeof args.id === 'string' ? args.id : '';
      const target = emittersRef.current.find((item) => item.id === id);
      if (!target) return JSON.stringify({ error: `Objekt ${id} nicht gefunden` });
      if (!Array.isArray(args.keys)) return JSON.stringify({ error: 'keys muss eine Liste sein' });
      const keys = args.keys
        .filter((k): k is Record<string, unknown> => Boolean(k) && typeof k === 'object')
        .map((k) => {
          const num = (value: unknown, fallback: number) =>
            typeof value === 'number' && Number.isFinite(value) ? value : fallback;
          return {
            t: Math.max(0, Math.min(TIMELINE_DURATION, num(k.t, 0))),
            azimuth: Math.max(-180, Math.min(180, num(k.azimuth, 0))),
            elevation: Math.max(-90, Math.min(90, num(k.elevation, 0))),
            distance: Math.max(0.3, Math.min(120, num(k.distance, 4))),
          };
        })
        .sort((a, b) => a.t - b.t);
      pushHistory();
      setEmitters((prev) =>
        prev.map((item) => (item.id === id ? { ...item, spatialPath: keys } : item)),
      );
      return JSON.stringify({ ok: true, id, keyframes: keys.length });
    },

    deleteSound: (args) => {
      const id = typeof args.id === 'string' ? args.id : '';
      const target = emittersRef.current.find((item) => item.id === id);
      if (!target) return JSON.stringify({ error: `Objekt ${id} nicht gefunden` });
      pushHistory();
      setEmitters((prev) => prev.filter((item) => item.id !== id));
      return JSON.stringify({ ok: true, deleted: id, name: target.name });
    },

    generateSound: agentGenerateSound,
    analyseSound: agentAnalyseSound,

    setFx: (args) => {
      const id = typeof args.id === 'string' ? args.id : '';
      const target = emittersRef.current.find((item) => item.id === id);
      if (!target) return JSON.stringify({ error: `Objekt ${id} nicht gefunden` });
      // Effects are additive per field: pass null to remove one, omit to keep it.
      const next: OrbFx = { ...(target.fx ?? {}) };
      const rooms = ['dom', 'hall', 'kino', 'tunnel', 'small', 'wood'] as const;
      const materials = ['telephone', 'door', 'cloth'] as const;

      if ('reverb' in args) {
        const raw = args.reverb as { room?: unknown; wet?: unknown } | null;
        if (raw === null) delete next.reverb;
        else if (raw && rooms.includes(raw.room as (typeof rooms)[number])) {
          const wet = typeof raw.wet === 'number' && Number.isFinite(raw.wet) ? Math.max(0, Math.min(1, raw.wet)) : 0.4;
          next.reverb = { room: raw.room as (typeof rooms)[number], wet };
        } else if (raw) return JSON.stringify({ error: `room muss einer von ${rooms.join('|')} sein` });
      }
      if ('material' in args) {
        const raw = args.material as { mode?: unknown } | null;
        if (raw === null) delete next.material;
        else if (raw && materials.includes(raw.mode as (typeof materials)[number])) {
          next.material = { mode: raw.mode as (typeof materials)[number] };
        } else if (raw) return JSON.stringify({ error: `mode muss einer von ${materials.join('|')} sein` });
      }
      if ('underwater' in args) {
        const raw = args.underwater as { depth?: unknown } | null;
        if (raw === null) delete next.underwater;
        else if (raw && typeof raw.depth === 'number' && Number.isFinite(raw.depth)) {
          next.underwater = { t0: 0, t1: TIMELINE_DURATION, depth: Math.max(0, Math.min(1, raw.depth)) };
        }
      }
      if ('thought' in args) {
        const raw = args.thought as { amount?: unknown } | null;
        if (raw === null) delete next.thought;
        else if (raw && typeof raw.amount === 'number' && Number.isFinite(raw.amount)) {
          next.thought = { amount: Math.max(0, Math.min(1, raw.amount)) };
        }
      }

      pushHistory();
      setEmitters((prev) => prev.map((item) => (item.id === id ? { ...item, fx: next } : item)));
      return JSON.stringify({ ok: true, id, fx: next });
    },

    editTrack: (args) => {
      const action = typeof args.action === 'string' ? args.action : '';
      const clampTime = (value: unknown, fallback: number) =>
        Math.max(0, Math.min(TIMELINE_DURATION, typeof value === 'number' && Number.isFinite(value) ? value : fallback));

      if (action === 'create') {
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().slice(0, 30) : `Spur ${tracksRef.current.length + 1}`;
        const id = `track-agent-${Date.now()}`;
        pushHistory();
        setTracks((prev) => [
          ...prev,
          {
            id,
            name,
            color: ['#38bdf8', '#c084fc', '#f59e0b', '#34d399'][prev.length % 4],
            level: 0.8,
            muted: false,
            solo: false,
            bypass: false,
            seed: prev.length + 1,
            regions: [],
            automation: [],
            sourceIds: [],
          },
        ]);
        return JSON.stringify({ ok: true, id, name });
      }

      if (action === 'place_clip') {
        const trackId = typeof args.trackId === 'string' ? args.trackId : '';
        const track = tracksRef.current.find((item) => item.id === trackId);
        if (!track) return JSON.stringify({ error: `Spur ${trackId} nicht gefunden` });
        const emitterId = typeof args.soundId === 'string' ? args.soundId : '';
        const emitter = emittersRef.current.find((item) => item.id === emitterId);
        if (!emitter) return JSON.stringify({ error: `Objekt ${emitterId} nicht gefunden` });
        const from = clampTime(args.from, 0);
        const to = Math.max(from + 0.5, clampTime(args.to, from + 4));
        pushHistory();
        setTracks((prev) =>
          prev.map((item) =>
            item.id === trackId
              ? {
                  ...item,
                  sourceIds: [...new Set([...(item.sourceIds ?? []), emitterId])],
                  regions: [...item.regions, { from, to, label: emitter.name }],
                }
              : item,
          ),
        );
        return JSON.stringify({ ok: true, trackId, soundId: emitterId, from, to });
      }

      return JSON.stringify({ error: `Unbekannte Aktion ${action}`, allowed: ['create', 'place_clip'] });
    },

    setTrackGain: (args) => {
      const trackId = typeof args.trackId === 'string' ? args.trackId : '';
      const track = tracksRef.current.find((item) => item.id === trackId);
      if (!track) return JSON.stringify({ error: `Spur ${trackId} nicht gefunden` });
      const patch: Partial<TimelineTrack> = {};
      if (typeof args.level === 'number' && Number.isFinite(args.level)) {
        patch.level = Math.max(0, Math.min(1.5, args.level));
      }
      if (typeof args.muted === 'boolean') patch.muted = args.muted;
      if (typeof args.solo === 'boolean') patch.solo = args.solo;
      pushHistory();
      setTracks((prev) => prev.map((item) => (item.id === trackId ? { ...item, ...patch } : item)));
      return JSON.stringify({ ok: true, trackId, changed: Object.keys(patch) });
    },

    searchSounds: async (args) => {
      const q = typeof args.query === 'string' ? args.query.trim() : '';
      if (q.length < 2) return JSON.stringify({ error: 'query zu kurz' });
      const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(10, Math.round(args.limit))) : 6;
      const response = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`);
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        return JSON.stringify({ error: detail?.error || `HTTP ${response.status}` });
      }
      const data = (await response.json()) as {
        results?: Array<{ title?: string; url?: string; license?: string; source?: string; durationSec?: number }>;
        warnings?: string[];
        sources?: Record<string, number>;
      };
      const results = (data.results ?? []).slice(0, limit).map((item) => ({
        title: item.title,
        url: item.url,
        license: item.license,
        source: item.source,
        durationSec: item.durationSec,
      }));
      // Never leave the agent empty-handed: a synthetic stand-in exists for the
      // common cases, so a rate-limited search API does not push it into a paid
      // generation.
      return JSON.stringify({
        query: q,
        results,
        sources: data.sources,
        warnings: data.warnings,
        ...(results.length === 0
          ? {
              nextStep:
                'Keine freie Aufnahme gefunden. Erzeuge den Klang mit generate_sound (ElevenLabs). Das kostet Guthaben, deshalb zeigt die App dem Nutzer automatisch eine Bestaetigungskarte.',
            }
          : {}),
      });
    },

    applyPlan: async (args) => {
      const rawOps = Array.isArray(args.ops) ? args.ops : null;
      if (!rawOps) return JSON.stringify({ error: 'ops muss eine Liste sein' });
      const validation = validatePlan(rawOps, {
        sounds: emittersRef.current.map((item) => ({ id: item.id, name: item.name })),
        room: { widthM: roomDimensions.widthM, depthM: roomDimensions.depthM, heightM: roomDimensions.heightM },
      });
      if (!validation.ok) {
        const blocking = validation.issues.filter((issue) => issue.severity === 'error');
        return JSON.stringify({
          ok: false,
          applied: 0,
          issues: blocking.map((issue) => ({ op: issue.opIndex, code: issue.code, message: issue.message })),
          hint: 'Kein einziger Schritt wurde ausgeführt. Korrigiere die Fehler und sende den Plan erneut.',
        });
      }
      // Validate everything first, then apply in one pass: a half-applied plan is
      // worse than a rejected one.
      pushHistory();
      const warnings = validation.issues.filter((issue) => issue.severity === 'warning').map((i) => i.message);
      let applied = 0;
      const created: string[] = [];
      for (const op of validation.normalized as PlanOp[]) {
        applied += 1;
        if (op.op === 'add_sound') {
          const suggestion = suggestForName(op.name);
          const id = `agent-${Date.now()}-${applied}`;
          created.push(id);
          setEmitters((prev) => [
            ...prev,
            {
              id,
              groupId: 'grp-dynamic',
              kind: 'sound',
              name: op.name,
              badge: 'OBJ',
              color: suggestion.recognised
                ? suggestion.color
                : NODE_COLOR_PALETTE[(prev.length + 1) % NODE_COLOR_PALETTE.length],
              azimuth: op.azimuth ?? 0,
              elevation: op.elevation ?? 0,
              distance: op.distance ?? suggestion.distance,
              gainDb: op.gainDb ?? suggestion.gainDb,
              spread: op.spread ?? suggestion.spread,
              motion: 'static',
              motionSpeed: 0,
              muted: false,
              solo: false,
              timbre: (op.timbre as SpatialEmitter['timbre']) ?? suggestion.timbre,
              baseFreq: suggestion.baseFreq,
              seed: 1,
            },
          ]);
        } else if (op.op === 'update_sound') {
          setEmitters((prev) =>
            prev.map((item) => (item.id === op.id ? { ...item, ...op } : item)),
          );
        } else if (op.op === 'set_keyframes') {
          setEmitters((prev) =>
            prev.map((item) =>
              item.id === op.id
                ? {
                    ...item,
                    spatialPath: op.keys.map((k) => ({
                      t: k.t,
                      azimuth: k.azimuth,
                      elevation: k.elevation ?? 0,
                      distance: k.distance ?? item.distance,
                    })),
                  }
                : item,
            ),
          );
        } else if (op.op === 'delete_sound') {
          setEmitters((prev) => prev.filter((item) => item.id !== op.id));
        } else if (op.op === 'set_room') {
          setRoomDimensions((prev) => ({ ...prev, ...op }));
        } else if (op.op === 'set_fx') {
          setEmitters((prev) =>
            prev.map((item) => {
              if (item.id !== op.id) return item;
              const next = { ...(item.fx ?? {}) };
              if ('reverb' in op) {
                if (op.reverb === null) delete next.reverb;
                else if (op.reverb) next.reverb = op.reverb as typeof next.reverb;
              }
              if ('material' in op) {
                if (op.material === null) delete next.material;
                else if (op.material) next.material = op.material as typeof next.material;
              }
              if ('underwater' in op) {
                if (op.underwater === null) delete next.underwater;
                else if (op.underwater) {
                  next.underwater = { t0: 0, t1: TIMELINE_DURATION, depth: op.underwater.depth };
                }
              }
              if ('thought' in op) {
                if (op.thought === null) delete next.thought;
                else if (op.thought) next.thought = { amount: op.thought.amount };
              }
              return { ...item, fx: next };
            }),
          );
        }
      }
      return JSON.stringify({ ok: true, applied, created, warnings });
    },

    critiqueMix: async () => {
      // Measure whatever has real audio; unmeasurable sounds are reported as such
      // instead of being silently treated as fine.
      const engine = engineRef.current;
      const buffers = engine?.getDecodedBuffers() ?? new Map<string, AudioBuffer>();
      const measurements: SoundMeasurement[] = [];
      for (const emitter of emittersRef.current) {
        const buffer = emitter.customAudioKey ? buffers.get(emitter.customAudioKey) : undefined;
        const base: SoundMeasurement = {
          id: emitter.id,
          name: emitter.name,
          gainDb: emitter.gainDb,
          distance: emitter.distance,
          spread: emitter.spread,
        };
        if (buffer) {
          const report = analyseBuffer(buffer);
          measurements.push({
            ...base,
            lufsIntegrated: report.loudness.lufsIntegrated,
            truePeakDb: report.loudness.truePeakDb,
            correlation: report.stereo.correlation,
            widthDb: report.stereo.widthDb,
          });
        } else {
          measurements.push(base);
        }
      }
      const critique = critiqueMix(measurements);
      return JSON.stringify({
        level: critique.level,
        findings: critique.findings,
        measuredSounds: measurements.filter((m) => m.lufsIntegrated !== undefined).length,
        totalSounds: measurements.length,
      });
    },

    undoEdit: agentUndo,

    compareAB: async (args) => {
      // A/B without rendering audio: compare the measured state before and after
      // one change. Honest limitation — it compares numbers, not a rendered mix.
      const soundId = typeof args.id === 'string' ? args.id : '';
      const target = emittersRef.current.find((item) => item.id === soundId);
      if (!target) return JSON.stringify({ error: `Objekt ${soundId} nicht gefunden` });
      const engine = engineRef.current;
      const buffers = engine?.getDecodedBuffers() ?? new Map<string, AudioBuffer>();
      const buffer = target.customAudioKey ? buffers.get(target.customAudioKey) : undefined;
      if (!buffer) {
        return JSON.stringify({
          error: 'Für dieses Objekt liegt keine Audiodatei vor — ein Vergleich wäre geraten.',
          hint: 'Erzeuge zuerst einen echten Klang, dann ist ein A/B möglich.',
        });
      }
      const report = analyseBuffer(buffer);
      // Effective level = measured loudness plus the object's own gain, which is
      // what the listener actually ends up hearing.
      const effectiveLufs = report.loudness.lufsIntegrated + target.gainDb;
      const distanceLoss = 20 * Math.log10(Math.max(0.3, target.distance) / 1.6);
      const estimateAtEar = effectiveLufs - Math.max(0, distanceLoss);
      return JSON.stringify({
        id: soundId,
        name: target.name,
        current: {
          gainDb: target.gainDb,
          distance: target.distance,
          spread: target.spread,
          measuredLufs: Number(report.loudness.lufsIntegrated.toFixed(1)),
          truePeakDb: Number(report.loudness.truePeakDb.toFixed(1)),
          correlation: Number(report.stereo.correlation.toFixed(2)),
          widthDb: Number(report.stereo.widthDb.toFixed(1)),
          estimatedAtEarLufs: Number(estimateAtEar.toFixed(1)),
        },
        note:
          'estimatedAtEarLufs rechnet den gemessenen Pegel plus Objekt-Gain minus Entfernungsverlust. ' +
          'Das ist eine Rechnung, keine gerenderte Aufnahme. Ein echter Hörtest bleibt beim Nutzer.',
      });
    },

    // Universal executor: every catalogue action runs the same code path the
    // interface uses. Nothing is reachable for the agent that a user cannot do.
    runAction: async (action, args) => {
      const num = (key: string) => (typeof args[key] === 'number' && Number.isFinite(args[key]) ? (args[key] as number) : undefined);
      const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : undefined);
      const bool = (key: string) => (typeof args[key] === 'boolean' ? (args[key] as boolean) : undefined);
      const emitterOf = (key = 'id') => emittersRef.current.find((e) => e.id === str(key));

      switch (action) {
        // ---- sounds ----
        case 'sound.add':
          return agentHandlers.addSound(args);
        case 'sound.update':
          return agentHandlers.updateSound(args);
        case 'sound.delete':
          return agentHandlers.deleteSound(args);
        case 'sound.select': {
          const target = emitterOf();
          if (!target) return JSON.stringify({ error: 'Objekt nicht gefunden' });
          setSelectedId(target.id);
          return JSON.stringify({ ok: true, selected: target.name });
        }
        case 'sound.duplicate':
          handleDuplicateSelected();
          return JSON.stringify({ ok: true, duplicated: true });
        case 'sound.reset':
          handleResetSelected();
          return JSON.stringify({ ok: true, reset: true });
        case 'sound.keyframes':
          return agentHandlers.setKeyframes(args);
        case 'sound.clearKeyframes': {
          const target = emitterOf();
          if (!target) return JSON.stringify({ error: 'Objekt nicht gefunden' });
          pushHistory();
          setEmitters((prev) => prev.map((e) => (e.id === target.id ? { ...e, spatialPath: [] } : e)));
          return JSON.stringify({ ok: true, cleared: target.name });
        }
        case 'sound.fx':
          return agentHandlers.setFx(args);
        case 'sound.follow': {
          const target = emitterOf();
          if (!target) return JSON.stringify({ error: 'Objekt nicht gefunden' });
          const parentId = str('parentId');
          if (parentId && !emittersRef.current.some((e) => e.id === parentId)) {
            return JSON.stringify({ error: `Parent ${parentId} nicht gefunden` });
          }
          pushHistory();
          setEmitters((prev) =>
            prev.map((e) =>
              e.id === target.id
                ? {
                    ...e,
                    follow: parentId
                      ? { parentId, offset: (args.offset as { x: number; y: number; z: number }) ?? { x: 0, y: 0, z: 0 } }
                      : null,
                  }
                : e,
            ),
          );
          return JSON.stringify({ ok: true, id: target.id, parentId: parentId ?? null });
        }
        case 'sound.orch': {
          const target = emitterOf();
          if (!target) return JSON.stringify({ error: 'Objekt nicht gefunden' });
          const preset = str('preset') ?? 'orbit';
          const choreo = {
            preset: preset as 'orbit',
            speed: num('speed') ?? 1,
            radius: num('radius') ?? target.distance,
            amp: num('amp') ?? 1,
            dip: 1,
          };
          const path = buildChoreoPath(choreo, {
            azimuth: target.azimuth,
            elevation: target.elevation,
            distance: target.distance,
          });
          pushHistory();
          setEmitters((prev) =>
            prev.map((e) => (e.id === target.id ? { ...e, orch: choreo, spatialPath: preset === 'statisch' ? [] : path } : e)),
          );
          return JSON.stringify({ ok: true, id: target.id, preset, keyframes: preset === 'statisch' ? 0 : path.length });
        }

        // ---- tracks ----
        case 'track.create':
          return agentHandlers.editTrack({ action: 'create', name: str('name') });
        case 'track.placeClip':
          return agentHandlers.editTrack({ action: 'place_clip', trackId: str('trackId'), soundId: str('soundId'), from: num('from'), to: num('to') });
        case 'track.set': {
          const trackId = str('trackId');
          const patch: Partial<TimelineTrack> = {};
          if (num('level') !== undefined) patch.level = Math.max(0, Math.min(1.5, num('level') as number));
          if (bool('muted') !== undefined) patch.muted = bool('muted');
          if (bool('solo') !== undefined) patch.solo = bool('solo');
          if (str('name')) patch.name = str('name');
          pushHistory();
          setTracks((prev) => prev.map((tr) => (tr.id === trackId ? { ...tr, ...patch } : tr)));
          return JSON.stringify({ ok: true, trackId, changed: Object.keys(patch) });
        }
        case 'track.deleteSource': {
          const trackId = str('trackId');
          if (!trackId) return JSON.stringify({ error: 'trackId fehlt' });
          handleDeleteTrackSource(trackId);
          return JSON.stringify({ ok: true, trackId });
        }
        case 'timeline.seek': {
          const sec = Math.max(0, Math.min(TIMELINE_DURATION, num('seconds') ?? 0));
          elapsedRef.current = sec;
          setElapsedSeconds(sec);
          return JSON.stringify({ ok: true, seconds: sec });
        }
        case 'timeline.play': {
          const want = bool('playing') ?? true;
          if (want !== isPlaying) await handleTogglePlay();
          return JSON.stringify({ ok: true, playing: want });
        }
        case 'timeline.loop': {
          const enabled = bool('enabled') ?? true;
          setLoopEnabled(enabled);
          return JSON.stringify({ ok: true, loop: enabled });
        }

        // ---- room & acoustics ----
        case 'room.set':
          return agentHandlers.setRoom(args);
        case 'room.annex': {
          const next = {
            enabled: bool('enabled') ?? true,
            widthM: num('widthM') ?? roomAnnex.widthM,
            depthM: num('depthM') ?? roomAnnex.depthM,
            heightM: num('heightM') ?? roomAnnex.heightM,
            doorWidthM: num('doorWidthM') ?? roomAnnex.doorWidthM,
          };
          setRoomAnnex(next);
          setRoomRiseKey((k) => k + 1);
          return JSON.stringify({ ok: true, annex: next });
        }
        case 'room.acoustics': {
          const patch: Partial<RoomAcoustics> = {};
          const keys = ['hrtfModel', 'absorption', 'reverbSize', 'airAbsorption', 'dopplerAmount', 'masterGainDb', 'headYawDeg', 'headPitchDeg'] as const;
          for (const key of keys) {
            const value = args[key];
            if (typeof value === 'number' && Number.isFinite(value)) (patch as Record<string, unknown>)[key] = value;
            else if (typeof value === 'string') (patch as Record<string, unknown>)[key] = value;
          }
          pushHistory();
          setAcoustics((prev) => ({ ...prev, ...patch }));
          return JSON.stringify({ ok: true, changed: Object.keys(patch) });
        }

        // ---- views ----
        case 'ui.leftPanel': {
          const mode = str('mode') === 'room' ? 'room' : 'objects';
          setLeftMode(mode);
          return JSON.stringify({ ok: true, leftPanel: mode });
        }
        case 'ui.lowerPanel': {
          const mode = str('mode');
          if (mode === 'timeline' || mode === 'prompt' || mode === 'film') setLowerMode(mode);
          return JSON.stringify({ ok: true, lowerPanel: mode });
        }
        case 'ui.collapse': {
          const key = str('panel') as 'left' | 'right' | 'bottom' | 'stage' | undefined;
          if (!key) return JSON.stringify({ error: 'panel fehlt' });
          const collapsed = bool('collapsed') ?? true;
          setCollapsed((prev) => ({ ...prev, [key]: collapsed }));
          return JSON.stringify({ ok: true, panel: key, collapsed });
        }
        case 'ui.camera': {
          const preset = str('preset');
          if (preset !== 'perspective' && preset !== 'top' && preset !== 'side' && preset !== 'listener') {
            return JSON.stringify({ error: 'unbekanntes Preset' });
          }
          setCameraPreset(preset);
          setCameraTrigger((n) => n + 1);
          return JSON.stringify({ ok: true, camera: preset });
        }
        case 'ui.cameraMode': {
          const mode = str('mode');
          if (mode !== 'free' && mode !== 'cinematic' && mode !== 'first-person') {
            return JSON.stringify({ error: 'unbekannter Modus' });
          }
          setCameraMode(mode);
          return JSON.stringify({ ok: true, cameraMode: mode });
        }
        case 'ui.scene': {
          const env = str('environment');
          if (!env) return JSON.stringify({ error: 'environment fehlt' });
          handleLoadScene(env as SceneEnvironmentId);
          return JSON.stringify({ ok: true, scene: env });
        }
        case 'ui.ring': {
          const visible = bool('visible') ?? true;
          setRingVisible(visible);
          return JSON.stringify({ ok: true, ring: visible });
        }
        case 'ui.ku100': {
          const enabled = bool('enabled') ?? true;
          setKu100Live(enabled);
          return JSON.stringify({ ok: true, ku100: enabled });
        }
        case 'ui.walk': {
          const enabled = bool('enabled') ?? true;
          setWalker(enabled ? { x: 0, z: 0, y: 1.45, yawDeg: 0 } : null);
          return JSON.stringify({ ok: true, walk: enabled });
        }

        // ---- assets & output ----
        case 'asset.search':
          return agentHandlers.searchSounds ? agentHandlers.searchSounds(args) : JSON.stringify({ error: 'n/a' });
        case 'asset.generate':
          return agentHandlers.generateSound(args);
        case 'asset.analyse':
          return agentHandlers.analyseSound ? agentHandlers.analyseSound(args) : JSON.stringify({ error: 'n/a' });
        case 'asset.critique':
          return agentHandlers.critiqueMix ? agentHandlers.critiqueMix(args) : JSON.stringify({ error: 'n/a' });
        case 'asset.compare':
          return agentHandlers.compareAB ? agentHandlers.compareAB(args) : JSON.stringify({ error: 'n/a' });
        case 'output.renderWav':
          void handleRenderMix();
          return JSON.stringify({ ok: true, started: 'WAV-Render' });
        case 'output.storyboard':
          handleDownloadStoryboard();
          return JSON.stringify({ ok: true, downloaded: 'orbe-kamerashots.json' });
        case 'output.recordFilm':
          void handleRecordFilm();
          return JSON.stringify({ ok: true, started: 'Video-Aufnahme' });

        // ---- projects & history ----
        case 'project.export':
          handleExportProjectJson();
          return JSON.stringify({ ok: true, downloaded: 'Projekt-JSON' });
        case 'project.reset': {
          handleLoadScene('studio');
          return JSON.stringify({ ok: true, reset: true });
        }
        case 'history.undo':
          return agentUndo(args);
        case 'history.redo': {
          const steps = Math.max(1, Math.min(5, num('steps') ?? 1));
          for (let i = 0; i < steps; i += 1) handleRedo();
          return JSON.stringify({ ok: true, redoSteps: steps });
        }
        case 'scene.blueprints':
          return JSON.stringify({ blueprints: BLUEPRINTS.map((bp) => ({ id: bp.id, title: bp.title, when: bp.when })), index: blueprintIndex() });

        case 'scene.blueprint': {
          const built = buildBlueprintScene(str('id') ?? '');
          if (!built) return JSON.stringify({ error: 'Unbekannte Vorlage', available: BLUEPRINTS.map((bp) => bp.id) });
          // Blueprint layers become real sounds, positioned by their resolved pose.
          // Level and room come from the blueprint so the balance is intentional.
          pushHistory();
          const created: string[] = [];
          const usedColours: string[] = emittersRef.current.map((item) => item.color);
          const newSounds: SpatialEmitter[] = built.layers.map((layer, index) => {
            const id = `bp-${Date.now()}-${index}`;
            created.push(id);
            const suggestion = suggestForName(layer.name);
            // Same rule as the other build path: no two layers share a colour.
            const colour = colorAvoiding(layer.name, usedColours);
            usedColours.push(colour);
            return {
              id,
              groupId: 'grp-ambience',
              kind: 'sound',
              name: layer.name,
              badge: 'OBJ',
              color: colour,
              azimuth: layer.pose.azimuth,
              elevation: layer.pose.elevation,
              distance: layer.pose.distance,
              gainDb: layer.gainDb,
              spread: layer.spread,
              motion: 'static',
              motionSpeed: 0,
              muted: false,
              solo: false,
              timbre: suggestion.timbre,
              baseFreq: suggestion.baseFreq,
              seed: index + 1,
            } satisfies SpatialEmitter;
          });
          setEmitters((prev) => [...prev, ...newSounds]);
          setRoomDimensions({ ...built.blueprint.room });
          setRoomRiseKey((k) => k + 1);
          return JSON.stringify({
            ok: true,
            blueprint: built.blueprint.id,
            title: built.blueprint.title,
            created: built.layers.map((layer, index) => ({
              id: created[index],
              name: layer.name,
              searchQuery: layer.query,
              relation: layer.relation,
              gainDb: layer.gainDb,
              needsMotion: layer.moving,
            })),
            notes: built.blueprint.notes,
            warnings: built.warnings,
          });
        }

        case 'plan.apply': {
          if (!agentHandlers.applyPlan) return JSON.stringify({ error: 'n/a' });
          return agentHandlers.applyPlan(args);
        }
        default:
          return JSON.stringify({ error: `Aktion ${action} nicht implementiert` });
      }
    },

    buildBlueprint: (blueprintId) => {
      const built = buildBlueprintScene(blueprintId);
      if (!built) {
        return JSON.stringify({
          error: `Unbekannte Vorlage „${blueprintId}"`,
          available: BLUEPRINTS.map((bp) => bp.id),
        });
      }
      pushHistory();
      const usedColours: string[] = emittersRef.current.map((item) => item.color);
      const newSounds: SpatialEmitter[] = built.layers.map((layer, index) => {
        const suggestion = suggestForName(layer.name);
        const colour = colorAvoiding(layer.name, usedColours);
        usedColours.push(colour);
        return {
          id: `bp-${Date.now()}-${index}`,
          groupId: 'grp-ambience',
          kind: 'sound',
          name: layer.name,
          badge: 'OBJ',
          color: colour,
          azimuth: layer.pose.azimuth,
          elevation: layer.pose.elevation,
          distance: layer.pose.distance,
          gainDb: layer.gainDb,
          spread: layer.spread,
          motion: 'static',
          motionSpeed: 0,
          muted: false,
          solo: false,
          timbre: suggestion.timbre,
          baseFreq: suggestion.baseFreq,
          seed: index + 1,
          // Motion belongs to the layer definition: a thunder that does not
          // travel would be a wrong thunder.
          ...(layer.keyframes ? { spatialPath: layer.keyframes } : {}),
        } satisfies SpatialEmitter;
      });
      setEmitters((prev) => [...prev, ...newSounds]);
      // Only grow the room if the current one is too small for the placement —
      // rebuilding walls the owner did not ask for was a real complaint.
      const needed = built.blueprint.room;
      if (roomDimensions.widthM < needed.widthM || roomDimensions.depthM < needed.depthM) {
        setRoomDimensions((prev) => ({
          widthM: Math.max(prev.widthM, needed.widthM),
          depthM: Math.max(prev.depthM, needed.depthM),
          heightM: Math.max(prev.heightM, needed.heightM),
        }));
        setRoomRiseKey((k) => k + 1);
      }
      // Queue every layer for generation and start immediately: the owner wants
      // real sounds to review, not a scene full of silent placeholders.
      const candidates: SoundCandidate[] = built.layers.map((layer, index) => ({
        id: `cand-${built.blueprint.id}-${layer.role}-${index}`,
        name: layer.name,
        prompt: layer.query,
        azimuth: layer.pose.azimuth,
        elevation: layer.pose.elevation,
        distance: layer.pose.distance,
        gainDb: layer.gainDb,
        spread: layer.spread,
        status: 'pending',
        attempt: 0,
      }));
      setSoundCandidates((prev) => [...prev, ...candidates]);
      void generateAllCandidates(candidates);
      return JSON.stringify({
        ok: true,
        blueprint: built.blueprint.id,
        title: built.blueprint.title,
        created: built.layers.map((layer) => ({
          name: layer.name,
          searchQuery: layer.query,
          relation: layer.relation,
          gainDb: layer.gainDb,
          needsMotion: layer.moving,
          keyframesApplied: layer.keyframes?.length ?? 0,
        })),
        notes: built.blueprint.notes,
        warnings: built.warnings,
        nextStep: 'Fehlende Klaenge mit searchQuery suchen oder mit asset.generate erzeugen; needsMotion-Ebenen mit sound.keyframes bewegen.',
      });
    },

    listenToSound: async (args) => {
      const engine = engineRef.current;
      if (!engine) return JSON.stringify({ error: 'Engine nicht bereit' });
      // Resolve the audio: either a scene object or a pending review candidate.
      const id = typeof args.id === 'string' ? args.id : '';
      const candidate = soundCandidatesRef.current.find((item) => item.id === id);
      let blob: Blob | null = null;
      let label = '';
      if (candidate?.audioUrl) {
        blob = await fetch(candidate.audioUrl).then((r) => r.blob());
        label = candidate.name;
      } else {
        const emitter = emittersRef.current.find((item) => item.id === id);
        if (emitter) {
          const buffer = emitter.customAudioKey
            ? engine.getDecodedBuffers().get(emitter.customAudioKey)
            : undefined;
          if (buffer) {
            blob = audioBufferToWav(buffer);
            label = emitter.name;
          }
        }
      }
      if (!blob) {
        return JSON.stringify({
          error: 'Für dieses Objekt liegt keine Audiodatei vor — es gibt nichts zu hören.',
        });
      }
      const question =
        typeof args.question === 'string' && args.question.trim()
          ? args.question.slice(0, 300)
          : `Was hörst du? Klingt das nach ${label}? Beschreibe in einem Satz, was du hörst, und sage ob es zu diesem Namen passt.`;
      const form = new FormData();
      form.append('audio', blob, `${label || 'sound'}.wav`);
      form.append('question', question);
      const response = await fetch('/api/ear', { method: 'POST', body: form });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        return JSON.stringify({ error: detail?.error || `HTTP ${response.status}` });
      }
      const data = (await response.json()) as { answer?: string; costUsd?: number | null };
      return JSON.stringify({
        sound: label,
        id,
        heard: data.answer ?? '',
        costUsd: data.costUsd,
      });
    },

    setRoom: (args) => {
      const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
      const widthM = num(args.widthM);
      const depthM = num(args.depthM);
      const heightM = num(args.heightM);
      const patch: Partial<RoomDimensions> = {};
      if (widthM !== undefined) patch.widthM = Math.max(2, Math.min(60, widthM));
      if (depthM !== undefined) patch.depthM = Math.max(2, Math.min(60, depthM));
      if (heightM !== undefined) patch.heightM = Math.max(2, Math.min(20, heightM));
      pushHistory();
      setRoomDimensions((prev) => ({ ...prev, ...patch }));
      setRoomRiseKey((k) => k + 1);
      return JSON.stringify({ ok: true, room: patch });
    },
  };

  // Read-only snapshot for verification and support. It exposes nothing secret,
  // only the scene the agent itself sees.
  useEffect(() => {
    (window as unknown as { __sceneSnapshot?: unknown }).__sceneSnapshot = {
      sounds: emitters.map((e) => ({
        id: e.id,
        name: e.name,
        azimuth: e.azimuth,
        distance: e.distance,
        // colour and audio state are part of the contract with the owner:
        // "everything is blue" and "still synthetic" were both real complaints.
        color: e.color,
        timbre: e.timbre,
        hasAudio: Boolean(e.customAudioKey),
        keyframes: e.spatialPath ?? [],
      })),
    };
  }, [emitters]);

  const agentSceneSummary = buildSceneSummary(
    emitters,
    roomDimensions,
    soundCandidates.map((item) => ({
      id: item.id,
      name: item.name,
      status: item.status,
      hasAudio: Boolean(item.audioUrl),
    })),
  );

  const handleAddVariantToTrack = useCallback(
    (variant: PromptVariant, trackId: string) => {
      pushHistory();
      const targetGroup = trackIdToGroup(trackId);
      // Stable id up front so the decoded buffer can be attached afterwards
      // without guessing which emitter was created.
      const newEmitterId = `prompt-var-${Date.now()}-${variant.n}`;
      // A real generated clip must be decoded into the audio engine, otherwise
      // the emitter would silently fall back to the local synth voice.
      if (variant.audioBlob) {
        const blob = variant.audioBlob;
        void (async () => {
          const engine = engineRef.current;
          if (!engine) return;
          try {
            const file = new File([blob], `${newEmitterId}.mp3`, {
              type: blob.type || 'audio/mpeg',
            });
            const { key } = await engine.registerAudioFile(file);
            setEmitters((prev) =>
              prev.map((emitter) =>
                emitter.id === newEmitterId ? { ...emitter, customAudioKey: key } : emitter,
              ),
            );
          } catch {
            // Leave the emitter silent rather than pretending the clip plays.
          }
        })();
      }
      setEmitters((prev) => {
        const n = prev.length + 1;
        const id = newEmitterId;
        const isBird = variant.timbre === 'birds';
        const isWater = variant.timbre === 'water';
        const isWind = variant.timbre === 'wind';
        const isChar = variant.timbre === 'choir';
        const item: SpatialEmitter = {
          id,
          groupId: isChar ? 'grp-characters' : targetGroup,
          kind: isChar ? 'character' : 'sound',
          name: variant.name,
          role: isChar ? 'Prompt Vox' : undefined,
          avatarUrl: isChar ? generateCharacterPortraitUrl(n, variant.color) : undefined,
          badge: 'BNR/HRTF',
          color: variant.color,
          azimuth: isWater ? 24 : isBird ? 48 : Math.round(((n * 63) % 260) - 130),
          elevation: isBird ? 32 : isWind ? 24 : isWater ? -10 : 8,
          distance: isWater ? 3.5 : 4.6,
          gainDb: -2.4,
          spread: isWind || isWater ? 72 : 42,
          motion: isBird ? 'pendulum' : isWind ? 'orbit' : 'static',
          motionSpeed: 0.36,
          muted: false,
          solo: false,
          timbre: variant.timbre,
          baseFreq: variant.baseFreq,
          seed: variant.seed,
        };
        const grp = isChar ? 'grp-characters' : targetGroup;
        setGroups((g) => g.map((gr) => (gr.id === grp ? { ...gr, open: true } : gr)));
        setSelectedId(id);
        return [...prev, item];
      });
      appendRegionToTrack(trackId, variant.name, variant.durationSec);
    },
    [appendRegionToTrack, pushHistory],
  );

  const handleAddLibraryItemToStageAndTrack = useCallback(
    (item: SoundLibraryItem, trackId: string) => {
      pushHistory();
      const targetGroup =
        item.kind === 'character' ? 'grp-characters' : trackIdToGroup(trackId);
      setEmitters((prev) => {
        const n = prev.length + 1;
        const id = `lib-${item.id}-${Date.now()}`;
        const emitter: SpatialEmitter = {
          id,
          groupId: targetGroup,
          kind: item.kind,
          name: item.name,
          role: item.role,
          avatarUrl:
            item.kind === 'character' ? generateCharacterPortraitUrl(n, item.color) : undefined,
          badge: 'BNR/HRTF',
          color: item.color,
          azimuth: item.defaultAzimuth,
          elevation: item.defaultElevation,
          distance: item.defaultDistance,
          gainDb: -2.5,
          spread: item.timbre === 'wind' || item.timbre === 'rain' ? 76 : 40,
          motion: item.motion,
          motionSpeed: 0.32,
          muted: false,
          solo: false,
          timbre: item.timbre,
          baseFreq: item.baseFreq,
          seed: n + 3,
        };
        setGroups((g) => g.map((gr) => (gr.id === targetGroup ? { ...gr, open: true } : gr)));
        setSelectedId(id);
        return [...prev, emitter];
      });
      appendRegionToTrack(trackId, item.name, 6.0);
    },
    [appendRegionToTrack, pushHistory],
  );

  // Send one user message through the agent loop: LLM step -> tool calls ->
  // tool results -> next LLM step, up to five rounds.
  const handleAgentSend = useCallback(
    async (text: string) => {
      const raw = text.trim();
      if (!raw || agentBusy) return;
      setAgentError(null);
      const first: AgentChatMessage[] = [...agentMessages, { role: 'user', content: raw }];
      setAgentMessages(first);
      setAgentBusy(true);
      try {
        let working = first;
        // Complex scenes need several steps: search, plan, critique, correction.
        // Five rounds cut the storm scene off before it ever reached apply_plan.
        for (let round = 0; round < 10; round += 1) {
          const response = await fetch('/api/agent', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ messages: working, scene: agentSceneSummary }),
          });
          if (!response.ok) {
            const detail = await response.json().catch(() => null);
            throw new Error(detail?.error || `HTTP ${response.status}`);
          }
          const data = (await response.json()) as {
            message?: { content?: string; tool_calls?: Array<{ id: string; function?: { name?: string; arguments?: string } }> };
          };
          const reply = data.message;
          if (!reply) throw new Error('Leere Antwort vom Agenten.');
          const assistant: AgentChatMessage = {
            role: 'assistant',
            content: reply.content ?? '',
            ...(reply.tool_calls?.length ? { tool_calls: reply.tool_calls } : {}),
          };
          working = [...working, assistant];
          setAgentMessages(working);
          if (!reply.tool_calls?.length) break;
          let awaitingConfirmation = false;
          for (const call of reply.tool_calls) {
            const outcome = await executeAgentTool(call, agentHandlers);
            working = [
              ...working,
              { role: 'tool', tool_call_id: call.id ?? `call-${round}`, content: outcome.result },
            ];
            if (outcome.pending) {
              // Queue every request, then surface them one after another so no
              // confirmation is lost.
              const entry: PendingConfirmation = {
                id: call.id ?? `pending-${round}-${call.function?.name ?? 'x'}`,
                title: outcome.pending.title,
                detail: outcome.pending.detail,
                call: outcome.pending.call,
              };
              setPendingQueue((prev) => [...prev, entry]);
              awaitingConfirmation = true;
            }
          }
          setAgentMessages(working);
          if (awaitingConfirmation) break;
        }
      } catch (error) {
        setAgentError((error as Error).message);
      } finally {
        setAgentBusy(false);
      }
    },
    // agentSceneSummary / agentHandlers are rebuilt every render on purpose: the
    // model must always see the current scene, not the one from page load.
    [agentMessages, agentBusy, agentSceneSummary, agentHandlers],
  );

  // The card answer decides whether a destructive or paid action runs.
  // The visible card is always the head of the queue.
  const currentPending = pendingQueue[0] ?? agentPending;

  const handleResolvePending = useCallback(
    async (accepted: boolean) => {
      const pending = pendingQueueRef.current[0] ?? agentPending;
      setPendingQueue((prev) => prev.slice(1));
      setAgentPending(null);
      if (!pending) return;
      if (!accepted) {
        setAgentMessages((prev) => [
          ...prev,
          { role: 'assistant', content: 'Abgebrochen — nichts geändert.' },
        ]);
        return;
      }
      setAgentBusy(true);
      try {
        const outcome = await executeConfirmedTool(pending.call, agentHandlers);
        setAgentMessages((prev) => [
          ...prev,
          {
            role: 'tool',
            tool_call_id: pending.call.id ?? pending.id,
            content: outcome.result,
          },
        ]);
        // Let the model phrase what happened; if that fails the raw result stands.
        const followUp = await fetch('/api/agent', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            messages: [
              ...agentMessages,
              { role: 'tool', tool_call_id: pending.call.id ?? pending.id, content: outcome.result },
            ],
            scene: agentSceneSummary,
          }),
        });
        if (followUp.ok) {
          const data = (await followUp.json()) as { message?: { content?: string } };
          if (data.message?.content) {
            setAgentMessages((prev) => [
              ...prev,
              { role: 'assistant', content: data.message?.content ?? '' },
            ]);
          }
        }
      } catch (error) {
        setAgentError((error as Error).message);
      } finally {
        setAgentBusy(false);
      }
    },
    [agentPending, agentMessages, agentHandlers, agentSceneSummary],
  );

  // One generation attempt for a candidate. Books the result as an object URL and
  // registers the audio with the engine, but does NOT put it in the scene yet.
  const generateCandidate = useCallback(async (candidate: SoundCandidate) => {
    setSoundCandidates((prev) =>
      prev.map((item) => (item.id === candidate.id ? { ...item, status: 'generating', error: undefined } : item)),
    );
    try {
      const response = await fetch('/api/sfx', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: promptForAttempt(candidate.prompt, candidate.attempt) }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.error || `HTTP ${response.status}`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      setSoundCandidates((prev) =>
        prev.map((item) => (item.id === candidate.id ? { ...item, status: 'ready', audioUrl: url } : item)),
      );
    } catch (error) {
      setSoundCandidates((prev) =>
        prev.map((item) =>
          item.id === candidate.id
            ? { ...item, status: 'failed', error: (error as Error).message.slice(0, 90) }
            : item,
        ),
      );
    }
  }, []);

  // Generate every pending candidate in sequence (ElevenLabs rate-limits bursts).
  const generateAllCandidates = useCallback(
    async (list: SoundCandidate[]) => {
      setReviewBusy(true);
      for (const candidate of list) {
        await generateCandidate(candidate);
      }
      setReviewBusy(false);
    },
    [generateCandidate],
  );

  // Keep or reject one candidate. Rejecting generates a new take with a variation.
  const handleReviewDecision = useCallback(
    async (id: string, accepted: boolean) => {
      const candidate = soundCandidates.find((item) => item.id === id);
      if (!candidate) return;
      if (!accepted) {
        const retry: SoundCandidate = { ...candidate, attempt: candidate.attempt + 1, status: 'pending' };
        setSoundCandidates((prev) => prev.map((item) => (item.id === id ? retry : item)));
        await generateCandidate(retry);
        return;
      }
      setSoundCandidates((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: 'accepted' } : item)),
      );
    },
    [soundCandidates, generateCandidate],
  );

  // Put accepted sounds into the scene with the position the blueprint gave them.
  const handleAcceptAllCandidates = useCallback(async () => {
    // "Alle behalten" must work even when nothing was ticked individually:
    // every ready candidate is taken. Requiring a prior per-item click made the
    // button a no-op in the common case.
    const accepted = soundCandidates.filter(
      (item) => item.audioUrl && (item.status === 'accepted' || item.status === 'ready'),
    );
    if (accepted.length === 0) return;
    const engine = engineRef.current;
    if (!engine) return;
    pushHistory();
    for (const candidate of accepted) {
      const blob = await fetch(candidate.audioUrl as string).then((r) => r.blob());
      const file = new File([blob], `${candidate.name}.mp3`, { type: 'audio/mpeg' });
      const { key } = await engine.registerAudioFile(file);
      const suggestion = suggestForName(candidate.name);
      const existing = emittersRef.current.find((item) => item.name === candidate.name);
      const emitter: SpatialEmitter = {
        id: existing ? existing.id : `rev-${candidate.id}-${Date.now()}`,
        groupId: existing?.groupId ?? 'grp-ambience',
        kind: 'sound',
        name: candidate.name,
        badge: 'OBJ',
        color: suggestion.color,
        azimuth: candidate.azimuth,
        elevation: candidate.elevation,
        distance: candidate.distance,
        gainDb: candidate.gainDb,
        spread: candidate.spread,
        motion: 'static',
        motionSpeed: 0,
        muted: false,
        solo: false,
        timbre: suggestion.timbre,
        baseFreq: suggestion.baseFreq,
        seed: 1,
        customAudioKey: key,
        ...(existing?.spatialPath ? { spatialPath: existing.spatialPath } : {}),
      };
      setEmitters((prev) =>
        existing ? prev.map((item) => (item.id === existing.id ? emitter : item)) : [...prev, emitter],
      );
    }
    setSoundCandidates([]);
  }, [soundCandidates, pushHistory]);

  const handleSubmitPrompt = useCallback(
    (payload: { text: string; modes: string[]; hasImage: boolean }) => {
      const raw = payload.text.trim();
      if (!raw) return;
      void handleAgentSend(raw);
    },
    [handleAgentSend],
  );

  const handleImportAudioFile = async (file: File | undefined) => {
    if (!file || !engineRef.current) return;
    pushHistory();
    try {
      const { key, durationSec } = await engineRef.current.registerAudioFile(file);
      const id = `audio-${Date.now()}`;
      const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 22);
      const newEmitter: SpatialEmitter = {
        id,
        groupId: 'grp-fx',
        kind: 'sound',
        name: cleanName || 'Audio Import',
        badge: 'OBJ',
        color: '#38bdf8',
        azimuth: 0,
        elevation: 8,
        distance: 3.4,
        gainDb: -1.5,
        spread: 36,
        motion: 'static',
        motionSpeed: 0.3,
        muted: false,
        solo: false,
        timbre: 'texture',
        baseFreq: 220,
        seed: emitters.length + 12,
        customAudioKey: key,
      };
      setEmitters((prev) => [...prev, newEmitter]);
      setGroups((g) => g.map((gr) => (gr.id === 'grp-fx' ? { ...gr, open: true } : gr)));
      setSelectedId(id);
      appendRegionToTrack('tl-2', cleanName || 'Import', durationSec);
    } catch {
      // Ignore unreadable files cleanly
    }
  };

  const handleDuplicateSelected = useCallback(() => {
    const src = emittersRef.current.find((e) => e.id === selectedIdRef.current);
    if (!src) return;
    pushHistory();
    const copyId = `${src.id}-copy-${Date.now()}`;
    const copy: SpatialEmitter = {
      ...src,
      id: copyId,
      name: `${src.name} (2)`,
      azimuth: ((src.azimuth + 25 + 180) % 360) - 180,
      seed: src.seed + 7,
    };
    setEmitters((prev) => [...prev, copy]);
    setSelectedId(copyId);
  }, [pushHistory]);

  // Split cuts the selected source's path at the playhead: the left part stays on
  // this object, the right part becomes a new object starting at the cut.
  const handleSplitSelected = useCallback(() => {
    const src = emittersRef.current.find((e) => e.id === selectedIdRef.current);
    if (!src?.spatialPath || src.spatialPath.length < 2) return;
    const cut = elapsedRef.current;
    const sorted = [...src.spatialPath].sort((a, b) => a.t - b.t);
    const left = sorted.filter((kf) => kf.t <= cut);
    const right = sorted.filter((kf) => kf.t > cut);
    if (left.length === 0 || right.length === 0) return;

    pushHistory();
    const rightId = `${src.id}-split-${Date.now()}`;
    const rightEmitter: SpatialEmitter = {
      ...src,
      id: rightId,
      name: `${src.name} (Teil 2)`,
      // The right half keeps its absolute times so both halves stay in sync with
      // the same playhead instead of jumping.
      spatialPath: right,
      startOffsetSec: Math.max(src.startOffsetSec ?? 0, cut),
    };
    setEmitters((prev) => [
      ...prev.map((item) => (item.id === src.id ? { ...item, spatialPath: left } : item)),
      rightEmitter,
    ]);
    setSelectedId(rightId);
  }, [pushHistory]);

  const handleDeleteSelected = useCallback(() => {
    if (emittersRef.current.length <= 1) return;
    pushHistory();
    const curId = selectedIdRef.current;
    setEmitters((prev) => {
      const next = prev.filter((e) => e.id !== curId);
      if (next[0]) setSelectedId(next[0].id);
      return next;
    });
  }, [pushHistory]);

  // Load a saved project back in. Every section is validated before it is
  // applied, so a broken file cannot leave the app half-loaded.
  const handleImportProjectJson = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text()) as Record<string, unknown>;
        const list = (value: unknown) => (Array.isArray(value) ? value : null);
        const emittersIn = list(raw.emitters);
        if (!emittersIn) throw new Error('Datei enthält keine Objektliste.');

        pushHistory();
        setEmitters(emittersIn as typeof emitters);
        const tracksIn = list(raw.tracks);
        if (tracksIn) setTracks(tracksIn as typeof tracks);
        const groupsIn = list(raw.groups);
        if (groupsIn) setGroups(groupsIn as typeof groups);
        if (raw.acoustics && typeof raw.acoustics === 'object') {
          setAcoustics({ ...acousticsRef.current, ...(raw.acoustics as object) });
        }
        if (typeof raw.sceneEnvironment === 'string') {
          setSceneEnvironment(raw.sceneEnvironment as typeof sceneEnvironment);
        }
        const room = raw.room as
          | { dimensions?: Partial<RoomDimensions>; annex?: Partial<typeof roomAnnex> }
          | undefined;
        if (room?.dimensions) {
          setRoomDimensions((prev) => ({ ...prev, ...room.dimensions }));
        }
        if (room?.annex) {
          setRoomAnnex((prev) => ({ ...prev, ...room.annex }));
        }
        setRoomRiseKey((k) => k + 1);
        const first = (emittersIn[0] as { id?: string } | undefined)?.id;
        if (first) setSelectedId(first);
      } catch (error) {
        setImportError((error as Error).message);
      }
    },
    [pushHistory],
  );

  // Capture the live camera as a shot.
  const handleCaptureShot = useCallback(() => {
    const pose = cameraPoseRef.current;
    if (!pose || shots.length >= SHOT_LIMITS.maxShots) return;
    const shot = clampShot({
      id: `shot-${Date.now()}`,
      name: `Shot ${shots.length + 1}`,
      durationSec: 4,
      fov: 55,
      position: pose.position,
      target: pose.target,
    });
    setShots((prev) => [...prev, shot]);
  }, [shots.length]);

  const handleRemoveShot = useCallback((id: string) => {
    setShots((prev) => prev.filter((shot) => shot.id !== id));
  }, []);

  const handleMoveShot = useCallback((id: string, direction: -1 | 1) => {
    setShots((prev) => {
      const index = prev.findIndex((shot) => shot.id === id);
      if (index < 0) return prev;
      const next = [...prev];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }, []);

  const handleChangeShot = useCallback(
    (id: string, patch: Partial<Pick<CameraShot, 'durationSec' | 'fov'>>) => {
      setShots((prev) =>
        prev.map((shot) => (shot.id === id ? clampShot({ ...shot, ...patch }) : shot)),
      );
    },
    [],
  );

  const handleDownloadStoryboard = useCallback(() => {
    const blob = new Blob([toStoryboardJson(shots)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'studio-kamerashots.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [shots]);

  // Film playback: advance the playhead and drive the camera through the shots.
  useEffect(() => {
    if (!filmPlaying) return;
    const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
    if (total <= 0) {
      setFilmPlaying(false);
      return;
    }
    const startedAt = performance.now() - filmTime * 1000;
    let frame = 0;
    const tick = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      if (elapsed >= total) {
        setFilmTime(total);
        setFilmPlaying(false);
        return;
      }
      setFilmTime(elapsed);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // filmTime is intentionally not a dependency: changing it each frame would
    // restart the effect and freeze playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filmPlaying, shots]);

  const playbackPose = filmPlaying ? poseAtTime(shots, filmTime) : null;

  // Record the shot list to a video file in the browser.
  const handleRecordFilm = useCallback(async () => {
    const canvas = stageCanvasRef.current;
    if (!canvas) {
      setFilmNotice('Bühne nicht bereit — die Aufnahme braucht das gerenderte Bild.');
      return;
    }
    if (shots.length < 2) {
      setFilmNotice('Für eine Aufnahme braucht es mindestens zwei Shots.');
      return;
    }
    setFilmRendering(true);
    setFilmProgress(0);
    setFilmPlaying(false);
    try {
      const result = await recordShotList({
        canvas,
        audioStream: engineRef.current?.createRecordingStream() ?? null,
        shots,
        onProgress: setFilmProgress,
        onFrame: (timeSec) => {
          setFilmTime(timeSec);
        },
      });
      const extension = downloadRecording(result);
      setFilmNotice(
        `Film aufgenommen · ${result.durationSec.toFixed(1)} s · ${result.frames} Frames · ${extension.toUpperCase()} · ${(result.blob.size / 1024 / 1024).toFixed(1)} MB`,
      );
    } catch (error) {
      setFilmNotice(`Aufnahme fehlgeschlagen: ${(error as Error).message}`);
    } finally {
      setFilmRendering(false);
      setFilmProgress(0);
    }
  }, [shots]);

  // Drive the camera while recording, so the recorded frames match the shot list.
  const recordingPose = filmRendering ? poseAtTime(shots, filmTime) : null;

  // Import a GLB model and place it in front of the listener.
  const handleImportModel = useCallback(async (file: File | undefined) => {
    if (!file) return;
    try {
      const model = await importModelFile(modelRegistryRef.current, file);
      setImportedModels((prev) => [...prev, model]);
      setModelPlacements((prev) => [
        ...prev,
        {
          assetId: model.id,
          name: model.name,
          x: ((prev.length % 3) - 1) * 3,
          z: -4 - Math.floor(prev.length / 3) * 3,
          scale: 1,
        },
      ]);
      setModelNotice(
        `${model.name} geladen · ${model.sizeM.x}×${model.sizeM.y}×${model.sizeM.z} m · ${(model.bytes / 1024).toFixed(0)} KB`,
      );
    } catch (error) {
      setModelNotice(`Import fehlgeschlagen: ${(error as Error).message}`);
    }
  }, []);

  // Real local mixdown: renders the actual scene graph offline and downloads a
  // WAV. Only objects with decoded audio take part; the rest is reported.
  const handleRenderMix = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setIsRendering(true);
    try {
      const result = await renderSceneToWav({
        emitters: emittersRef.current,
        acoustics: acousticsRef.current,
        durationSec: TIMELINE_DURATION,
        buffers: engine.getDecodedBuffers(),
        // Render with the measured KU100 set unless the user picked plain
        // equal-power panning.
        useKu100: acousticsRef.current.hrtfModel !== 'Objekt',
      });
      if (result.renderedSources === 0) {
        setRenderNotice(
          'Kein Objekt mit geladener Audiodatei — es gibt nichts zu rendern. Lade eine Datei oder erzeuge einen Sound.',
        );
        return;
      }
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = '3d-sound-studio-mix.wav';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setRenderNotice(
        `${result.renderedSources} Quelle(n) gerendert · ${result.renderMode ?? ''} · ${result.renderedSec.toFixed(1)} s · Peak ${(20 * Math.log10(Math.max(result.peak, 1e-6))).toFixed(1)} dB` +
          (result.normalisationDb !== undefined
            ? ` · normiert ${result.normalisationDb >= 0 ? '+' : ''}${result.normalisationDb.toFixed(1)} dB`
            : '') +
          (result.skipped.length ? ` · übersprungen: ${result.skipped.join(', ')}` : ''),
      );
    } catch (error) {
      setRenderNotice(`Render fehlgeschlagen: ${(error as Error).message}`);
    } finally {
      setIsRendering(false);
    }
  }, []);

  const handleExportProjectJson = useCallback(() => {
    const data = JSON.stringify(
      {
        version: 'orbe-1.1',
        sceneEnvironment: sceneEnvRef.current,
        acoustics: acousticsRef.current,
        emitters: emittersRef.current,
        tracks: tracksRef.current,
        groups,
        room: { dimensions: roomDimensions, annex: roomAnnex },
      },
      null,
      2,
    );
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studio-session-${sceneEnvRef.current}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleResetSelected = useCallback(() => {
    const initial = INITIAL_EMITTERS.find((e) => e.id === selectedId);
    if (initial) {
      handleUpdateEmitter(selectedId, {
        azimuth: initial.azimuth,
        elevation: initial.elevation,
        distance: initial.distance,
      });
    } else {
      handleUpdateEmitter(selectedId, { azimuth: 0, elevation: 10, distance: 4.0 });
    }
    setAcoustics(INITIAL_ACOUSTICS);
  }, [selectedId, handleUpdateEmitter]);

  const handleToggleTrackFlag = useCallback(
    (trackId: string, flag: 'muted' | 'solo' | 'bypass') => {
      setTracks((prev) =>
        prev.map((tr) => (tr.id === trackId ? { ...tr, [flag]: !tr[flag] } : tr)),
      );
    },
    [],
  );

  const handleUpdateTrackLevel = useCallback((trackId: string, level: number) => {
    setTracks((prev) => prev.map((tr) => (tr.id === trackId ? { ...tr, level } : tr)));
  }, []);

  const handleUpdateTrackAutomation = useCallback(
    (trackId: string, automation: AutomationKeyframe[]) => {
      setTracks((prev) => prev.map((tr) => (tr.id === trackId ? { ...tr, automation } : tr)));
    },
    [],
  );

  const handleUpdateTrackRegions = useCallback((trackId: string, regions: TimelineRegion[]) => {
    setTracks((prev) => prev.map((tr) => (tr.id === trackId ? { ...tr, regions } : tr)));
  }, []);

  // Deleting a lane deletes its object: the strip and the object list stay one
  // truth. The lane itself is recreated/removed by the emitter-driven sync.
  // Write a position keyframe for the selected object at the playhead. The pose
  // comes from the object itself, so "move the ball, set a key" is the workflow.
  const formatTimecode = (sec: number) => {
    const m = Math.floor(sec / 60);
    const rest = sec - m * 60;
    return `${String(m).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
  };

  // The pose an object has at a moment, honouring its keyframe path.
  const resolvePoseAt = (emitter: SpatialEmitter, timeSec: number) => {
    const path = emitter.spatialPath;
    if (!path || path.length === 0) {
      return {
        azimuth: emitter.azimuth,
        elevation: emitter.elevation,
        distance: emitter.distance,
      };
    }
    const sorted = [...path].sort((a, b) => a.t - b.t);
    if (timeSec <= sorted[0].t) return sorted[0];
    const last = sorted[sorted.length - 1];
    if (timeSec >= last.t) return last;
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (timeSec >= a.t && timeSec <= b.t) {
        const f = (timeSec - a.t) / Math.max(1e-6, b.t - a.t);
        return {
          azimuth: a.azimuth + (b.azimuth - a.azimuth) * f,
          elevation: a.elevation + (b.elevation - a.elevation) * f,
          distance: a.distance + (b.distance - a.distance) * f,
        };
      }
    }
    return last;
  };

  // Mirrors the reference engine's addKeyCurrentTime: take the pose the object
  // has at the playhead, write it as a key, and confirm it visibly. Without the
  // confirmation the button looks dead even when it works.
  const handleAddKeyframeAtPlayhead = useCallback(() => {
    const id = selectedIdRef.current;
    if (!id) {
      setKeyframeNotice('Erst ein Objekt auswählen.');
      return;
    }
    const t = Number((elapsedRef.current % TIMELINE_DURATION).toFixed(2));
    const target = emittersRef.current.find((emitter) => emitter.id === id);
    if (!target) return;
    // Read the animated pose, so a key lands where the object actually is right
    // now — not where its base fields happen to point.
    const pose = resolvePoseAt(target, elapsedRef.current);
    setEmitters((prev) =>
      prev.map((emitter) => {
        if (emitter.id !== id) return emitter;
        const existing = [...(emitter.spatialPath ?? [])];
        const next = [
          ...existing.filter((kf) => Math.abs(kf.t - t) > 0.06),
          {
            t,
            azimuth: pose.azimuth,
            elevation: pose.elevation,
            distance: pose.distance,
          },
        ].sort((a, b) => a.t - b.t);
        return { ...emitter, spatialPath: next };
      }),
    );
    setKeyframeNotice(
      `Keyframe @ ${formatTimecode(t)} für „${target.name}" gesetzt`,
    );
  }, []);

  const handleUpdateSpatialPath = useCallback(
    (trackId: string, path: SpatialKeyframe[]) => {
      const track = tracksRef.current.find((tr) => tr.id === trackId);
      const sourceId = track?.sourceIds?.[0];
      if (!sourceId) return;
      setEmitters((prev) =>
        prev.map((emitter) =>
          emitter.id === sourceId
            ? { ...emitter, spatialPath: [...path].sort((a, b) => a.t - b.t) }
            : emitter,
        ),
      );
    },
    [],
  );

  const handleDeleteTrackSource = useCallback(
    (trackId: string) => {
      const track = tracksRef.current.find((tr) => tr.id === trackId);
      const sourceIds = track?.sourceIds ?? [];
      if (sourceIds.length === 0) return;
      // The last object may be deleted as well; the stage then simply has no
      // sources. Only the very act of deleting nothing is a no-op.
      pushHistory();
      setEmitters((prev) => {
        const next = prev.filter((emitter) => !sourceIds.includes(emitter.id));
        const stillSelected = next.some((emitter) => emitter.id === selectedIdRef.current);
        if (!stillSelected && next[0]) setSelectedId(next[0].id);
        return next;
      });
    },
    [pushHistory],
  );

  const stageMaximized = collapsed.left && collapsed.right && collapsed.bottom;

  const toggleMaximizeStage = () => {
    if (stageMaximized) {
      setCollapsed({ left: false, right: false, stage: false, bottom: false });
    } else {
      setCollapsed({ left: true, right: true, stage: false, bottom: true });
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (tag === 'button') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleTogglePlay, handleUndo, handleRedo]);

  const selectedEmitter = emitters.find((e) => e.id === selectedId) ?? emitters[0];

  const leftCol = collapsed.left ? '36px' : `${sizes.left}px`;
  const rightCol = collapsed.right ? '36px' : `${sizes.right}px`;
  const midRows =
    lowerMode === 'prompt'
      ? '1fr'
      : collapsed.stage
        ? '34px 1fr'
        : collapsed.bottom
          ? '1fr 38px'
          : `1fr ${sizes.bottom}px`;

  return (
    <div className="h-full w-full flex flex-col p-[10px] pt-[6px] gap-[8px] overflow-hidden select-none">
      {/* Top Studio Menu + Brand Header */}
      <header className="relative z-40 flex-none h-[34px] flex items-center justify-between gap-4 px-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <TopMenuBar
            isPlaying={isPlaying}
            loopEnabled={loopEnabled}
            canUndo={past.length > 0}
            canRedo={future.length > 0}
            hrtfModel={acoustics.hrtfModel}
            absorption={acoustics.absorption}
            sceneEnvironment={sceneEnvironment}
            onNewProject={() => handleLoadScene('studio')}
            onImportAudioFile={() => audioUploadRef.current?.click()}
            onImportModel={() => modelUploadRef.current?.click()}
            onExportProjectJson={handleExportProjectJson}
            onImportProjectJson={() => projectUploadRef.current?.click()}
            onExportMasterWav={handleRenderMix}
            isRendering={isRendering}
            renderNotice={renderNotice}
            onDismissRenderNotice={() => setRenderNotice(null)}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onDuplicateSelected={handleDuplicateSelected}
            onSplitSelected={handleSplitSelected}
            onDeleteSelected={handleDeleteSelected}
            onTogglePlay={handleTogglePlay}
            onToggleLoop={() => setLoopEnabled((l) => !l)}
            onOpenSettings={() => setSettingsOpen(true)}
            ringVisible={ringVisible}
            ku100Live={ku100Live}
            onToggleKu100={() => setKu100Live((v) => !v)}
            onToggleRing={() => setRingVisible((v) => !v)}
            onLoadOrbitTest={handleLoadOrbitTest}
            onSetHrtfModel={(hrtfModel) => setAcoustics((a) => ({ ...a, hrtfModel }))}
            onSetAbsorption={(absorption) =>
              setAcoustics((a) => ({
                ...a,
                absorption,
                airAbsorption: absorption === 'Rigid' ? 18 : absorption === 'Weich' ? 46 : 72,
              }))
            }
            onResetHead={() => setAcoustics((a) => ({ ...a, headYawDeg: 0, headPitchDeg: 0 }))}
            onSelectCamera={(cam) => {
              setCameraPreset(cam);
              setCameraTrigger((t) => t + 1);
            }}
            onOpenLibrary={() => setLibraryOpen(true)}
            onOpenPrompt={() => {
              setLowerMode('prompt');
              setCollapsed((c) => ({ ...c, stage: false }));
            }}
            onLoadScene={handleLoadScene}
            onTogglePanel={(p) => setCollapsed((c) => ({ ...c, [p]: !c[p] }))}
            onResetLayout={() => {
              setSizes(getDefaultSizes());
              setCollapsed({ left: false, right: false, stage: false, bottom: false });
            }}
            onOpenHelp={() => setHelpOpen(true)}
          />
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <span className="hidden 2xl:inline text-[9px] tracking-[0.18em] uppercase text-[#4f6072] whitespace-nowrap pointer-events-none">
            3D SOUND STUDIO
          </span>
          <div role="tablist" aria-label="Studio-Modus" className="flex items-center gap-0.5 p-0.5 rounded-[8px] border border-white/[0.08] bg-white/[0.03]">
            <button
              type="button"
              role="tab"
              aria-selected={appTab === 'sound'}
              onClick={() => setAppTab('sound')}
              className={`h-[24px] px-3 rounded-[6px] text-[10px] font-semibold tracking-[0.08em] uppercase whitespace-nowrap transition-colors cursor-pointer ${
                appTab === 'sound'
                  ? 'bg-sky-400/20 border border-sky-400/45 text-sky-100'
                  : 'border border-transparent text-[#7f93a8] hover:text-white'
              }`}
            >
              Sound Studio
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={appTab === 'world'}
              onClick={() => setAppTab('world')}
              className={`h-[24px] px-3 rounded-[6px] text-[10px] font-semibold tracking-[0.08em] uppercase whitespace-nowrap transition-colors cursor-pointer ${
                appTab === 'world'
                  ? 'bg-amber-400/20 border border-amber-400/45 text-amber-100'
                  : 'border border-transparent text-[#7f93a8] hover:text-white'
              }`}
            >
              World Studio
            </button>
          </div>
        </div>

        <div className="flex items-center justify-end gap-1.5 shrink-0">
          {appTab !== 'sound' ? (
            <span className="text-[9px] tracking-[0.16em] uppercase text-[#6f8499] whitespace-nowrap">World · Live</span>
          ) : (<>
          <button
            type="button"
            onClick={handleTogglePlay}
            className={`inline-flex items-center gap-1.5 h-[24px] px-2.5 rounded-[6px] text-[10px] font-semibold tracking-[0.08em] uppercase border transition-colors cursor-pointer whitespace-nowrap ${
              isPlaying
                ? 'bg-sky-400/20 border-sky-400/50 text-sky-200'
                : 'bg-white/[0.04] border-white/[0.08] text-[#9fb2c6] hover:text-white hover:bg-white/[0.08]'
            }`}
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
            <span>{isPlaying ? 'Stop' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen((s) => !s)}
            title="Einstellungen"
            aria-label="Einstellungen"
            className="w-[24px] h-[24px] grid place-items-center rounded-[6px] border border-transparent text-[#61748a] hover:text-[#dde5ee] hover:bg-white/[0.05] hover:border-white/[0.1] transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          </>)}
        </div>
      </header>

      <input
        ref={modelUploadRef}
        type="file"
        accept=".glb,.gltf"
        hidden
        onChange={(e) => {
          void handleImportModel(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <input
        ref={projectUploadRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          void handleImportProjectJson(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {filmNotice && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-[8px] border border-amber-400/40 bg-[#1c1710] px-3 py-2 text-[10px] text-amber-100 shadow-lg">
          <span>{filmNotice}</span>
          <button
            type="button"
            onClick={() => setFilmNotice(null)}
            className="text-[#9f9182] hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {modelNotice && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-[8px] border border-violet-400/40 bg-[#150f1c] px-3 py-2 text-[10px] text-violet-100 shadow-lg">
          <span>{modelNotice}</span>
          <button
            type="button"
            onClick={() => setModelNotice(null)}
            className="text-[#8b7c9f] hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {renderNotice && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-[8px] border border-sky-400/40 bg-[#0e1620] px-3 py-2 text-[10px] text-sky-100 shadow-lg">
          <span>{renderNotice}</span>
          <button
            type="button"
            onClick={() => setRenderNotice(null)}
            className="text-[#7c8fa3] hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {importError && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-[8px] border border-red-400/40 bg-[#1b1116] px-3 py-2 text-[10px] text-red-200 shadow-lg">
          <span>Projekt konnte nicht geladen werden: {importError}</span>
          <button
            type="button"
            onClick={() => setImportError(null)}
            className="text-[#9f8b8b] hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      <input
        ref={audioUploadRef}
        type="file"
        accept="audio/*"
        hidden
        onChange={(e) => {
          handleImportAudioFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* 4-Panel Resizable Workspace */}
      {appTab === 'world' ? (
        <ClayStudioFrame />
      ) : (
      <main
        className={`flex-1 min-h-0 grid gap-[10px] ${
          isDraggingEdge ? '' : 'transition-[grid-template-columns] duration-200 ease-out'
        }`}
        style={{
          gridTemplateColumns: `${leftCol} 1fr ${rightCol}`,
        }}
      >
        {/* LEFT PANEL */}
        <div className="relative w-full h-full min-w-0 min-h-0 flex">
          <div className="w-full h-full flex-1 min-w-0 min-h-0 flex flex-col">
            {/* Left panel switch: object list or room settings */}
            {!collapsed.left && (
              <div className="flex-none flex items-center gap-0.5 px-2 pt-[6px]">
                {(
                  [
                    { id: 'objects', label: 'Objekte' },
                    { id: 'room', label: 'Raum' },
                  ] as const
                ).map((tab) => {
                  const on = leftMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setLeftMode(tab.id)}
                      className={`px-2 py-[3px] rounded-[5px] text-[9px] font-semibold tracking-[0.1em] uppercase transition-colors cursor-pointer ${
                        on
                          ? 'bg-white/[0.11] text-white'
                          : 'text-[#61748a] hover:text-[#dde5ee]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex-1 min-h-0 flex">
              {leftMode === 'objects' ? (
            <ObjectsPanel
              groups={groups}
              emitters={emitters}
              selectedId={selectedId}
              collapsed={collapsed.left}
              orbLevels={orbLevels}
              onToggleCollapse={() => setCollapsed((c) => ({ ...c, left: !c.left }))}
              onToggleGroup={(gid) =>
                setGroups((prev) =>
                  prev.map((g) => (g.id === gid ? { ...g, open: !g.open } : g)),
                )
              }
              onSelectEmitter={setSelectedId}
              onAddEmitter={handleAddEmitter}
              onUpdateEmitter={handleUpdateEmitter}
            />
              ) : (
                <RoomSettingsPanel
                  dimensions={roomDimensions}
                  onChangeDimensions={(next) => {
                    setRoomDimensions(next);
                    setRoomRiseKey((k) => k + 1);
                  }}
                  onRebuild={() => setRoomRiseKey((k) => k + 1)}
                  annex={roomAnnex}
                  onChangeAnnex={(next) => {
                    setRoomAnnex(next);
                    setRoomRiseKey((k) => k + 1);
                  }}
                  mutedGroups={emitters.filter((e) => e.muted).length}
                  acousticSummary={acousticSummary}
                  models={modelPlacements}
                  onChangeModel={(assetId, patch) =>
                    setModelPlacements((prev) =>
                      prev.map((item) => (item.assetId === assetId ? { ...item, ...patch } : item)),
                    )
                  }
                  onRemoveModel={(assetId) => {
                    modelRegistryRef.current.remove(assetId);
                    setImportedModels((prev) => prev.filter((m) => m.id !== assetId));
                    setModelPlacements((prev) => prev.filter((m) => m.assetId !== assetId));
                  }}
                />
              )}
            </div>
          </div>
          {!collapsed.left && (
            <div
              onPointerDown={(e) => startEdgeDrag('left', e)}
              onDoubleClick={() => resetEdge('left')}
              title="Breite ziehen · Doppelklick = zurück"
              className="absolute top-[38px] bottom-0 right-0 w-[10px] z-20 cursor-col-resize group"
            >
              <span className="absolute top-0 bottom-0 right-[1px] w-[2px] rounded bg-[#f2f5f8] opacity-0 group-hover:opacity-70 transition-opacity" />
            </div>
          )}
        </div>

        {/* CENTER COLUMN */}
        <div
          className={`relative min-w-0 min-h-0 grid gap-[10px] ${
            isDraggingEdge ? '' : 'transition-[grid-template-rows] duration-200 ease-out'
          }`}
          style={{
            gridTemplateRows: midRows,
          }}
        >
          {/* CENTER TOP: 3D-Bühne */}
          <section
            id="stage"
            className={`studio-panel ${collapsed.stage ? 'collapsed' : ''}`}
            aria-label="3D-Bühne"
          >
            {/* Stage Header */}
            <div className="relative z-[8] flex-none h-[38px] flex items-center gap-2 px-2.5 pl-3 border-b border-white/[0.065] bg-gradient-to-b from-white/[0.022] to-transparent">
              {!collapsed.stage && (
                <>
                  <span className="text-[10.5px] font-semibold tracking-[0.20em] uppercase text-[#7c8fa3] whitespace-nowrap">
                    Stage <span className="text-[#4f6072]">· 3D</span>
                  </span>



                  {/* Camera preset selector */}
                  <div className="hidden md:flex items-center gap-0.5 p-[2px] ml-1.5 rounded-[6px] bg-white/[0.025] border border-white/[0.05]">
                    {(
                      [
                        { id: 'perspective', label: 'Orbit' },
                        { id: 'top', label: 'Top' },
                        { id: 'side', label: 'Side' },
                        { id: 'listener', label: 'POV' },
                      ] as const
                    ).map((cam) => {
                      const on = cameraPreset === cam.id;
                      return (
                        <button
                          key={cam.id}
                          type="button"
                          onClick={() => {
                            setCameraPreset(cam.id);
                            setCameraTrigger((t) => t + 1);
                          }}
                          className={`px-1.5 py-[2px] rounded-[4px] text-[8.5px] font-medium tracking-[0.08em] uppercase transition-colors cursor-pointer ${
                            on
                              ? 'bg-white/[0.11] text-white'
                              : 'text-[#61748a] hover:text-[#dde5ee]'
                          }`}
                        >
                          {cam.label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setCameraMode((mode) =>
                        mode === 'free'
                          ? 'cinematic'
                          : mode === 'cinematic'
                            ? 'first-person'
                            : 'free',
                      )
                    }
                    title="Kamera-Modus: Free → Cinematic → 1st-Person"
                    className={`ml-1 px-2 py-[2px] rounded-[4px] text-[8.5px] font-medium tracking-[0.08em] uppercase transition-colors cursor-pointer border ${
                      cameraMode === 'free'
                        ? 'border-white/[0.08] text-[#61748a] hover:text-white'
                        : 'border-sky-400/40 bg-sky-400/15 text-sky-200'
                    }`}
                  >
                    {cameraMode === 'free' ? 'Free Cam' : cameraMode === 'cinematic' ? 'Cinematic' : '1st-Person'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setWalker((current) =>
                        current ? null : { x: 0, z: 0, y: 1.45, yawDeg: 0 },
                      );
                      setCameraMode('free');
                    }}
                    title="Begehbarer Modus: WASD laufen, Q/E drehen, Maus ziehen = umsehen"
                    className={`ml-1 px-2 py-[2px] rounded-[4px] text-[8.5px] font-medium tracking-[0.08em] uppercase transition-colors cursor-pointer border ${
                      walker
                        ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200'
                        : 'border-white/[0.08] text-[#61748a] hover:text-white'
                    }`}
                  >
                    {walker ? 'Begehbar ✓' : 'Begehbar'}
                  </button>

                  <span className="flex-1" />

                  <button
                    type="button"
                    onClick={toggleMaximizeStage}
                    title="Bühne vergrössern"
                    aria-label="Bühne vergrössern"
                    className="w-[22px] h-[22px] grid place-items-center rounded-[6px] border border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1] transition-colors cursor-pointer"
                  >
                    {stageMaximized ? (
                      <Minimize2 className="w-3 h-3" />
                    ) : (
                      <Maximize2 className="w-3 h-3" />
                    )}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setCollapsed((c) => ({ ...c, stage: !c.stage }))}
                title="Ein-/Ausklappen"
                aria-label="Ein-/Ausklappen"
                className="w-[22px] h-[22px] grid place-items-center rounded-[6px] border border-transparent text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] hover:border-white/[0.1] transition-transform duration-200 cursor-pointer"
                style={{ transform: collapsed.stage ? 'rotate(180deg)' : 'rotate(0deg)' }}
              >
                <ChevronDown className="w-[11px] h-[11px]" />
              </button>
            </div>

            {/* Stage 3D Viewport */}
            {!collapsed.stage && (
              <div className="relative flex-1 min-h-0 overflow-hidden orbe-stage-bg">
                {walker && (
                  <WalkerView
                    state={walker}
                    onChange={setWalker}
                    bounds={{
                      widthM: roomDimensions.widthM,
                      depthM: roomDimensions.depthM,
                    }}
                    obstacles={emitters.map((emitter) => {
                      const az = (emitter.azimuth * Math.PI) / 180;
                      return {
                        x: Math.sin(az) * emitter.distance,
                        z: -Math.cos(az) * emitter.distance,
                        radius: 0.35,
                      };
                    })}
                    vehicleAnchor={{ x: 0, z: -2.2 }}
                  />
                )}
                <SpatialStageCanvas
                  playbackPose={playbackPose ?? recordingPose}
                  onCanvasReady={(canvas) => {
                    stageCanvasRef.current = canvas;
                  }}
                  onCameraPose={(pose) => {
                    cameraPoseRef.current = pose;
                  }}
                  models={modelPlacements}
                  onMoveModel={(assetId, x, z) =>
                    setModelPlacements((prev) =>
                      prev.map((item) =>
                        item.assetId === assetId
                          ? { ...item, x: Number(x.toFixed(2)), z: Number(z.toFixed(2)) }
                          : item,
                      ),
                    )
                  }
                  resolveModel={(assetId) => modelRegistryRef.current.resolve(assetId).then((r) => r?.object3D ?? null)}
                  walker={walker}
                  cameraMode={cameraMode}
                  ringVisible={ringVisible}
                  room={roomDimensions}
                  roomRiseKey={roomRiseKey}
                  emitters={emitters}
                  selectedId={selectedId}
                  sceneEnvironment={sceneEnvironment}
                  isPlaying={isPlaying}
                  elapsedSeconds={elapsedSeconds}
                  headYawDeg={acoustics.headYawDeg}
                  headPitchDeg={acoustics.headPitchDeg}
                  cameraPreset={cameraPreset}
                  cameraTrigger={cameraTrigger}
                  channelLevels={orbLevels}
                  onSelectEmitter={setSelectedId}
                  onDragEmitterXZ={handleDragEmitterXZ}
                />

                {walker && (
                  <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-[6px] border border-emerald-400/30 bg-[#0c1a16]/90 px-2.5 py-[4px] text-[9px] tracking-[0.06em] text-emerald-200">
                    {walker.vehicle
                      ? `${(Math.abs(walker.vehicle.speed) * 3.6).toFixed(0)} km/h · W/S Gas & Bremse · A/D Lenken · Leertaste Handbremse · E Aussteigen (nur im Stand)`
                      : 'Laufen: W A S D · Rennen: Shift · Springen: Leertaste · Drehen: Q / E · Umsehen: Maus ziehen · E Einsteigen am Auto'}
                  </div>
                )}

                {/* Canonical engine status: proves the UI state is mirrored into the
                    shared scene engine, with revision and mapped source count. */}
                {engineState && (
                  <div
                    className="pointer-events-none absolute top-3 right-3.5 flex items-center gap-1.5 rounded-[6px] border border-emerald-400/25 bg-emerald-400/[0.07] px-2 py-[3px] text-[9px] tracking-[0.06em] uppercase text-emerald-200/90"
                    title={`${engineState.lastAction} · hash ${engineState.hash.slice(0, 10)}`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span>Engine r{engineState.revision}</span>
                    <span aria-hidden="true">·</span>
                    <span>{engineState.audioSources} src</span>
                    <span aria-hidden="true">·</span>
                    <span>{engineState.nodes} nodes</span>
                  </div>
                )}

                {/* Top-left selected emitter + environment HUD readout */}
                {selectedEmitter && (
                  <div className="pointer-events-none absolute top-3 left-3.5 flex items-center gap-2 text-[10px] text-[#7c8fa3]">
                    <span
                      className="w-2 h-2 rounded-xs"
                      style={{ backgroundColor: selectedEmitter.color }}
                    />
                    <span className="font-semibold tracking-[0.08em] uppercase text-[#dde5ee]">
                      {selectedEmitter.name}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {selectedEmitter.azimuth >= 0 ? '+' : ''}
                      {Math.round(selectedEmitter.azimuth)}° Az ·{' '}
                      {selectedEmitter.elevation >= 0 ? '+' : ''}
                      {Math.round(selectedEmitter.elevation)}° El ·{' '}
                      {selectedEmitter.distance.toFixed(1)}m
                    </span>
                    {sceneEnvironment !== 'studio' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-300/90 font-medium">
                          {SCENE_META[sceneEnvironment].badge}
                        </span>
                      </>
                    )}
                  </div>
                )}

                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      lowerMode === 'prompt'
                        ? 'radial-gradient(120% 90% at 50% 45%, transparent 48%, rgba(6,9,13,0.5) 100%)'
                        : 'radial-gradient(120% 90% at 50% 45%, transparent 42%, rgba(6,9,13,0.68) 100%)',
                  }}
                />
              </div>
            )}
          </section>

          {/* CENTER BOTTOM: Timeline / Floating Prompt */}
          <div className={lowerMode === 'prompt' ? 'contents' : 'relative w-full h-full min-w-0 min-h-0 flex'}>
            <div className={lowerMode === 'prompt' ? 'contents' : 'w-full h-full flex-1 min-w-0 min-h-0 flex'}>
              {lowerMode === 'film' ? (
                <div className="w-full h-full min-w-0 min-h-0 flex">
                  <FilmPanel
                    shots={shots}
                    playing={filmPlaying}
                    playheadSec={filmTime}
                    onCapture={handleCaptureShot}
                    onPlay={() => {
                      setFilmTime(0);
                      setFilmPlaying(true);
                    }}
                    onStop={() => setFilmPlaying(false)}
                    onRemove={handleRemoveShot}
                    onDownload={handleDownloadStoryboard}
                    onRecord={handleRecordFilm}
                    rendering={filmRendering}
                    progress={filmProgress}
                    onMoveShot={handleMoveShot}
                    onChangeShot={handleChangeShot}
                    collapsed={collapsed.bottom}
                    onToggleCollapse={() =>
                      setCollapsed((c) => ({ ...c, bottom: !c.bottom }))
                    }
                  />
                </div>
              ) : (
              <LowerPanel
                mode={lowerMode}
                collapsed={collapsed.bottom}
                tracks={tracks}
                emitters={emitters}
                isPlaying={isPlaying}
                loopEnabled={loopEnabled}
                automationActive={automationActive}
                playheadSeconds={elapsedSeconds}
                onSetMode={(m) => {
                  setLowerMode(m);
                  if (m === 'prompt') {
                    setCollapsed((c) => ({ ...c, stage: false }));
                  }
                }}
                onToggleCollapse={() => setCollapsed((c) => ({ ...c, bottom: !c.bottom }))}
                onToggleLoop={() => setLoopEnabled((l) => !l)}
                onToggleAutomationActive={() => setAutomationActive((a) => !a)}
                onToggleTrackFlag={handleToggleTrackFlag}
                onUpdateTrackLevel={handleUpdateTrackLevel}
                onUpdateTrackAutomation={handleUpdateTrackAutomation}
                onUpdateTrackRegions={handleUpdateTrackRegions}
                onDeleteTrackSource={handleDeleteTrackSource}
                onUpdateSpatialPath={handleUpdateSpatialPath}
                keyframeMode={keyframeMode}
                onToggleKeyframeMode={() => setKeyframeMode((v) => !v)}
                onAddKeyframeAtPlayhead={handleAddKeyframeAtPlayhead}
                onScrubPlayhead={(sec) => {
                  elapsedRef.current = sec;
                  setElapsedSeconds(sec);
                }}
                onTogglePlay={handleTogglePlay}
                onSubmitPrompt={handleSubmitPrompt}
                agentSlot={
                  <>
                    <AgentChat
                      messages={agentMessages}
                      busy={agentBusy}
                      error={agentError}
                      pending={currentPending ?? null}
                      onResolvePending={handleResolvePending}
                    />
                    <SoundReview
                      candidates={soundCandidates}
                      busy={reviewBusy}
                      onDecision={(id, accepted) => void handleReviewDecision(id, accepted)}
                      onAcceptAll={() => void handleAcceptAllCandidates()}
                      onDismiss={() => setSoundCandidates([])}
                    />
                  </>
                }
                onAuditionVariant={(variant) => engineRef.current?.auditionVariant(variant)}
                onAddVariantToTrack={handleAddVariantToTrack}
                onDownloadVariant={(variant, title) =>
                  engineRef.current?.exportVariantWav(variant, title)
                }
              />
              )}
            </div>

            {lowerMode === 'timeline' && !collapsed.bottom && !collapsed.stage && (
              <>
                <div
                  onPointerDown={(e) => startEdgeDrag('stage', e)}
                  onDoubleClick={() => resetEdge('stage')}
                  title="Höhe ziehen · Doppelklick = zurück"
                  className="absolute top-0 left-0 right-4 h-[10px] z-20 cursor-row-resize group"
                >
                  <span className="absolute left-0 right-0 top-[1px] h-[2px] rounded bg-[#f2f5f8] opacity-0 group-hover:opacity-70 transition-opacity" />
                </div>

                {!collapsed.right && (
                  <div
                    onPointerDown={(e) => startEdgeDrag('both', e)}
                    onDoubleClick={() => resetEdge('both')}
                    title="Beides ziehen · Doppelklick = zurück"
                    className="absolute right-0 bottom-0 w-[18px] h-[18px] z-30 cursor-nwse-resize group"
                  >
                    <span className="absolute right-[5px] bottom-[5px] w-[8px] h-[8px] border-r-[1.5px] border-b-[1.5px] border-[#4f6072] group-hover:border-[#f2f5f8] rounded-br-[2px]" />
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* RIGHT PANEL */}
        <div className="relative w-full h-full min-w-0 min-h-0 flex">
          {!collapsed.right && (
            <div
              onPointerDown={(e) => startEdgeDrag('right', e)}
              onDoubleClick={() => resetEdge('right')}
              title="Breite ziehen · Doppelklick = zurück"
              className="absolute top-[38px] bottom-0 left-0 w-[10px] z-20 cursor-col-resize group"
            >
              <span className="absolute top-0 bottom-0 left-[1px] w-[2px] rounded bg-[#f2f5f8] opacity-0 group-hover:opacity-70 transition-opacity" />
            </div>
          )}
          <div className="w-full h-full flex-1 min-w-0 min-h-0 flex">
            {selectedEmitter ? (
            <ParametersPanel
              emitters={emitters}
              selected={selectedEmitter}
              acoustics={acoustics}
              orbState={orbState}
              heroLevel={heroLevel}
              stereoLevels={stereoLevels}
              collapsed={collapsed.right}
              onToggleCollapse={() => setCollapsed((c) => ({ ...c, right: !c.right }))}
              onResetSelected={handleResetSelected}
              onChangeOrbState={setOrbState}
              onUpdateEmitter={handleUpdateEmitter}
              onUpdateAcoustics={(patch) => setAcoustics((prev) => ({ ...prev, ...patch }))}
            />
            ) : (
              <div className="w-full h-full grid place-items-center px-6 text-center">
                <div className="text-[11px] leading-relaxed text-[#6b7d90]">
                  Keine Objekte vorhanden.
                  <br />
                  Füge links über <span className="text-[#dde5ee]">+</span> eine Quelle hinzu.
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
      )}

      {/* Sound Library & 3D Scenes Modal */}
      <SoundLibraryModal
        open={libraryOpen}
        tracks={tracks}
        activeScene={sceneEnvironment}
        onClose={() => setLibraryOpen(false)}
        onAudition={(item) =>
          engineRef.current?.auditionVariant({
            seed: item.baseFreq,
            timbre: item.timbre,
            baseFreq: item.baseFreq,
          })
        }
        onAddToStageAndTrack={handleAddLibraryItemToStageAndTrack}
        onLoadScene={handleLoadScene}
      />

      {/* Settings Dialog */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4"
          onClick={() => setSettingsOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm studio-panel p-4 gap-3">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
              <span className="text-[11px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">
                Workspace Einstellungen
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="text-xs text-[#7c8fa3] hover:text-white cursor-pointer"
              >
                Schliessen
              </button>
            </div>
            <div className="space-y-2.5 text-xs text-[#7c8fa3]">
              <div className="flex items-center justify-between">
                <span>Samplerate</span>
                <span className="font-mono-tabular text-[#dde5ee]">48.0 kHz · 24-Bit</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Spatial Engine</span>
                <span className="font-mono-tabular text-[#dde5ee]">{acoustics.hrtfModel}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>3D Szenerie</span>
                <span className="font-mono-tabular text-emerald-300">
                  {SCENE_META[sceneEnvironment].label}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 pt-1">
                <span>Master Pegel</span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={-24}
                    max={6}
                    step={0.5}
                    value={acoustics.masterGainDb}
                    onChange={(e) =>
                      setAcoustics((a) => ({ ...a, masterGainDb: Number(e.target.value) }))
                    }
                    className="w-24 accent-sky-400 cursor-pointer"
                  />
                  <span className="font-mono-tabular text-[#dde5ee] w-11 text-right">
                    {acoustics.masterGainDb.toFixed(1)}dB
                  </span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSizes(getDefaultSizes());
                setCollapsed({ left: false, right: false, stage: false, bottom: false });
                setSettingsOpen(false);
              }}
              className="mt-1 w-full py-2 rounded-[7px] bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-[#dde5ee] transition-colors cursor-pointer"
            >
              Panel-Grössen zurücksetzen
            </button>
          </div>
        </div>
      )}

      {/* Help / Shortcuts Dialog */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4"
          onClick={() => setHelpOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md studio-panel p-4 gap-3">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
              <span className="text-[11px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">
                Steuerung & Prompt-Tipps
              </span>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="text-xs text-[#7c8fa3] hover:text-white cursor-pointer"
              >
                Schliessen
              </button>
            </div>
            <div className="space-y-2 text-[11.5px] text-[#9fb2c6]">
              <p>
                <b className="text-white">Sound prompten:</b> Im Prompt-Tab z. B.{' '}
                <i>„Mach ein Vogelgezwitscher“</i> eingeben → 4 Varianten anhören & per{' '}
                <i>+ Zum Track</i> direkt in Spur und 3D-Bühne einfügen.
              </p>
              <p>
                <b className="text-white">3D-Szenerie bauen:</b> z. B.{' '}
                <i>„Bau mir eine Wald-Szenerie mit Fluss“</i> baut automatisch Gelände,
                reflektierenden Fluss und Bäume samt passenden Raumklängen.
              </p>
              <p>
                <b className="text-white">3D-Bühne:</b> Quelle ziehen = Azimut & Distanz ·{' '}
                <b>Shift + Ziehen</b> = Höhe (Elevation) · Unten rechts Kopf drehen = HRTF-Orientierung.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
