export function importMovieScene(input: unknown, options?: unknown): unknown;
export function importStudioScene(input: unknown, options?: unknown): unknown;
export function importGameSnapshot(input: unknown, options?: unknown): unknown;
export interface OwnerMappedScene {
  sceneId: string;
  revision?: number;
  nodes: unknown[];
  audioSources: unknown[];
  colliders: unknown[];
}
export function ownerSpatialEmittersToScene(input: Record<string, unknown>): {
  scene: OwnerMappedScene;
  report?: { warnings?: string[] };
};
