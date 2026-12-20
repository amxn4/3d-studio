/**
 * Turn a blueprint into concrete scene operations.
 *
 * The blueprint says "regen belongs at the wall, 16 dB below the focus". This
 * module resolves that into the app's own pose (azimuth/elevation/distance) and
 * a validated operation list. It never invents a value: every layer resolves
 * either to a relation (handled by placement.ts) or to a number the blueprint
 * states.
 */
import { findBlueprint, type Blueprint, type BlueprintLayer } from './blueprints.ts';
import { resolvePlacement, type Pose } from './placement.ts';

export interface BuiltLayer {
  role: string;
  name: string;
  query: string;
  pose: Pose;
  gainDb: number;
  spread: number;
  moving: boolean;
  /** Keyframes for a moving layer, ready to apply. */
  keyframes?: Array<{ t: number; azimuth: number; elevation: number; distance: number }>;
  /** Human-readable relation for the receipt. */
  relation: string;
}

export interface BuiltScene {
  blueprint: Blueprint;
  layers: BuiltLayer[];
  warnings: string[];
}

/**
 * Resolve every layer of a blueprint against the room.
 * Layers are resolved in order, so a layer may anchor on an earlier one.
 */
export function buildBlueprintScene(blueprintId: string): BuiltScene | null {
  const blueprint = findBlueprint(blueprintId);
  if (!blueprint) return null;

  const warnings: string[] = [];
  const layers: BuiltLayer[] = [];
  const resolved: Array<{ id: string; name: string; pose: Pose }> = [];

  for (const layer of blueprint.layers) {
    const anchor =
      layer.anchor === 'layer'
        ? { kind: 'source' as const, id: findRoleId(layer.anchorRole, blueprint, layers) ?? '' }
        : layer.anchor === 'listener'
          ? { kind: 'listener' as const }
          : layer.anchor === 'wall'
            ? { kind: 'wall' as const, wall: layer.side ?? 'front' }
            : { kind: 'corner' as const, wall: layer.side ?? 'front-right' };

    const placement = resolvePlacement(
      { anchor, side: layer.side, gapM: layer.gapM, heightM: undefined },
      { room: blueprint.room, sources: resolved },
    );
    if (!placement) {
      warnings.push(`Ebene „${layer.name}" konnte nicht platziert werden (Anker fehlt).`);
      continue;
    }
    // Elevation comes from the blueprint in degrees, the gap from the placement.
    const pose: Pose = { ...placement.pose, elevation: layer.elevation };
    layers.push({
      role: layer.role,
      name: layer.name,
      query: layer.query,
      pose,
      gainDb: layer.gainDb,
      spread: layer.spread,
      moving: Boolean(layer.moving),
      // A moving layer ships with its keyframes: "the thunder travels" is the
      // point of the layer, so it must not depend on the agent remembering.
      keyframes: layer.motion
        ? [
            { t: 0, azimuth: layer.motion.fromAzimuth, elevation: layer.elevation, distance: pose.distance },
            {
              t: layer.motion.durationSec,
              azimuth: layer.motion.toAzimuth,
              elevation: layer.elevation,
              distance: pose.distance,
            },
          ]
        : undefined,
      relation: placement.description,
    });
    warnings.push(...placement.warnings);
    resolved.push({ id: `layer-${layer.role}`, name: layer.name, pose });
  }

  // Balance check: the focus layer must actually be the loudest. If a blueprint
  // ever contradicts itself, say so instead of shipping a muddled mix.
  const focus = layers.find((layer) => layer.role === blueprint.focusRole);
  if (focus) {
    const louder = layers.filter((layer) => layer.gainDb > focus.gainDb + 0.5);
    if (louder.length > 0) {
      warnings.push(
        `Fokus „${focus.name}" ist nicht das lauteste Element (lauter: ${louder.map((l) => l.name).join(', ')}).`,
      );
    }
  }

  return { blueprint, layers, warnings };
}

function findRoleId(
  role: string | undefined,
  blueprint: Blueprint,
  builtSoFar: BuiltLayer[],
): string | undefined {
  if (!role) return undefined;
  const index = blueprint.layers.findIndex((layer: BlueprintLayer) => layer.role === role);
  if (index < 0) return undefined;
  const already = builtSoFar.find((layer) => layer.role === role);
  return already ? `layer-${role}` : undefined;
}
