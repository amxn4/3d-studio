/**
 * Parametric room acoustics in metres.
 *
 * Ported 1:1 from ORBE `game_room_physics.js`. RT60 values are Sabine
 * ESTIMATES from an assumed absorption table — not measured room impulse
 * responses.
 *
 * Units: metres in, seconds out (RT60), m^3 out (volume).
 */

import { ROOM_ABSORPTION } from './constants.js';

const CAP = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Sabine RT60 for a shoebox room.
 *
 * `RT60 = 0.161 * V / (wallArea*alphaWall + floorArea*(alphaFloor+alphaCeiling) + doorArea*(1-alphaWall))`
 * clamped to [0.12, 4.5] s per band.
 *
 * @param {number} width   metres, clamped to [2, 40]
 * @param {number} depth   metres, clamped to [2, 60]
 * @param {number} height  metres, clamped to [2, 12]
 * @param {'studio'|'room'|'hall'|'furnished'} [type='furnished']
 * @param {number} [doorArea=0] open door area in m^2
 * @returns {{volume:number, rt60:number[], dimensions:number[], type:string}}
 */
export function roomParameters(width, depth, height, type = 'furnished', doorArea = 0) {
  const w = CAP(width, 2, 40);
  const d = CAP(depth, 2, 60);
  const h = CAP(height, 2, 12);
  const a = ROOM_ABSORPTION[type] || ROOM_ABSORPTION.furnished;
  const V = w * d * h;
  const wallArea = 2 * h * (w + d);
  const plane = w * d;
  const rt60 = [0, 1, 2].map((i) =>
    CAP(
      0.161 * V /
        (wallArea * a.wall[i] +
          plane * (a.floor[i] + a.ceiling[i]) +
          Math.max(0, doorArea) * (1 - a.wall[i])),
      0.12,
      4.5,
    ),
  );
  return { volume: V, rt60, dimensions: [w, d, h], type };
}

/**
 * Build a room descriptor from an explicit box, replacing the original
 * `roomAt(game, p)` world lookup.
 *
 * @param {object} spec
 * @param {string} [spec.id]
 * @param {string} [spec.name]
 * @param {number} spec.width
 * @param {number} spec.depth
 * @param {number} spec.height
 * @param {'studio'|'room'|'hall'|'furnished'} [spec.type='furnished']
 * @param {number} [spec.doorArea=0]
 * @param {{x:number,z:number,open:boolean}} [spec.entrance]
 * @returns {object} room with `volume`, `rt60`, `dimensions`, `type`, `entrance`
 */
export function makeRoom(spec) {
  const {
    id = 'room',
    name = 'Room',
    width,
    depth,
    height,
    type = 'furnished',
    doorArea = 0,
    entrance = null,
  } = spec || {};
  return {
    id,
    name,
    ...roomParameters(width, depth, height, type, doorArea),
    entrance,
  };
}

/**
 * Is `p` inside the room box? Uses the same 0.1–0.2 m inset as the original
 * walkable-room test so a listener standing in a doorway is not double-counted.
 *
 * @param {number[]} p
 * @param {{center:number[], dimensions:number[]}} room
 */
export function pointInRoom(p, room) {
  if (!room || !room.center || !room.dimensions) return false;
  const [w, d, h] = room.dimensions;
  return (
    Math.abs(p[0] - room.center[0]) < w / 2 - 0.1 &&
    Math.abs(p[2] - room.center[2]) < d / 2 - 0.1 &&
    p[1] < h - 0.1 &&
    p[1] > -0.1
  );
}

/**
 * Portal coupling between a source room and the listener's room.
 *
 * 1 when both are the same room, 0 when the listener is outside, and a small
 * 0.18 leak when the source sits just outside an open doorway.
 *
 * @param {object|null} sourceRoom
 * @param {object|null} listenerRoom
 * @param {number[]} [sourcePosition] required for the outdoor-source case
 * @returns {number} coupling in [0, 1]
 */
export function portalCoupling(sourceRoom, listenerRoom, sourcePosition) {
  if (!listenerRoom) return 0;
  const own = listenerRoom.id;
  const other = sourceRoom?.id;
  if (own === other) return 1;
  if (!other) {
    const d = listenerRoom.entrance;
    if (!d?.open) return 0;
    const p = sourcePosition || [0, 0, 0];
    return Math.abs(p[0] - d.x) < 1.5 && Math.abs(p[2] - d.z) < 5 ? 0.18 : 0;
  }
  return 0;
}
