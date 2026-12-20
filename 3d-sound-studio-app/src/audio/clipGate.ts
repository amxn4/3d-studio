/**
 * Clip gating for the timeline.
 *
 * A lane only sounds inside its own clips. This is pure logic so it can be
 * tested without a browser: the previous version was only checked by ear in a
 * headless browser, which is exactly how the "keeps playing outside its clip"
 * bug survived.
 */

export interface ClipRegion {
  from: number;
  to: number;
}

/** Is the playhead inside any of these clips? No clips means "always". */
export function isInsideClips(regions: ClipRegion[] | undefined, timeSec: number): boolean {
  if (!regions || regions.length === 0) return true;
  return regions.some((region) => timeSec >= region.from && timeSec <= region.to);
}

/** Per-lane gain: full inside a clip, zero outside. */
export function laneGain(regions: ClipRegion[] | undefined, timeSec: number, level: number): number {
  return isInsideClips(regions, timeSec) ? level : 0;
}

/**
 * Combine several lanes that feed the same object.
 *
 * Averaging (not maximising) is deliberate: maximising let one loud lane keep a
 * muted or out-of-clip lane audible.
 */
export function combineLanes(
  lanes: Array<{ gain: number; muted: boolean; solo: boolean }>,
): { gain: number; muted: boolean; solo: boolean } | null {
  if (lanes.length === 0) return null;
  const gain = lanes.reduce((sum, lane) => sum + lane.gain, 0) / lanes.length;
  return {
    gain,
    // Muted only when every contributing lane is muted.
    muted: lanes.every((lane) => lane.muted),
    solo: lanes.some((lane) => lane.solo),
  };
}
