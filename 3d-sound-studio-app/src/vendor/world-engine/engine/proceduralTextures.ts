import * as THREE from 'three';
import type { CustomTextureConfig } from '../types/world';

export type PBRMaterialKind =
  | 'sand_ripples'
  | 'stone_masonry'
  | 'granite_cliff'
  | 'snow_drift'
  | 'timber_log'
  | 'tree_bark'
  | 'foliage_organic'
  | 'woven_fabric'
  | 'water_normal'
  | 'weathered_bronze'
  | 'skyscraper_glass'
  | 'urban_facade'
  | 'slate_roof'
  | 'urban_asphalt'
  | 'cobblestone'
  | 'iron_lattice'
  | 'meadow_earth';

export interface PBRTextureBundle {
  map?: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

const bundleCache = new WeakMap<THREE.WebGLRenderer, Map<PBRMaterialKind, PBRTextureBundle>>();

function fract(v: number): number {
  return v - Math.floor(v);
}

function hash2(ix: number, iy: number, seed: number): number {
  return fract(Math.sin(ix * 127.1 + iy * 311.7 + seed * 53.3) * 43758.5453123);
}

function tileableNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const ix0 = ((ix % period) + period) % period;
  const iy0 = ((iy % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const a = hash2(ix0, iy0, seed);
  const b = hash2(ix1, iy0, seed);
  const c = hash2(ix0, iy1, seed);
  const d = hash2(ix1, iy1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileableFbm(u: number, v: number, basePeriod: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableNoise(u, v, p, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function heightFieldToNormalTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  repeat: number,
  renderer: THREE.WebGLRenderer
): THREE.CanvasTexture {
  const data = new Uint8Array(size * size * 4);
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = heights[y * size + xm];
      const hR = heights[y * size + xp];
      const hU = heights[ym * size + x];
      const hD = heights[yp * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    img.data.set(data);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = maxAniso;
  return tex;
}

function makeCanvasTextureFromPixels(
  pixels: Uint8Array,
  size: number,
  repeat: number,
  srgb: boolean,
  renderer: THREE.WebGLRenderer
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    img.data.set(pixels);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

function generateBundle(renderer: THREE.WebGLRenderer, kind: PBRMaterialKind): PBRTextureBundle {
  const size = 512;
  const heights = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);

  if (kind === 'water_normal') {
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const w1 = Math.sin((u * 6 + v * 3) * Math.PI * 2) * 0.25;
        const w2 = Math.cos((u * 4 - v * 7) * Math.PI * 2) * 0.2;
        const n = tileableFbm(u, v, 8, 101, 4);
        heights[y * size + x] = w1 + w2 + n * 0.65;
      }
    }
    return {
      normalMap: heightFieldToNormalTexture(heights, size, 3.2, 12, renderer),
    };
  }

  const hasEmissive = kind === 'skyscraper_glass' || kind === 'urban_facade';
  const emissive = hasEmissive ? new Uint8Array(size * size * 4) : null;

  let repeat = 4;
  let normalStrength = 4.0;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      let h = 0.5;
      let rC = 235;
      let gC = 235;
      let bC = 235;
      let rVal = 200;
      let emR = 0;
      let emG = 0;
      let emB = 0;

      if (kind === 'sand_ripples') {
        repeat = 26;
        normalStrength = 3.2;
        const warp = tileableFbm(u, v, 4, 12, 3) * 0.22;
        const ripple = Math.sin((u * 10 + v * 2 + warp * 8) * Math.PI * 2) * 0.5 + 0.5;
        const grain = tileableFbm(u, v, 32, 34, 2);
        h = ripple * 0.65 + grain * 0.35;
        const s = Math.round((0.88 + h * 0.16) * 255);
        rC = gC = bC = Math.min(255, s);
        rVal = Math.round(215 + grain * 30);
      } else if (kind === 'stone_masonry') {
        repeat = 4;
        normalStrength = 5.5;
        const rows = 8;
        const cols = 4;
        const row = Math.floor(v * rows);
        const uShifted = fract(u + (row % 2) * 0.5);
        const col = Math.floor(uShifted * cols);
        const fy = fract(v * rows);
        const fx = fract(uShifted * cols);
        const mortar = fx < 0.045 || fx > 0.955 || fy < 0.06 || fy > 0.94 ? 0 : 1;
        const blockHash = hash2(col, row, 71);
        const stoneNoise = tileableFbm(u, v, 16, 88, 4);
        const pits = stoneNoise < 0.32 ? (0.32 - stoneNoise) * 1.4 : 0;
        h = mortar * (0.72 + stoneNoise * 0.28 - pits) + (1 - mortar) * 0.12;
        const shade = mortar ? 0.78 + blockHash * 0.18 + (stoneNoise - 0.5) * 0.16 : 0.48;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = mortar ? Math.round(185 + stoneNoise * 55) : 245;
      } else if (kind === 'granite_cliff') {
        repeat = 10;
        normalStrength = 6.2;
        const n1 = tileableFbm(u, v, 8, 19, 4);
        const strata = Math.sin((v * 5 + n1 * 1.4) * Math.PI * 2) * 0.5 + 0.5;
        const crack = Math.abs(tileableFbm(u, v, 12, 43, 3) - 0.5) * 2;
        h = strata * 0.42 + n1 * 0.38 + crack * 0.2;
        const shade = 0.72 + h * 0.34;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = Math.round(175 + (1 - crack) * 65);
      } else if (kind === 'meadow_earth') {
        repeat = 18;
        normalStrength = 4.4;
        const n1 = tileableFbm(u, v, 10, 41, 4);
        const blades = tileableFbm(u, v, 40, 49, 2);
        h = n1 * 0.65 + blades * 0.35;
        const shade = 0.76 + h * 0.28;
        rC = Math.round(shade * 238);
        gC = Math.round(shade * 248);
        bC = Math.round(shade * 226);
        rVal = Math.round(205 + (1 - blades) * 42);
      } else if (kind === 'snow_drift') {
        repeat = 14;
        normalStrength = 2.6;
        const drift =
          Math.sin((u * 3 + v * 1.5 + tileableFbm(u, v, 4, 55, 3)) * Math.PI * 2) * 0.5 + 0.5;
        const sparkle = tileableNoise(u, v, 64, 99);
        h = drift * 0.7 + sparkle * 0.3;
        const shade = 0.93 + h * 0.07;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = sparkle > 0.86 ? 90 : Math.round(165 + drift * 45);
      } else if (kind === 'timber_log') {
        repeat = 2;
        normalStrength = 4.6;
        const plank = fract(v * 6);
        const seam = plank < 0.05 || plank > 0.95 ? 0 : 1;
        const grain =
          Math.sin((v * 28 + tileableFbm(u, v, 6, 61, 3) * 2.5) * Math.PI * 2) * 0.5 + 0.5;
        const streak = tileableFbm(u * 0.5, v * 3, 12, 62, 3);
        h = seam * (0.65 + grain * 0.22 + streak * 0.13) + (1 - seam) * 0.1;
        const shade = seam ? 0.74 + grain * 0.22 + (streak - 0.5) * 0.14 : 0.38;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = seam ? Math.round(175 + (1 - grain) * 55) : 240;
      } else if (kind === 'tree_bark') {
        repeat = 2;
        normalStrength = 6.5;
        const ridge = Math.abs(tileableFbm(u * 2.2, v * 0.4, 14, 27, 4) - 0.5) * 2;
        const vertical =
          Math.sin((u * 14 + tileableFbm(u, v, 6, 28, 2) * 1.4) * Math.PI * 2) * 0.5 + 0.5;
        h = vertical * 0.55 + ridge * 0.45;
        const shade = 0.62 + h * 0.42;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = Math.round(215 + (1 - h) * 35);
      } else if (kind === 'foliage_organic') {
        repeat = 3;
        normalStrength = 4.2;
        const leaves = tileableFbm(u, v, 18, 73, 4);
        const fine = tileableNoise(u, v, 48, 74);
        h = leaves * 0.7 + fine * 0.3;
        const shade = 0.68 + h * 0.4;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = Math.round(170 + (1 - leaves) * 60);
      } else if (kind === 'woven_fabric') {
        repeat = 5;
        normalStrength = 3.0;
        const warp = Math.sin(u * 48 * Math.PI * 2) * 0.5 + 0.5;
        const weft = Math.sin(v * 48 * Math.PI * 2) * 0.5 + 0.5;
        const wear = tileableFbm(u, v, 8, 91, 3);
        h = (warp * 0.5 + weft * 0.5) * 0.65 + wear * 0.35;
        const shade = 0.8 + h * 0.24;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = 228;
      } else if (kind === 'skyscraper_glass') {
        repeat = 3;
        normalStrength = 4.8;
        const cols = 8;
        const rows = 14;
        const cx = Math.floor(u * cols);
        const cy = Math.floor(v * rows);
        const fx = fract(u * cols);
        const fy = fract(v * rows);
        const isSpandrel = fy < 0.22 || fy > 0.94;
        const isMullion = fx < 0.09 || fx > 0.91;
        const isFrame = isSpandrel || isMullion;
        const winSeed = hash2(cx, cy, 137);
        const floorSeed = hash2(0, cy, 211);
        const subtleReflect = tileableFbm(u, v, 6, 141, 2);

        if (isFrame) {
          h = isSpandrel ? 0.88 : 0.78;
          const mLum = isSpandrel ? 86 : 112;
          rC = mLum;
          gC = mLum + 6;
          bC = mLum + 14;
          rVal = 132;
        } else {
          h = 0.22 + subtleReflect * 0.06;
          const interiorNoise = hash2(cx * 3 + Math.floor(fx * 3), cy, 307);
          const lit = winSeed > 0.52 && (floorSeed > 0.28 || winSeed > 0.84);
          if (lit) {
            const warm = winSeed > 0.72;
            const blindShade = 0.65 + 0.35 * (1 - fy);
            rC = Math.round((warm ? 210 : 170) * blindShade);
            gC = Math.round((warm ? 185 : 196) * blindShade);
            bC = Math.round((warm ? 140 : 215) * blindShade);
            emR = Math.round((warm ? 248 : 190) * blindShade);
            emG = Math.round((warm ? 205 : 220) * blindShade);
            emB = Math.round((warm ? 132 : 245) * blindShade);
          } else {
            const glassShade = 42 + Math.round(subtleReflect * 32 + interiorNoise * 14);
            rC = glassShade;
            gC = glassShade + 14;
            bC = glassShade + 28;
          }
          rVal = 24; // sharp glossy glass reflection
        }
      } else if (kind === 'urban_facade') {
        repeat = 3;
        normalStrength = 5.8;
        const cols = 6;
        const rows = 8;
        const cx = Math.floor(u * cols);
        const cy = Math.floor(v * rows);
        const fx = fract(u * cols);
        const fy = fract(v * rows);
        const stoneNoise = tileableFbm(u, v, 14, 173, 3);
        const cornice = fy < 0.08 ? 1 : 0;
        const balcony = fy > 0.14 && fy < 0.22 && fx > 0.14 && fx < 0.86;
        const inWindow = fx > 0.24 && fx < 0.76 && fy > 0.22 && fy < 0.82;

        if (inWindow) {
          const isMuntin = Math.abs(fx - 0.5) < 0.035 || Math.abs(fy - 0.52) < 0.03;
          if (isMuntin) {
            h = 0.45;
            rC = 64;
            gC = 60;
            bC = 56;
            rVal = 175;
          } else {
            h = 0.15;
            const winHash = hash2(cx, cy, 241);
            if (winHash > 0.46) {
              const warmth = 0.72 + winHash * 0.28;
              rC = Math.round(230 * warmth);
              gC = Math.round(188 * warmth);
              bC = Math.round(125 * warmth);
              emR = Math.round(245 * warmth);
              emG = Math.round(188 * warmth);
              emB = Math.round(108 * warmth);
            } else {
              rC = 44;
              gC = 50;
              bC = 62;
            }
            rVal = 36;
          }
        } else if (balcony) {
          const ironBar = fract(fx * 18) < 0.35;
          h = ironBar ? 0.92 : 0.68;
          rC = ironBar ? 42 : 178;
          gC = ironBar ? 44 : 170;
          bC = ironBar ? 48 : 158;
          rVal = ironBar ? 110 : 210;
        } else {
          h = cornice ? 0.94 : 0.75 + stoneNoise * 0.14;
          const blockTint = 0.86 + hash2(cx, cy, 199) * 0.1 + (stoneNoise - 0.5) * 0.12;
          rC = gC = bC = Math.round(Math.min(1, blockTint) * 242);
          rVal = Math.round(195 + stoneNoise * 45);
        }
      } else if (kind === 'slate_roof') {
        repeat = 4;
        normalStrength = 4.6;
        const seam = fract(u * 12) < 0.08 ? 1 : 0;
        const tileRow = fract(v * 14);
        const grit = tileableFbm(u, v, 16, 211, 3);
        h = seam ? 0.88 : 0.45 + tileRow * 0.24 + grit * 0.16;
        const lum = seam ? 72 : Math.round((0.55 + grit * 0.25 + tileRow * 0.12) * 185);
        rC = lum - 6;
        gC = lum;
        bC = lum + 10;
        rVal = seam ? 120 : 155;
      } else if (kind === 'urban_asphalt') {
        repeat = 24;
        normalStrength = 3.8;
        const agg = tileableFbm(u, v, 42, 313, 3);
        const wear = tileableFbm(u, v, 6, 317, 3);
        h = agg * 0.7 + wear * 0.3;
        const lum = Math.round(62 + agg * 34 + wear * 18);
        rC = lum;
        gC = lum + 2;
        bC = lum + 5;
        rVal = Math.round(185 + (1 - wear) * 55);
      } else if (kind === 'cobblestone') {
        repeat = 22;
        normalStrength = 6.2;
        const rows = 10;
        const cols = 6;
        const row = Math.floor(v * rows);
        const uOff = fract(u + (row % 2) * 0.5);
        const col = Math.floor(uOff * cols);
        const fx = fract(uOff * cols);
        const fy = fract(v * rows);
        const dx = Math.abs(fx - 0.5) * 2;
        const dy = Math.abs(fy - 0.5) * 2;
        const edge = Math.max(dx, dy);
        const isStone = edge < 0.86;
        const stoneNoise = tileableFbm(u, v, 24, 353, 3);
        const stoneVar = hash2(col, row, 359);
        if (isStone) {
          const dome = 1 - Math.pow(edge / 0.86, 3) * 0.35;
          h = 0.45 + dome * 0.42 + stoneNoise * 0.13;
          const lum = Math.round((0.68 + stoneVar * 0.22 + (stoneNoise - 0.5) * 0.15) * 210);
          rC = lum + 4;
          gC = lum;
          bC = lum - 6;
          rVal = Math.round(145 + stoneNoise * 65);
        } else {
          h = 0.12;
          rC = 68;
          gC = 64;
          bC = 58;
          rVal = 240;
        }
      } else if (kind === 'iron_lattice') {
        repeat = 4;
        normalStrength = 4.5;
        const diag1 = Math.abs(fract(u * 4 + v * 4) - 0.5) < 0.11;
        const diag2 = Math.abs(fract(u * 4 - v * 4) - 0.5) < 0.11;
        const rivet = tileableNoise(u, v, 32, 401);
        const metalNoise = tileableFbm(u, v, 14, 409, 3);
        h = diag1 || diag2 ? 0.78 + metalNoise * 0.15 : 0.32 + rivet * 0.18;
        const lum = diag1 || diag2 ? Math.round(150 + metalNoise * 45) : Math.round(92 + metalNoise * 32);
        rC = lum;
        gC = lum + 2;
        bC = lum + 6;
        rVal = Math.round(98 + (1 - metalNoise) * 65);
      } else {
        // weathered_bronze
        repeat = 2;
        normalStrength = 2.2;
        const brush = tileableFbm(u * 0.4, v * 4, 16, 111, 3);
        h = brush;
        const shade = 0.82 + brush * 0.24;
        rC = gC = bC = Math.round(Math.min(1, shade) * 255);
        rVal = Math.round(75 + brush * 75);
      }

      heights[y * size + x] = h;
      albedo[idx] = Math.max(0, Math.min(255, rC));
      albedo[idx + 1] = Math.max(0, Math.min(255, gC));
      albedo[idx + 2] = Math.max(0, Math.min(255, bC));
      albedo[idx + 3] = 255;

      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;

      if (emissive) {
        emissive[idx] = emR;
        emissive[idx + 1] = emG;
        emissive[idx + 2] = emB;
        emissive[idx + 3] = 255;
      }
    }
  }

  return {
    map: makeCanvasTextureFromPixels(albedo, size, repeat, true, renderer),
    normalMap: heightFieldToNormalTexture(heights, size, normalStrength, repeat, renderer),
    roughnessMap: makeCanvasTextureFromPixels(rough, size, repeat, false, renderer),
    emissiveMap: emissive ? makeCanvasTextureFromPixels(emissive, size, repeat, true, renderer) : undefined,
  };
}

export function getPBRTextureSet(
  renderer: THREE.WebGLRenderer,
  kind: PBRMaterialKind
): PBRTextureBundle {
  let map = bundleCache.get(renderer);
  if (!map) {
    map = new Map();
    bundleCache.set(renderer, map);
  }
  let bundle = map.get(kind);
  if (!bundle) {
    bundle = generateBundle(renderer, kind);
    map.set(kind, bundle);
  }
  return bundle;
}

export function disposeRendererTextureCache(renderer: THREE.WebGLRenderer): void {
  const map = bundleCache.get(renderer);
  if (!map) return;
  for (const bundle of map.values()) {
    bundle.map?.dispose();
    bundle.normalMap.dispose();
    bundle.roughnessMap?.dispose();
    bundle.emissiveMap?.dispose();
  }
  map.clear();
  bundleCache.delete(renderer);
}

export function createSoftParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(0,0,0,0.52)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.2)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCustomPatternTexture(
  renderer: THREE.WebGLRenderer,
  cfg: CustomTextureConfig
): { map: THREE.CanvasTexture; emissiveMap?: THREE.CanvasTexture } {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const pri = cfg.primaryColor || '#d4a359';
  const sec = cfg.secondaryColor || '#1e293b';

  if (ctx) {
    ctx.fillStyle = sec;
    ctx.fillRect(0, 0, size, size);

    switch (cfg.pattern) {
      case 'stripes': {
        ctx.fillStyle = pri;
        const bands = 8;
        const bw = size / (bands * 2);
        for (let i = 0; i < bands; i++) {
          ctx.fillRect(i * bw * 2, 0, bw, size);
        }
        break;
      }
      case 'checker': {
        ctx.fillStyle = pri;
        const cells = 8;
        const step = size / cells;
        for (let r = 0; r < cells; r++) {
          for (let c = 0; c < cells; c++) {
            if ((r + c) % 2 === 0) {
              ctx.fillRect(c * step, r * step, step, step);
            }
          }
        }
        break;
      }
      case 'grid': {
        ctx.strokeStyle = pri;
        ctx.lineWidth = 4;
        const cells = 10;
        const step = size / cells;
        for (let i = 0; i <= cells; i++) {
          ctx.beginPath();
          ctx.moveTo(i * step, 0);
          ctx.lineTo(i * step, size);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, i * step);
          ctx.lineTo(size, i * step);
          ctx.stroke();
        }
        break;
      }
      case 'circuit': {
        ctx.strokeStyle = pri;
        ctx.fillStyle = pri;
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        for (let i = 0; i < 24; i++) {
          const sx = ((i * 73) % 14) * 36 + 18;
          const sy = ((i * 41) % 14) * 36 + 18;
          const ex = sx + (((i % 3) - 1) * 108);
          const ey = sy + (i % 2 === 0 ? 72 : -72);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(sx, sy, 6, 0, Math.PI * 2);
          ctx.arc(ex, ey, 7, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'runes': {
        ctx.strokeStyle = pri;
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const cols = 4;
        const rows = 4;
        const cell = size / cols;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const cx = c * cell + cell * 0.5;
            const cy = r * cell + cell * 0.5;
            const rad = cell * 0.28;
            ctx.beginPath();
            ctx.moveTo(cx, cy - rad);
            ctx.lineTo(cx, cy + rad);
            if ((r + c) % 2 === 0) {
              ctx.moveTo(cx - rad * 0.7, cy - rad * 0.2);
              ctx.lineTo(cx, cy - rad);
              ctx.lineTo(cx + rad * 0.7, cy + rad * 0.2);
            } else {
              ctx.moveTo(cx - rad * 0.65, cy);
              ctx.lineTo(cx + rad * 0.65, cy - rad * 0.45);
              ctx.moveTo(cx - rad * 0.4, cy + rad * 0.5);
              ctx.lineTo(cx + rad * 0.5, cy + rad * 0.5);
            }
            ctx.stroke();
          }
        }
        break;
      }
      case 'stained_glass': {
        const cx = size * 0.5;
        const cy = size * 0.5;
        const palette = [pri, sec, '#38bdf8', '#f59e0b', '#e11d48', '#10b981'];
        const rings = 4;
        const slices = 12;
        for (let r = rings; r >= 1; r--) {
          const rad = (r / rings) * size * 0.48;
          for (let s = 0; s < slices; s++) {
            const a0 = (s / slices) * Math.PI * 2;
            const a1 = ((s + 1) / slices) * Math.PI * 2;
            ctx.fillStyle = palette[(r * 3 + s) % palette.length];
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.arc(cx, cy, rad, a0, a1);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#111827';
            ctx.lineWidth = 6;
            ctx.stroke();
          }
        }
        break;
      }
      case 'marble': {
        ctx.fillStyle = sec;
        ctx.fillRect(0, 0, size, size);
        ctx.strokeStyle = pri;
        for (let i = 0; i < 18; i++) {
          ctx.lineWidth = 1.5 + (i % 4) * 1.4;
          ctx.globalAlpha = 0.28 + (i % 3) * 0.22;
          ctx.beginPath();
          let x = (i * 47) % size;
          let y = 0;
          ctx.moveTo(x, y);
          for (let step = 1; step <= 8; step++) {
            y = (step / 8) * size;
            x += Math.sin(step * 1.4 + i) * 38;
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        break;
      }
      case 'wood_inlay': {
        ctx.fillStyle = sec;
        ctx.fillRect(0, 0, size, size);
        ctx.strokeStyle = pri;
        ctx.lineWidth = 8;
        const step = size / 4;
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 4; c++) {
            ctx.strokeRect(c * step + 10, r * step + 10, step - 20, step - 20);
          }
        }
        break;
      }
      case 'sign_text': {
        const label = (cfg.text || '3D Sound Studio').slice(0, 28);
        ctx.fillStyle = sec;
        ctx.fillRect(0, 0, size, size);
        ctx.strokeStyle = pri;
        ctx.lineWidth = 16;
        ctx.strokeRect(20, 20, size - 40, size - 40);
        ctx.fillStyle = pri;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const fontSize = label.length > 14 ? 46 : label.length > 8 ? 64 : 84;
        ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
        ctx.fillText(label, size / 2, size / 2, size - 80);
        break;
      }
    }
  }

  const rx = cfg.repeat?.[0] ?? 1;
  const ry = cfg.repeat?.[1] ?? 1;
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.isDynamicPartTexture = true;

  return {
    map: tex,
    emissiveMap: cfg.emissive ? tex : undefined,
  };
}
