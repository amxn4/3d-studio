import { BLOOP_FRAG_WEBGL2, BLOOP_VERT_WEBGL2, deriveOrbPalette } from './orbShaderSource';

/**
 * 3D Sound Studio WebGL2 Domain-Warped Orb-Bloop Shader Manager
 * Shared offscreen WebGL2 renderer blitting smoothly to 2D orb canvases at ~30fps.
 */

const VERT = BLOOP_VERT_WEBGL2;
const FRAG = BLOOP_FRAG_WEBGL2;

export interface OrbInstance {
  canvas: HTMLCanvasElement;
  ctx2: CanvasRenderingContext2D | null;
  color: string;
  seed: number;
  level: number;
  target: number;
  avg: number;
  state: number;
  water: number;
  dead: boolean;
  fallback?: boolean;
}

interface ManagerState {
  ctx: WebGL2RenderingContext | null;
  prog: WebGLProgram | null;
  uni: Record<string, WebGLUniformLocation | null>;
  orbs: OrbInstance[];
  running: boolean;
  t0: number;
  lastFrame: number;
  initAttempted: boolean;
}

const state: ManagerState = {
  ctx: null,
  prog: null,
  uni: {},
  orbs: [],
  running: false,
  t0: performance.now(),
  lastFrame: 0,
  initAttempted: false,
};

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function initContext(): WebGL2RenderingContext | null {
  if (state.ctx) return state.ctx;
  if (state.initAttempted) return null;
  state.initAttempted = true;

  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const gl = cv.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;

  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;

  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  state.ctx = gl;
  state.prog = prog;
  ['uTime', 'uLevel', 'uAvg', 'uState', 'uColMain', 'uColLow', 'uColMid', 'uColHigh', 'uWater', 'uScale'].forEach(
    (n) => {
      state.uni[n] = gl.getUniformLocation(prog, n);
    },
  );
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return gl;
}

function drawOrb(item: OrbInstance, time: number): void {
  const gl = state.ctx;
  if (!gl) return;

  gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  const pal = deriveOrbPalette(item.color);

  gl.uniform1f(state.uni.uTime, time + item.seed * 3.1);
  gl.uniform1f(state.uni.uLevel, item.level);
  gl.uniform1f(state.uni.uAvg, item.avg);
  gl.uniform1f(state.uni.uState, item.state);
  gl.uniform3f(state.uni.uColMain, pal.main[0], pal.main[1], pal.main[2]);
  gl.uniform3f(state.uni.uColLow, pal.low[0], pal.low[1], pal.low[2]);
  gl.uniform3f(state.uni.uColMid, pal.mid[0], pal.mid[1], pal.mid[2]);
  gl.uniform3f(state.uni.uColHigh, pal.high[0], pal.high[1], pal.high[2]);
  gl.uniform1f(state.uni.uWater, item.water);
  gl.uniform1f(state.uni.uScale, 1.0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  if (!item.ctx2) {
    item.ctx2 = item.canvas.getContext('2d');
  }
  const ctx2 = item.ctx2;
  if (!ctx2) return;
  ctx2.clearRect(0, 0, item.canvas.width, item.canvas.height);
  ctx2.drawImage(gl.canvas, 0, 0, item.canvas.width, item.canvas.height);
}

function loop(now: number): void {
  if (!state.running) return;
  if (state.orbs.length === 0) {
    state.running = false;
    return;
  }
  const t = (now - state.t0) / 1000;
  if (now - state.lastFrame > 32) {
    state.lastFrame = now;
    for (const o of state.orbs) {
      if (o.dead) continue;
      o.level += (o.target - o.level) * 0.18;
      o.avg += (o.level - o.avg) * 0.03;
      drawOrb(o, t);
    }
  }
  requestAnimationFrame(loop);
}

export function registerOrb(
  canvas: HTMLCanvasElement,
  color: string,
  options: { seed?: number; water?: number; state?: number } = {},
): OrbInstance {
  const gl = initContext();
  const item: OrbInstance = {
    canvas,
    ctx2: canvas.getContext('2d'),
    color,
    seed: options.seed ?? 1,
    level: 0.25,
    target: 0.25,
    avg: 0.2,
    state: options.state ?? 0,
    water: options.water ?? 0.55,
    dead: false,
  };

  if (!gl) {
    item.fallback = true;
    if (item.ctx2) {
      const w = canvas.width;
      const h = canvas.height;
      const g = item.ctx2.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, color);
      g.addColorStop(1, 'transparent');
      item.ctx2.fillStyle = g;
      item.ctx2.fillRect(0, 0, w, h);
    }
    return item;
  }

  state.orbs.push(item);
  if (!state.running) {
    state.running = true;
    requestAnimationFrame(loop);
  }
  return item;
}

export function unregisterOrb(item: OrbInstance | null): void {
  if (!item) return;
  item.dead = true;
  const idx = state.orbs.indexOf(item);
  if (idx >= 0) state.orbs.splice(idx, 1);
}
