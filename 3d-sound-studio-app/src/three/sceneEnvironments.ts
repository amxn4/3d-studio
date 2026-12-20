import * as THREE from 'three';
import type { SceneEnvironmentId } from '../types/studio';

export interface ProceduralEnvironmentRig {
  id: SceneEnvironmentId;
  group: THREE.Group;
  fogColor: number;
  fogDensity: number;
  update: (elapsed: number, dt: number) => void;
  dispose: () => void;
}

// ---------- Deterministic Noise Helpers ----------
function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number): number {
  let v = 0;
  let amp = 0.5;
  let px = x;
  let py = y;
  for (let i = 0; i < 4; i++) {
    v += amp * noise2(px, py);
    px = px * 2.02 + 7.1;
    py = py * 2.02 + 3.7;
    amp *= 0.5;
  }
  return v;
}

// ---------- Procedural Canvas Textures (Zero 404s) ----------
function createMossGroundTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#1d2d22';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2800; i++) {
    const x = hash2(i, 1.3) * size;
    const y = hash2(i, 7.9) * size;
    const r = 1.5 + hash2(i, 3.1) * 5.5;
    const tone = hash2(i, 5.7);
    ctx.fillStyle =
      tone > 0.65
        ? 'rgba(54, 98, 62, 0.28)'
        : tone > 0.3
          ? 'rgba(22, 42, 30, 0.34)'
          : 'rgba(72, 60, 44, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createBarkTexture(maxAniso: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#33261d';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 420; i++) {
    const x = hash2(i, 2.1) * 256;
    const y = hash2(i, 9.4) * 256;
    const w = 1.5 + hash2(i, 4.2) * 3.5;
    const h = 14 + hash2(i, 6.8) * 38;
    ctx.fillStyle = hash2(i, 8.1) > 0.45 ? 'rgba(22, 16, 12, 0.55)' : 'rgba(78, 60, 45, 0.35)';
    ctx.fillRect(x, y, w, h);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

// ---------- Reflective Flowing Water Shader ----------
function createWaterShaderMaterial(options: {
  deepColor: number;
  shallowColor: number;
  skyColor: number;
  sunColor: number;
  flowSpeed: number;
  foamStrength: number;
  waveAmp: number;
  opacity?: number;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uDeepCol: { value: new THREE.Color(options.deepColor) },
      uShallowCol: { value: new THREE.Color(options.shallowColor) },
      uSkyCol: { value: new THREE.Color(options.skyColor) },
      uSunCol: { value: new THREE.Color(options.sunColor) },
      uFlowSpeed: { value: options.flowSpeed },
      uFoamStrength: { value: options.foamStrength },
      uWaveAmp: { value: options.waveAmp },
      uOpacity: { value: options.opacity ?? 0.92 },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uFlowSpeed;
      uniform float uWaveAmp;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vWaveH;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float w1 = sin(pos.x * 2.2 + pos.z * 1.5 - uTime * uFlowSpeed * 2.4);
        float w2 = cos(pos.x * 4.1 - pos.z * 3.4 - uTime * uFlowSpeed * 3.1);
        float h = (w1 * 0.6 + w2 * 0.4) * uWaveAmp;
        pos.y += h;
        vWaveH = h;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      uniform vec3 uDeepCol;
      uniform vec3 uShallowCol;
      uniform vec3 uSkyCol;
      uniform vec3 uSunCol;
      uniform float uFlowSpeed;
      uniform float uFoamStrength;
      uniform float uOpacity;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vWaveH;

      float hash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec2(1.9, 5.2);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        // Two counter-drifting ripple layers along flow direction (vUv.y)
        vec2 flowA = vec2(vUv.x * 5.0, vUv.y * 14.0 - uTime * uFlowSpeed * 1.15);
        vec2 flowB = vec2(vUv.x * 8.5 + 3.1, vUv.y * 22.0 - uTime * uFlowSpeed * 1.75);
        float h0 = fbm(flowA) * 0.6 + fbm(flowB) * 0.4;
        float hx = fbm(flowA + vec2(0.08, 0.0)) * 0.6 + fbm(flowB + vec2(0.08, 0.0)) * 0.4;
        float hz = fbm(flowA + vec2(0.0, 0.08)) * 0.6 + fbm(flowB + vec2(0.0, 0.08)) * 0.4;

        vec3 N = normalize(vec3((h0 - hx) * 4.2, 1.0, (h0 - hz) * 4.2));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(vec3(0.42, 0.72, -0.55));
        vec3 R = reflect(-V, N);

        // Fresnel sky & moonlight reflection
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
        fresnel = clamp(0.14 + fresnel * 0.86, 0.0, 1.0);

        // Bank edge shallowness + center depth
        float edgeDist = abs(vUv.x - 0.5) * 2.0;
        vec3 waterBody = mix(uDeepCol, uShallowCol, smoothstep(0.35, 0.98, edgeDist));

        // Subtle underwater caustic shimmer
        float caustics = smoothstep(0.56, 0.86, fbm(flowB * 1.4 + N.xz * 1.6));
        waterBody += uShallowCol * caustics * 0.28;

        // Sky mirror reflection + shimmering specular sun/moon glints
        vec3 reflectCol = mix(uSkyCol * 0.75, uSunCol * 0.92, clamp(R.y * 0.6 + 0.3, 0.0, 1.0));
        vec3 col = mix(waterBody, reflectCol, fresnel * 0.78);

        float spec = pow(max(dot(R, L), 0.0), 68.0);
        float microGlint = pow(max(dot(R, normalize(vec3(-0.3, 0.8, 0.4))), 0.0), 36.0) * 0.45;
        col += uSunCol * (spec * 1.35 + microGlint);

        // Riverbank foam + crest foam
        float foamNoise = fbm(vec2(vUv.x * 9.0, vUv.y * 28.0 - uTime * uFlowSpeed * 2.0));
        float bankFoam = smoothstep(0.76, 0.99, edgeDist + foamNoise * 0.16) * uFoamStrength;
        float crestFoam = smoothstep(0.62, 0.88, h0 + vWaveH * 2.5) * uFoamStrength * 0.48;
        col = mix(col, vec3(0.84, 0.96, 1.0), clamp(bankFoam + crestFoam, 0.0, 0.85));

        float alpha = uOpacity * (1.0 - smoothstep(0.92, 1.0, edgeDist) * 0.55);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

// ---------- Winding River Ribbon Geometry ----------
function createRiverRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  widthFn: (t: number) => number,
  heightOffsetFn: (x: number, z: number) => number,
  lengthSteps = 120,
  crossSteps = 12,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= lengthSteps; i++) {
    const t = i / lengthSteps;
    const pt = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).setY(0).normalize();
    const perp = new THREE.Vector3(-tangent.z, 0, tangent.x);
    const halfW = widthFn(t) * 0.5;

    for (let j = 0; j <= crossSteps; j++) {
      const u = j / crossSteps;
      const offset = (u - 0.5) * 2 * halfW;
      const wx = pt.x + perp.x * offset;
      const wz = pt.z + perp.z * offset;
      const wy = heightOffsetFn(wx, wz);
      positions.push(wx, wy, wz);
      uvs.push(u, t * 4.0);
    }
  }

  const rowStride = crossSteps + 1;
  for (let i = 0; i < lengthSteps; i++) {
    for (let j = 0; j < crossSteps; j++) {
      const a = i * rowStride + j;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

// ---------- Composite 3D Multi-Part Models ----------
function buildPineTree(
  barkMat: THREE.Material,
  needleMat: THREE.Material,
  scale: number,
  seed: number,
): THREE.Group {
  const tree = new THREE.Group();

  // Root flare + tapered trunk (2 parts)
  const flare = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.22, 0.35, 7), barkMat);
  flare.position.y = 0.17;
  flare.castShadow = true;
  flare.receiveShadow = true;
  tree.add(flare);

  const trunkH = 2.6;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.125, trunkH, 8), barkMat);
  trunk.position.y = trunkH * 0.5;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  tree.add(trunk);

  // 5 organic fluted pine needle tiers (5 parts -> 7 total parts)
  const tiers = [
    { y: 1.05, r: 0.78, h: 0.92 },
    { y: 1.52, r: 0.66, h: 0.85 },
    { y: 1.96, r: 0.52, h: 0.78 },
    { y: 2.36, r: 0.38, h: 0.68 },
    { y: 2.72, r: 0.24, h: 0.56 },
  ];
  tiers.forEach((tier, idx) => {
    const geom = new THREE.ConeGeometry(tier.r, tier.h, 9);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const jitter = 0.86 + hash2(i + seed * 7 + idx * 13, idx + 3) * 0.28;
      pos.setXYZ(i, vx * jitter, vy, vz * jitter);
    }
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, needleMat);
    mesh.position.y = tier.y;
    mesh.rotation.y = seed * 0.9 + idx * 0.7;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    tree.add(mesh);
  });

  tree.scale.setScalar(scale);
  return tree;
}

function buildOakTree(
  barkMat: THREE.Material,
  canopyMat: THREE.Material,
  scale: number,
  seed: number,
): THREE.Group {
  const tree = new THREE.Group();

  // Curved organic main trunk + root buttresses
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.22, 1.55, 8), barkMat);
  trunk.position.y = 0.77;
  trunk.rotation.z = 0.04 * Math.sin(seed);
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  tree.add(trunk);

  // Two diverging upper limbs
  const limbAngles = [0.45, -0.52, 0.32];
  limbAngles.forEach((ang, i) => {
    const limb = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.085, 1.05, 6), barkMat);
    limb.position.set(Math.sin(ang + seed) * 0.28, 1.55, Math.cos(ang + seed) * 0.22);
    limb.rotation.z = -ang * 0.85;
    limb.rotation.x = (i - 1) * 0.28;
    limb.castShadow = true;
    tree.add(limb);
  });

  // 5 clustered organic foliage lobes (8+ total composite parts)
  const clusters: Array<[number, number, number, number]> = [
    [0, 2.38, 0, 0.74],
    [-0.48, 2.08, 0.28, 0.56],
    [0.52, 2.12, -0.24, 0.58],
    [0.14, 2.2, 0.48, 0.5],
    [-0.18, 2.55, -0.34, 0.52],
  ];
  clusters.forEach(([cx, cy, cz, cr], idx) => {
    const geom = new THREE.IcosahedronGeometry(cr, 1);
    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const n = 0.84 + hash2(i + seed * 11, idx * 5) * 0.32;
      pos.setXYZ(i, pos.getX(i) * n, pos.getY(i) * n * 0.84, pos.getZ(i) * n);
    }
    geom.computeVertexNormals();
    const lobe = new THREE.Mesh(geom, canopyMat);
    lobe.position.set(cx, cy, cz);
    lobe.castShadow = true;
    lobe.receiveShadow = true;
    tree.add(lobe);
  });

  tree.scale.setScalar(scale);
  return tree;
}

function buildBoulder(mat: THREE.Material, radius: number, seed: number): THREE.Mesh {
  const geom = new THREE.DodecahedronGeometry(radius, 1);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const scale = 0.78 + hash2(i + seed * 19, seed) * 0.42;
    pos.setXYZ(i, pos.getX(i) * scale, pos.getY(i) * scale * 0.68, pos.getZ(i) * scale);
  }
  geom.computeVertexNormals();
  const rock = new THREE.Mesh(geom, mat);
  rock.castShadow = true;
  rock.receiveShadow = true;
  return rock;
}

// ---------- 1. FOREST & REFLECTIVE RIVER SCENE ----------
function buildForestEnvironment(maxAniso: number): ProceduralEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // S-curve river centerline winding around center clearing (listener at 0,0)
  const riverCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-8.5, 0, -11.5),
    new THREE.Vector3(-3.8, 0, -6.2),
    new THREE.Vector3(2.4, 0, -2.6),
    new THREE.Vector3(3.1, 0, 2.2),
    new THREE.Vector3(-1.8, 0, 6.8),
    new THREE.Vector3(-4.2, 0, 12.2),
  ]);
  const riverSamples = riverCurve.getSpacedPoints(80);

  const distToRiver = (x: number, z: number) => {
    let minD = 999;
    for (let i = 0; i < riverSamples.length; i++) {
      const p = riverSamples[i];
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < minD) minD = d;
    }
    return minD;
  };

  const groundHeightAt = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    const rd = distToRiver(x, z);
    // Keep center listener plinth island smooth around radius 1.4
    const centerFlat = THREE.MathUtils.smoothstep(r, 0.8, 2.8);
    // Carve riverbed cleanly where rd < 1.75
    const riverCarve = -0.46 * (1 - THREE.MathUtils.smoothstep(rd, 0.75, 2.15));
    const knolls = (fbm2(x * 0.14 + 4.2, z * 0.14 - 2.8) - 0.42) * 1.65 * centerFlat;
    const rim = Math.max(0, r - 6.8) * 0.24;
    return riverCarve + knolls + rim;
  };

  // Sculpted vertex-colored mossy valley terrain
  const terrainGeom = new THREE.PlaneGeometry(34, 34, 96, 96);
  terrainGeom.rotateX(-Math.PI / 2);
  const posAttr = terrainGeom.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cMoss = new THREE.Color('#1a3827');
  const cPineFloor = new THREE.Color('#112219');
  const cWetBank = new THREE.Color('#353932');
  const cStone = new THREE.Color('#38444e');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = groundHeightAt(x, z);
    posAttr.setY(i, y);

    const rd = distToRiver(x, z);
    const patch = fbm2(x * 0.32 + 12.1, z * 0.32);
    tmpCol.copy(cMoss).lerp(cPineFloor, patch);
    if (rd < 2.1) {
      tmpCol.lerp(cWetBank, 1 - THREE.MathUtils.smoothstep(rd, 1.0, 2.1));
    }
    if (y > 1.2) {
      tmpCol.lerp(cStone, THREE.MathUtils.smoothstep(y, 1.2, 2.8) * 0.65);
    }
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  terrainGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeom.computeVertexNormals();

  const mossTex = createMossGroundTexture(maxAniso);
  const barkTex = createBarkTexture(maxAniso);
  disposables.push(terrainGeom, mossTex, barkTex);

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: mossTex,
    roughness: 0.88,
    metalness: 0.04,
  });
  disposables.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeom, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // Winding Reflective Animated River Surface
  const riverGeom = createRiverRibbonGeometry(
    riverCurve,
    (t) => 2.15 + Math.sin(t * Math.PI * 3.0) * 0.42,
    () => -0.14,
    120,
    12,
  );
  const riverMat = createWaterShaderMaterial({
    deepColor: 0x062530,
    shallowColor: 0x16697a,
    skyColor: 0x1b425c,
    sunColor: 0x7dd3fc,
    flowSpeed: 0.85,
    foamStrength: 0.9,
    waveAmp: 0.018,
    opacity: 0.94,
  });
  disposables.push(riverGeom, riverMat);
  const riverMesh = new THREE.Mesh(riverGeom, riverMat);
  riverMesh.renderOrder = 1;
  group.add(riverMesh);

  // Shared materials for composite trees & boulders
  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex,
    color: 0x705644,
    roughness: 0.9,
    metalness: 0.02,
  });
  const pineNeedleMat = new THREE.MeshStandardMaterial({
    color: 0x1d4d38,
    roughness: 0.78,
    metalness: 0.04,
  });
  const oakCanopyMat = new THREE.MeshStandardMaterial({
    color: 0x2a6945,
    roughness: 0.74,
    metalness: 0.04,
  });
  const wetRockMat = new THREE.MeshStandardMaterial({
    color: 0x3b4856,
    roughness: 0.28,
    metalness: 0.08,
  });
  const dryRockMat = new THREE.MeshStandardMaterial({
    color: 0x45505c,
    roughness: 0.82,
    metalness: 0.05,
  });
  disposables.push(barkMat, pineNeedleMat, oakCanopyMat, wetRockMat, dryRockMat);

  const swayTargets: Array<{ obj: THREE.Object3D; phase: number; amp: number }> = [];

  // Curated hero trees near sound landmarks + dense perimeter grove
  const heroOakCoords: Array<[number, number, number]> = [
    [3.8, -2.5, 1.18], // Hero Birds Canopy tree (matches Bird sound at Az +54°)
    [-3.7, -2.2, 1.08],
    [4.4, 3.8, 1.05],
    [-4.6, 2.9, 1.12],
    [0.8, 6.2, 1.0],
  ];
  heroOakCoords.forEach(([tx, tz, sc], idx) => {
    const oak = buildOakTree(barkMat, oakCanopyMat, sc, idx + 3);
    oak.position.set(tx, groundHeightAt(tx, tz) - 0.06, tz);
    group.add(oak);
    swayTargets.push({ obj: oak, phase: idx * 1.1, amp: 0.016 });
  });

  // Ring of multi-part conifers forming a natural forest enclosure
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2 + (hash2(i, 4.1) - 0.5) * 0.22;
    const rad = 5.4 + hash2(i, 8.7) * 6.8;
    const tx = Math.cos(angle) * rad;
    const tz = Math.sin(angle) * rad;
    if (distToRiver(tx, tz) < 1.95) continue;
    const sc = 0.85 + hash2(i, 12.4) * 0.72;
    const pine = buildPineTree(barkMat, pineNeedleMat, sc, i + 1);
    pine.position.set(tx, groundHeightAt(tx, tz) - 0.08, tz);
    group.add(pine);
    swayTargets.push({ obj: pine, phase: i * 0.73, amp: 0.02 });
  }

  // Wet riverbank stones + forest boulders
  for (let i = 0; i < 22; i++) {
    const t = (i + 0.4) / 22;
    const pt = riverCurve.getPointAt(t);
    const tangent = riverCurve.getTangentAt(t).setY(0).normalize();
    const perp = new THREE.Vector3(-tangent.z, 0, tangent.x);
    const side = i % 2 === 0 ? 1 : -1;
    const offset = side * (0.95 + hash2(i, 2.3) * 0.55);
    const rx = pt.x + perp.x * offset;
    const rz = pt.z + perp.z * offset;
    const radius = 0.16 + hash2(i, 9.2) * 0.24;
    const rock = buildBoulder(i % 3 === 0 ? dryRockMat : wetRockMat, radius, i + 5);
    rock.position.set(rx, groundHeightAt(rx, rz) + radius * 0.35, rz);
    rock.rotation.set(hash2(i, 1) * 1.2, hash2(i, 2) * 3.1, 0);
    group.add(rock);
  }

  // Luminous forest fireflies drifting softly above water & ferns
  const fireflyCount = 85;
  const fPos = new Float32Array(fireflyCount * 3);
  const fSeeds = new Float32Array(fireflyCount);
  for (let i = 0; i < fireflyCount; i++) {
    const ang = hash2(i, 15.1) * Math.PI * 2;
    const r = 1.6 + hash2(i, 16.2) * 7.5;
    const fx = Math.cos(ang) * r;
    const fz = Math.sin(ang) * r;
    fPos[i * 3] = fx;
    fPos[i * 3 + 1] = groundHeightAt(fx, fz) + 0.45 + hash2(i, 17.3) * 2.2;
    fPos[i * 3 + 2] = fz;
    fSeeds[i] = hash2(i, 18.4) * 6.28;
  }
  const fireflyGeom = new THREE.BufferGeometry();
  fireflyGeom.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
  const fireflyMat = new THREE.PointsMaterial({
    color: 0x6ee7b7,
    size: 0.085,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposables.push(fireflyGeom, fireflyMat);
  const fireflies = new THREE.Points(fireflyGeom, fireflyMat);
  group.add(fireflies);

  return {
    id: 'forest',
    group,
    fogColor: 0x071317,
    fogDensity: 0.032,
    update: (elapsed) => {
      riverMat.uniforms.uTime.value = elapsed;
      for (let i = 0; i < swayTargets.length; i++) {
        const s = swayTargets[i];
        s.obj.rotation.z = Math.sin(elapsed * 0.9 + s.phase) * s.amp;
      }
      const attr = fireflyGeom.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < fireflyCount; i++) {
        const baseY = attr.getY(i);
        attr.setY(i, baseY + Math.sin(elapsed * 1.8 + fSeeds[i]) * 0.0022);
      }
      attr.needsUpdate = true;
    },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

// ---------- 2. COASTAL OCEAN & CLIFF SCENE ----------
function buildOceanEnvironment(): ProceduralEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const waterGeom = new THREE.PlaneGeometry(36, 36, 72, 72);
  waterGeom.rotateX(-Math.PI / 2);
  const oceanMat = createWaterShaderMaterial({
    deepColor: 0x041d2e,
    shallowColor: 0x0ea5e9,
    skyColor: 0x16324f,
    sunColor: 0xbae6fd,
    flowSpeed: 0.7,
    foamStrength: 1.0,
    waveAmp: 0.095,
    opacity: 0.95,
  });
  disposables.push(waterGeom, oceanMat);
  const oceanMesh = new THREE.Mesh(waterGeom, oceanMat);
  oceanMesh.position.y = -0.18;
  group.add(oceanMesh);

  // Sculpted sandy/rocky listening island / cliff promontory
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x3b424d,
    roughness: 0.78,
    metalness: 0.08,
  });
  const sandMat = new THREE.MeshStandardMaterial({
    color: 0x4b463d,
    roughness: 0.92,
    metalness: 0.02,
  });
  disposables.push(rockMat, sandMat);

  const coveGeom = new THREE.CylinderGeometry(2.8, 4.4, 0.48, 32);
  disposables.push(coveGeom);
  const cove = new THREE.Mesh(coveGeom, sandMat);
  cove.position.set(0, -0.14, 1.4);
  cove.receiveShadow = true;
  group.add(cove);

  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 1.4 + 0.8;
    const rad = 3.2 + hash2(i, 4.5) * 3.8;
    const r = 0.3 + hash2(i, 2.2) * 0.65;
    const b = buildBoulder(rockMat, r, i + 20);
    b.position.set(Math.cos(ang) * rad, -0.05 + r * 0.3, Math.sin(ang) * rad + 0.6);
    group.add(b);
  }

  return {
    id: 'ocean',
    group,
    fogColor: 0x07121b,
    fogDensity: 0.03,
    update: (elapsed) => {
      oceanMat.uniforms.uTime.value = elapsed;
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

// ---------- 3. RAINY NIGHT & REFLECTIVE ASPHALT SCENE ----------
function buildRainEnvironment(): ProceduralEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const streetGeom = new THREE.PlaneGeometry(34, 34, 32, 32);
  streetGeom.rotateX(-Math.PI / 2);
  const puddleMat = createWaterShaderMaterial({
    deepColor: 0x090d16,
    shallowColor: 0x1e293b,
    skyColor: 0x1e1b4b,
    sunColor: 0x38bdf8,
    flowSpeed: 0.35,
    foamStrength: 0.25,
    waveAmp: 0.008,
    opacity: 0.92,
  });
  disposables.push(streetGeom, puddleMat);
  const street = new THREE.Mesh(streetGeom, puddleMat);
  street.position.y = -0.02;
  group.add(street);

  const postMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.3 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.6,
  });
  disposables.push(postMat, bulbMat);

  const lampSpots: Array<[number, number]> = [
    [-4.2, -3.5],
    [4.4, -3.5],
    [-4.2, 4.2],
    [4.4, 4.2],
  ];
  lampSpots.forEach(([lx, lz]) => {
    const lamp = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 3.6, 12), postMat);
    pole.position.y = 1.8;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.75, 8), postMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(lx > 0 ? -0.35 : 0.35, 3.55, 0);
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), bulbMat);
    lantern.position.set(lx > 0 ? -0.7 : 0.7, 3.48, 0);
    lamp.add(pole, arm, lantern);
    lamp.position.set(lx, 0, lz);
    group.add(lamp);
  });

  // 3D Falling rain streaks
  const dropCount = 320;
  const rainPos = new Float32Array(dropCount * 6);
  for (let i = 0; i < dropCount; i++) {
    const rx = (hash2(i, 1.1) - 0.5) * 18;
    const ry = hash2(i, 2.2) * 8;
    const rz = (hash2(i, 3.3) - 0.5) * 18;
    rainPos[i * 6] = rx;
    rainPos[i * 6 + 1] = ry;
    rainPos[i * 6 + 2] = rz;
    rainPos[i * 6 + 3] = rx - 0.05;
    rainPos[i * 6 + 4] = ry - 0.38;
    rainPos[i * 6 + 5] = rz;
  }
  const rainGeom = new THREE.BufferGeometry();
  rainGeom.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.32,
  });
  disposables.push(rainGeom, rainMat);
  const rainLines = new THREE.LineSegments(rainGeom, rainMat);
  group.add(rainLines);

  return {
    id: 'rain',
    group,
    fogColor: 0x080b14,
    fogDensity: 0.04,
    update: (elapsed, dt) => {
      puddleMat.uniforms.uTime.value = elapsed;
      const attr = rainGeom.attributes.position as THREE.BufferAttribute;
      const fall = dt * 11.5;
      for (let i = 0; i < dropCount; i++) {
        let y0 = attr.getY(i * 2) - fall;
        if (y0 < 0.2) y0 += 8.0;
        attr.setY(i * 2, y0);
        attr.setY(i * 2 + 1, y0 - 0.38);
      }
      attr.needsUpdate = true;
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

// ---------- 4. CRYSTAL CAVE & SUBTERRANEAN POOL SCENE ----------
function buildCaveEnvironment(): ProceduralEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const poolGeom = new THREE.CircleGeometry(14, 64);
  poolGeom.rotateX(-Math.PI / 2);
  const poolMat = createWaterShaderMaterial({
    deepColor: 0x070a1c,
    shallowColor: 0x3b2f7d,
    skyColor: 0x1e1b4b,
    sunColor: 0xc084fc,
    flowSpeed: 0.25,
    foamStrength: 0.3,
    waveAmp: 0.012,
    opacity: 0.94,
  });
  disposables.push(poolGeom, poolMat);
  const pool = new THREE.Mesh(poolGeom, poolMat);
  pool.position.y = -0.1;
  group.add(pool);

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x1f222e,
    roughness: 0.85,
    metalness: 0.12,
  });
  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: 0xa78bfa,
    emissive: 0x7c3aed,
    emissiveIntensity: 0.65,
    roughness: 0.16,
    metalness: 0.15,
    clearcoat: 1.0,
  });
  disposables.push(rockMat, crystalMat);

  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2;
    const rad = 4.2 + hash2(i, 6.2) * 4.5;
    const cx = Math.cos(ang) * rad;
    const cz = Math.sin(ang) * rad;
    const rock = buildBoulder(rockMat, 0.7 + hash2(i, 1.8) * 0.8, i + 40);
    rock.position.set(cx, 0.15, cz);
    group.add(rock);

    if (i % 2 === 0) {
      const cluster = new THREE.Group();
      for (let k = 0; k < 3; k++) {
        const h = 0.65 + k * 0.35;
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.11 - k * 0.015, h, 5), crystalMat);
        spire.position.set((k - 1) * 0.16, h * 0.45, (k % 2) * 0.12);
        spire.rotation.set((k - 1) * 0.25, k * 0.8, (k - 1) * 0.18);
        cluster.add(spire);
      }
      cluster.position.set(cx * 0.88, 0.1, cz * 0.88);
      group.add(cluster);
    }
  }

  return {
    id: 'cave',
    group,
    fogColor: 0x070812,
    fogDensity: 0.044,
    update: (elapsed) => {
      poolMat.uniforms.uTime.value = elapsed;
    },
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

// ---------- Factory ----------

// ---------------------------------------------------------------------------
// Clean "blank stage" environment: flat background, grid floor, no scenery.
// The owner asked for a plain backdrop with a grid ground and no editorial
// diorama, so every environment id resolves to this shared stage.
// ---------------------------------------------------------------------------
function buildBlankGridStage(id: SceneEnvironmentId): ProceduralEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const grid = new THREE.GridHelper(40, 40, 0x2a3340, 0x161d26);
  grid.position.y = 0;
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.75;
  disposables.push(grid.geometry, grid.material as THREE.Material);
  group.add(grid);

  const fineGrid = new THREE.GridHelper(40, 200, 0x151c24, 0x151c24);
  fineGrid.position.y = -0.002;
  (fineGrid.material as THREE.Material).transparent = true;
  (fineGrid.material as THREE.Material).opacity = 0.28;
  disposables.push(fineGrid.geometry, fineGrid.material as THREE.Material);
  group.add(fineGrid);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ color: 0x0a0f16, roughness: 0.94, metalness: 0.04 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.004;
  ground.receiveShadow = true;
  disposables.push(ground.geometry, ground.material);
  group.add(ground);

  return {
    id,
    group,
    fogColor: 0x090d13,
    // 0 disables atmospheric fog so the backdrop stays a flat blank surface.
    fogDensity: 0,
    update: () => {},
    dispose: () => {
      for (const item of disposables) item.dispose();
      group.clear();
    },
  };
}

export function createSceneEnvironment(
  id: SceneEnvironmentId,
  maxAniso: number,
): ProceduralEnvironmentRig {
  // All environment slots render the same blank stage with a grid floor.
  // Scenery builders stay in this module for later, opt-in scenic modes.
  void maxAniso;
  return buildBlankGridStage(id);
}
