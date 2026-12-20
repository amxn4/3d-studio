import type { TerrainConfig } from '../types/world';

function fract(v: number): number {
  return v - Math.floor(v);
}

function hash2D(ix: number, iz: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123;
  return fract(n);
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, seed: number, octaves = 4): number {
  let value = 0;
  let amplitude = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    value += amplitude * (valueNoise2D(x * freq, z * freq, seed + i * 19) * 2 - 1);
    norm += amplitude;
    amplitude *= 0.5;
    freq *= 2.04;
  }

  return value / norm;
}

export function ridgedFbm2D(x: number, z: number, seed: number, octaves = 4): number {
  let value = 0;
  let amplitude = 0.55;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * freq, z * freq, seed + i * 31) * 2 - 1);
    value += amplitude * (n * n);
    norm += amplitude;
    amplitude *= 0.5;
    freq *= 2.1;
  }

  return value / norm;
}

function sampleBaseTerrainHeight(x: number, z: number, terrain: TerrainConfig): number {
  const { type, heightAmplitude, frequency, seed } = terrain;
  const distFromCenter = Math.hypot(x, z);
  // Keep central stage gentler so structures & orbs sit harmoniously, while outer rim rises dramatically
  const centerBlend = Math.min(1, Math.max(0.2, (distFromCenter - 6) / 36));
  const nx = x * frequency;
  const nz = z * frequency;

  switch (type) {
    case 'flat_plaza': {
      const isUrban =
        terrain.surfaceStyle === 'urban_asphalt' || terrain.surfaceStyle === 'cobblestone';
      if (isUrban) {
        return fbm2D(nx * 1.2, nz * 1.2, seed, 2) * 0.04;
      }
      const micro = fbm2D(nx * 1.4, nz * 1.4, seed, 2) * 0.25;
      const rim = Math.max(0, distFromCenter - 44) * 0.12;
      return micro + rim * Math.max(0.2, fbm2D(nx, nz, seed + 5, 2) + 0.5);
    }

    case 'dunes': {
      const warp = fbm2D(nx * 0.7, nz * 0.7, seed, 2) * 1.8;
      const ridge1 = Math.abs(Math.sin(nx * 1.35 + nz * 0.55 + warp));
      const ridge2 = Math.abs(Math.sin(nx * 0.65 - nz * 1.15 + warp * 0.6));
      const dune = (1 - ridge1) * 0.68 + (1 - ridge2) * 0.32;
      const h = (dune - 0.35) * heightAmplitude * (0.45 + 0.65 * centerBlend);
      return h;
    }

    case 'alpine_peaks': {
      const ridged = ridgedFbm2D(nx * 0.9, nz * 0.9, seed, 4);
      const broad = fbm2D(nx * 0.45, nz * 0.45, seed + 11, 3);
      // Carve a scenic valley near the center, rising into steep peaks around perimeter
      const valleyMask = Math.pow(Math.min(1, distFromCenter / 42), 1.45);
      return (ridged * 0.85 + broad * 0.25) * heightAmplitude * (0.18 + 1.05 * valleyMask) - 0.5;
    }

    case 'canyon': {
      const riverChannel = Math.abs(x + Math.sin(z * 0.08) * 8);
      const canyonWalls = Math.min(1, Math.max(0, (riverChannel - 7) / 14));
      const step = Math.floor(canyonWalls * 4.5) / 4.5;
      const rough = fbm2D(nx * 1.2, nz * 1.2, seed, 3) * 0.35;
      return (canyonWalls * 0.65 + step * 0.35 + rough * 0.25) * heightAmplitude - 1.2;
    }

    case 'water_basin': {
      const isUrban =
        terrain.surfaceStyle === 'urban_asphalt' || terrain.surfaceStyle === 'cobblestone';
      if (isUrban) {
        // Carve a scenic level river/harbor channel through flat city blocks (Seine / Hudson)
        const riverCenterZ = 14 + Math.sin(x * 0.035) * 6;
        const distRiver = Math.abs(z - riverCenterZ);
        const bankT = Math.min(1, Math.max(0, (distRiver - 7.5) / 4.5));
        const smoothBank = bankT * bankT * (3 - 2 * bankT);
        return -1.35 + smoothBank * 1.5;
      }
      const basin = Math.pow(Math.min(1.25, distFromCenter / 30), 1.6) - 0.55;
      const detail = fbm2D(nx, nz, seed, 3) * 0.45;
      return (basin + detail * 0.5) * heightAmplitude * 0.65;
    }

    case 'island_archipelago': {
      const mainIsland = Math.exp(-Math.pow(distFromCenter / 24, 2.2));
      const islet1 = Math.exp(-Math.pow(Math.hypot(x - 32, z + 22) / 10, 2.2)) * 0.65;
      const islet2 = Math.exp(-Math.pow(Math.hypot(x + 30, z - 20) / 9, 2.2)) * 0.6;
      const relief = (fbm2D(nx, nz, seed, 4) * 0.5 + 0.5) * Math.max(mainIsland, islet1, islet2);
      return -2.1 + (mainIsland + islet1 * 0.75 + islet2 * 0.7 + relief * 0.45) * Math.max(3.2, heightAmplitude * 0.65);
    }

    case 'coastal_bay': {
      const shoreZ = 8 + Math.sin(x * 0.045) * 6;
      const t = (shoreZ - z) / 22;
      const cliffRise = Math.max(-1, Math.min(1, t));
      const smoothShore = cliffRise * 0.5 + 0.5;
      const rough = fbm2D(nx * 0.85, nz * 0.85, seed, 4) * 0.45;
      return -2.0 + smoothShore * Math.max(3.5, heightAmplitude * 0.7) + rough * Math.max(0.15, smoothShore) * 2.2;
    }

    case 'cratered': {
      const base = fbm2D(nx, nz, seed, 3) * 0.4;
      const c1 = Math.hypot(x - 14, z + 10);
      const c2 = Math.hypot(x + 18, z - 12);
      const c3 = Math.hypot(x - 4, z - 22);
      const crater = (d: number, r: number) => {
        if (d > r * 1.4) return 0;
        const t = d / r;
        return t < 1 ? (t * t - 1) * 0.85 : Math.exp(-(t - 1) * 4) * 0.45;
      };
      return (base + crater(c1, 10) + crater(c2, 13) + crater(c3, 8)) * heightAmplitude * 0.65;
    }

    case 'terraced': {
      const raw = (fbm2D(nx * 0.8, nz * 0.8, seed, 3) + 0.6) * 0.7;
      const steps = 6;
      const terraced = Math.floor(raw * steps) / steps;
      return terraced * heightAmplitude * (0.3 + 0.7 * centerBlend);
    }

    case 'rolling_hills':
    default: {
      const hills = fbm2D(nx * 0.85, nz * 0.85, seed, 4);
      return hills * heightAmplitude * (0.35 + 0.75 * centerBlend);
    }
  }
}

export function sampleTerrainHeight(x: number, z: number, terrain: TerrainConfig): number {
  let y = sampleBaseTerrainHeight(x, z, terrain);
  if (Array.isArray(terrain.features) && terrain.features.length > 0) {
    for (const f of terrain.features) {
      const r = Math.max(1.5, f.radius || 8);
      const dist = Math.hypot(x - f.x, z - f.z);
      if (f.type === 'ridge') {
        const dx = x - f.x;
        const along = Math.abs(dx) / (r * 1.6);
        const across = Math.abs(z - f.z) / (r * 0.45);
        if (along < 1 && across < 1) {
          const blend = Math.cos(along * Math.PI * 0.5) * Math.cos(across * Math.PI * 0.5);
          y += blend * f.height;
        }
        continue;
      }
      if (dist > r * 1.5) continue;
      const u = dist / r;
      if (f.type === 'peak') {
        const cone = Math.exp(-u * u * 1.85);
        const detail = 0.82 + ridgedFbm2D(x * 0.16, z * 0.16, terrain.seed + 9, 2) * 0.35;
        y += cone * f.height * detail;
      } else if (f.type === 'crater') {
        if (u < 0.85) {
          const bowl = 1 - Math.pow(u / 0.85, 2);
          y -= bowl * Math.abs(f.height) * 0.75;
        } else {
          const rim = Math.exp(-Math.pow((u - 0.92) / 0.24, 2));
          y += rim * Math.abs(f.height) * 0.42;
        }
      } else if (f.type === 'plateau') {
        const plateauMask = u < 0.65 ? 1 : Math.max(0, 1 - (u - 0.65) / 0.55);
        const smooth = plateauMask * plateauMask * (3 - 2 * plateauMask);
        y = y * (1 - smooth) + f.height * smooth;
      } else if (f.type === 'basin') {
        const bowl = Math.exp(-u * u * 2.1);
        y -= bowl * Math.abs(f.height);
      }
    }
  }
  return y;
}

export function seededRandom(seed: number): () => number {
  let state = (seed % 2147483647) || 1337;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}
