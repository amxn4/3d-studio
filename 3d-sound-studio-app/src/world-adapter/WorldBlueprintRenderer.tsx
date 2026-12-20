import { useMemo } from 'react';
import { WorldCanvas } from '../vendor/world-engine/engine/WorldCanvas';
import type { SpatialAudioEngine } from '../vendor/world-engine/engine/spatialAudio';
import type { WorldBlueprint } from '../vendor/world-engine/types/world';

/** The narrow audio surface WorldCanvas actually calls. */
export interface WorldAudioBridge {
  updateOrbPosition: (id: string, x: number, y: number, z: number) => void;
  syncListener: (
    posX: number,
    posY: number,
    posZ: number,
    fwdX: number,
    fwdY: number,
    fwdZ: number,
    upX: number,
    upY: number,
    upZ: number,
  ) => void;
}

/**
 * Integrated-app boundary for the isolated World Engine renderer.
 * The canonical blueprint is forwarded untouched, retaining richer scene fields
 * (custom structures/parts, terrain features, animations, wildlife, acoustics).
 */
export interface WorldBlueprintRendererProps {
  blueprint: WorldBlueprint | null;
  selectedOrbId?: string | null;
  cameraMode?: 'orbit' | 'explore';
  sunIntensityScale?: number;
  particleDensityScale?: number;
  /** Optional app-specific mapping to this renderer's spatial-audio callbacks. */
  audioBridge?: WorldAudioBridge;
  onSelectOrb?: (id: string | null) => void;
  onMoveOrb?: (id: string, x: number, z: number) => void;
  className?: string;
}

const noop = () => undefined;

/** Minimal safe adapter: no UI layout assumptions or blueprint down-conversion. */
export function WorldBlueprintRenderer({
  blueprint,
  selectedOrbId = null,
  cameraMode = 'orbit',
  sunIntensityScale = 1,
  particleDensityScale = 1,
  audioBridge,
  onSelectOrb,
  onMoveOrb,
  className,
}: WorldBlueprintRendererProps) {
  const engineAudio = useMemo<SpatialAudioEngine>(() => {
    // Audio is deliberately optional: the integrated studio has a different
    // audio model. A caller can bridge it explicitly without unsafe method calls.
    const bridge: WorldAudioBridge = audioBridge ?? {
      updateOrbPosition: noop,
      syncListener: noop,
    };
    return bridge as SpatialAudioEngine;
  }, [audioBridge]);

  return (
    <div className={className ?? 'h-full w-full'}>
      <WorldCanvas
        blueprint={blueprint}
        selectedOrbId={selectedOrbId}
        cameraMode={cameraMode}
        sunIntensityScale={sunIntensityScale}
        particleDensityScale={particleDensityScale}
        audioEngine={engineAudio}
        onSelectOrb={onSelectOrb ?? noop}
        onMoveOrb={onMoveOrb ?? noop}
      />
    </div>
  );
}

export default WorldBlueprintRenderer;
