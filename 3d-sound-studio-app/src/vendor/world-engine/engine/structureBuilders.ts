import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type {
  CustomPartMaterial,
  CustomStructurePart,
  ModelAnimationConfig,
  ScatterConfig,
  TerrainConfig,
  WildlifeConfig,
  WorldStructure,
} from '../types/world';
import { fbm2D, ridgedFbm2D, sampleTerrainHeight, seededRandom } from './terrainMath';
import {
  createCustomPatternTexture,
  getPBRTextureSet,
  type PBRMaterialKind,
} from './proceduralTextures';

const _splinePos = new THREE.Vector3();
const _splineTan = new THREE.Vector3();

export interface AnimatedStructureHook {
  update: (elapsed: number, delta: number) => void;
}

function makePBRMaterial(
  renderer: THREE.WebGLRenderer,
  kind: PBRMaterialKind,
  color: string,
  roughness: number,
  metalness = 0.05,
  normalScale = 1.0,
  extras?: Partial<THREE.MeshStandardMaterialParameters>
): THREE.MeshStandardMaterial {
  const tex = getPBRTextureSet(renderer, kind);
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    map: tex.map ?? null,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: tex.roughnessMap ?? null,
    roughness,
    metalness,
    ...extras,
  });
}

function makeLitFacadeMaterial(
  renderer: THREE.WebGLRenderer,
  kind: 'skyscraper_glass' | 'urban_facade',
  tintColor: string,
  roughness: number,
  metalness: number,
  normalScale: number,
  emissiveIntensity = 0.85
): THREE.MeshPhysicalMaterial {
  const tex = getPBRTextureSet(renderer, kind);
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(tintColor),
    map: tex.map ?? null,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: tex.roughnessMap ?? null,
    emissiveMap: tex.emissiveMap ?? null,
    emissive: new THREE.Color('#fff2d6'),
    emissiveIntensity,
    roughness,
    metalness,
    clearcoat: kind === 'skyscraper_glass' ? 0.85 : 0.1,
    clearcoatRoughness: kind === 'skyscraper_glass' ? 0.08 : 0.4,
    reflectivity: kind === 'skyscraper_glass' ? 0.92 : 0.4,
  });
}

function applyPartMaterialOverrides(
  mat: THREE.Material,
  part: CustomStructurePart
): THREE.Material {
  if (mat instanceof THREE.MeshStandardMaterial) {
    if (typeof part.roughness === 'number' && Number.isFinite(part.roughness)) {
      mat.roughness = THREE.MathUtils.clamp(part.roughness, 0.02, 1.0);
    }
    if (typeof part.metalness === 'number' && Number.isFinite(part.metalness)) {
      mat.metalness = THREE.MathUtils.clamp(part.metalness, 0.0, 1.0);
    }
    if (typeof part.emissiveIntensity === 'number' && Number.isFinite(part.emissiveIntensity)) {
      const ei = THREE.MathUtils.clamp(part.emissiveIntensity, 0, 5.0);
      if (ei > 0 && mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0) {
        mat.emissive.set(part.color || '#ffffff');
      }
      mat.emissiveIntensity = ei;
    }
  }
  if (typeof part.opacity === 'number' && Number.isFinite(part.opacity) && part.opacity < 0.99) {
    mat.transparent = true;
    mat.opacity = THREE.MathUtils.clamp(part.opacity, 0.08, 0.99);
  }
  return mat;
}

function buildCustomPartMaterial(
  renderer: THREE.WebGLRenderer,
  part: CustomStructurePart
): THREE.Material {
  const matKind = part.material;
  const safeColor = part.color || '#8c857b';
  let mat: THREE.Material;
  if (matKind === 'emissive_glow') {
    mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(safeColor),
      emissive: new THREE.Color(safeColor),
      emissiveIntensity: 1.85,
      roughness: 0.2,
    });
  } else if (matKind === 'water_glass') {
    mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(safeColor),
      roughness: 0.06,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.52,
      transparent: true,
      opacity: 0.64,
    });
  } else if (matKind === 'skyscraper_glass' || matKind === 'urban_facade') {
    mat = makeLitFacadeMaterial(
      renderer,
      matKind,
      safeColor,
      matKind === 'skyscraper_glass' ? 0.14 : 0.74,
      matKind === 'skyscraper_glass' ? 0.24 : 0.06,
      1.25,
      0.95
    );
  } else if (matKind === 'iron_lattice' || matKind === 'weathered_bronze') {
    const tex = getPBRTextureSet(renderer, matKind);
    mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(safeColor),
      map: tex.map ?? null,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: tex.roughnessMap ?? null,
      roughness: matKind === 'iron_lattice' ? 0.34 : 0.28,
      metalness: matKind === 'iron_lattice' ? 0.8 : 0.84,
      anisotropy: 0.68,
      anisotropyRotation: Math.PI / 4,
      clearcoat: matKind === 'weathered_bronze' ? 0.16 : 0.05,
    });
  } else if (matKind === 'woven_fabric') {
    const tex = getPBRTextureSet(renderer, matKind);
    mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(safeColor),
      map: tex.map ?? null,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: tex.roughnessMap ?? null,
      roughness: 0.88,
      metalness: 0.01,
      sheen: 0.82,
      sheenRoughness: 0.68,
      sheenColor: new THREE.Color(safeColor).lerp(new THREE.Color('#ffffff'), 0.35),
      side: THREE.DoubleSide,
    });
  } else if (matKind === 'snow_drift') {
    const tex = getPBRTextureSet(renderer, matKind);
    mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(safeColor),
      map: tex.map ?? null,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: tex.roughnessMap ?? null,
      roughness: 0.62,
      metalness: 0.02,
      clearcoat: 0.26,
      clearcoatRoughness: 0.38,
    });
  } else if (matKind === 'slate_roof') {
    mat = makePBRMaterial(renderer, matKind, safeColor, 0.58, 0.22, 1.25);
  } else if (matKind === 'foliage_organic') {
    mat = makePBRMaterial(renderer, matKind, safeColor, 0.82, 0.02, 1.2, {
      side: THREE.DoubleSide,
    });
  } else {
    mat = makePBRMaterial(renderer, matKind as PBRMaterialKind, safeColor, 0.86, 0.04, 1.35);
  }
  if (part.customTexture && mat instanceof THREE.MeshStandardMaterial) {
    const ct = createCustomPatternTexture(renderer, part.customTexture);
    mat.map = ct.map;
    mat.color.set('#ffffff');
    if (ct.emissiveMap || part.customTexture.emissive) {
      mat.emissiveMap = ct.emissiveMap ?? ct.map;
      mat.emissive.set('#ffffff');
      if (typeof part.emissiveIntensity !== 'number') {
        mat.emissiveIntensity = 1.45;
      }
    }
  }
  return applyPartMaterialOverrides(mat, part);
}

function scaleGeometryUVs(geo: THREE.BufferGeometry, uScale: number, vScale: number): void {
  const uv = geo.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  }
  uv.needsUpdate = true;
}

function createNormalizedBoxMeshGeo(
  bx: number,
  by: number,
  bz: number,
  bw: number,
  bh: number,
  bd: number
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(bw, bh, bd);
  g.translate(bx, by, bz);
  return g;
}

function buildCustomPartGeometry(part: CustomStructurePart, seedOffset = 1): THREE.BufferGeometry {
  const w = Math.max(0.06, Math.min(26, Number(part.w) || 1));
  const h = Math.max(0.06, Math.min(36, Number(part.h) || 1));
  const d = Math.max(0.06, Math.min(26, Number(part.d) || 1));
  const taper =
    typeof part.taperTop === 'number' && Number.isFinite(part.taperTop)
      ? THREE.MathUtils.clamp(part.taperTop, 0.08, 2.0)
      : null;
  const uvScaleU = THREE.MathUtils.clamp(Math.max(w, d) / 3.2, 0.45, 4.5);
  const uvScaleV = THREE.MathUtils.clamp(h / 3.2, 0.45, 4.5);

  let geo: THREE.BufferGeometry;
  switch (part.shape) {
    case 'beveled_box': {
      const bevel = Math.min(0.06, Math.min(w, h, d) * 0.08);
      const s = new THREE.Shape();
      const hw = Math.max(0.05, 0.5 - bevel);
      const hh = Math.max(0.05, 0.5 - bevel);
      s.moveTo(-hw, -hh);
      s.lineTo(hw, -hh);
      s.lineTo(hw, hh);
      s.lineTo(-hw, hh);
      s.closePath();
      geo = new THREE.ExtrudeGeometry(s, {
        depth: Math.max(0.1, 1 - bevel * 2),
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: bevel,
        bevelThickness: bevel,
      });
      geo.center();
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU * 0.5, uvScaleV * 0.5);
      break;
    }
    case 'cylinder': {
      const topR = taper !== null ? 0.5 * taper : 0.5;
      geo = new THREE.CylinderGeometry(topR, 0.5, 1, 24);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'tapered_cylinder': {
      const topR = taper !== null ? 0.5 * taper : 0.32;
      geo = new THREE.CylinderGeometry(topR, 0.5, 1, 24);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'octagonal_prism': {
      const topR = taper !== null ? 0.5 * taper : 0.5;
      geo = new THREE.CylinderGeometry(topR, 0.5, 1, 8);
      geo.rotateY(Math.PI / 8);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'cone': {
      geo = new THREE.ConeGeometry(0.5, 1, 24);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'sphere': {
      geo = new THREE.SphereGeometry(0.5, 24, 18);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'dome': {
      geo = new THREE.SphereGeometry(0.5, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      geo.scale(w, h * 2, d);
      geo.translate(0, -h * 0.5, 0);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'onion_dome': {
      const pts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.38, 0.0),
        new THREE.Vector2(0.5, 0.25),
        new THREE.Vector2(0.46, 0.52),
        new THREE.Vector2(0.24, 0.78),
        new THREE.Vector2(0.06, 0.94),
        new THREE.Vector2(0.0, 1.0),
      ];
      geo = new THREE.LatheGeometry(pts, 28);
      geo.translate(0, -0.5, 0);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'lathe_spire': {
      const pts = [
        new THREE.Vector2(0.5, 0.0),
        new THREE.Vector2(0.36, 0.22),
        new THREE.Vector2(0.22, 0.5),
        new THREE.Vector2(0.11, 0.78),
        new THREE.Vector2(0.03, 0.98),
        new THREE.Vector2(0.0, 1.0),
      ];
      geo = new THREE.LatheGeometry(pts, 20);
      geo.translate(0, -0.5, 0);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'gable_roof': {
      const s = new THREE.Shape();
      s.moveTo(-0.5, -0.5);
      s.lineTo(0.5, -0.5);
      s.lineTo(0, 0.5);
      s.closePath();
      geo = new THREE.ExtrudeGeometry(s, {
        depth: 1,
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: 0.018,
        bevelThickness: 0.018,
      });
      geo.center();
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU * 0.5, uvScaleV * 0.5);
      break;
    }
    case 'curved_tube': {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.5, -0.45, 0),
        new THREE.Vector3(-0.22, 0.35, 0),
        new THREE.Vector3(0.22, 0.35, 0),
        new THREE.Vector3(0.5, -0.45, 0),
      ]);
      const thickness = THREE.MathUtils.clamp(Math.min(w, d) * 0.14, 0.04, 0.22);
      geo = new THREE.TubeGeometry(curve, 24, thickness, 10, false);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'organic_rock': {
      geo = createDisplacedBoulderGeometry(0.5, 2, seedOffset * 17 + Math.round(w * 7 + h * 13), 0.92);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'staircase': {
      const steps = Math.max(4, Math.min(12, Math.round(h * 3)));
      const stepParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < steps; i++) {
        const t = (i + 1) / steps;
        const sh = h * t;
        const sd = d / steps;
        const sz = -d * 0.5 + sd * (i + 0.5);
        stepParts.push(createNormalizedBoxMeshGeo(0, -h * 0.5 + sh * 0.5, sz, w, sh, sd + 0.01));
      }
      geo = mergeGeometries(stepParts, false) ?? new THREE.BoxGeometry(w, h, d);
      for (const g of stepParts) g.dispose();
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'ring_arcade': {
      const archShape = new THREE.Shape();
      archShape.moveTo(-0.5, 0);
      archShape.lineTo(0.5, 0);
      archShape.lineTo(0.5, 1);
      archShape.lineTo(-0.5, 1);
      archShape.closePath();
      const hole = new THREE.Path();
      hole.moveTo(-0.28, 0);
      hole.lineTo(-0.28, 0.48);
      hole.absarc(0, 0.48, 0.28, Math.PI, 0, true);
      hole.lineTo(0.28, 0);
      hole.closePath();
      archShape.holes.push(hole);
      const baseArch = new THREE.ExtrudeGeometry(archShape, {
        depth: 0.16,
        bevelEnabled: false,
      });
      baseArch.translate(0, -0.5, -0.08);
      const segs = 12;
      const rRing = Math.max(w, d) * 0.42;
      const segW = (Math.PI * 2 * rRing) / segs;
      const ringParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const g = baseArch.clone();
        g.scale(segW * 1.04, h, Math.max(0.4, Math.min(2.0, Math.min(w, d) * 0.16)));
        g.rotateY(a);
        g.translate(Math.sin(a) * rRing, 0, Math.cos(a) * rRing);
        ringParts.push(g);
      }
      baseArch.dispose();
      geo = mergeGeometries(ringParts, false) ?? new THREE.CylinderGeometry(w * 0.5, w * 0.5, h, 16);
      for (const g of ringParts) g.dispose();
      scaleGeometryUVs(geo, uvScaleU * 0.5, uvScaleV * 0.5);
      break;
    }
    case 'torus': {
      geo = new THREE.TorusGeometry(0.42, 0.08, 14, 36);
      geo.scale(w, h, d);
      break;
    }
    case 'arch': {
      const s = new THREE.Shape();
      s.moveTo(-0.5, 0);
      s.lineTo(0.5, 0);
      s.lineTo(0.5, 1);
      s.lineTo(-0.5, 1);
      s.closePath();
      const hole = new THREE.Path();
      hole.moveTo(-0.26, 0);
      hole.lineTo(-0.26, 0.45);
      hole.absarc(0, 0.45, 0.26, Math.PI, 0, true);
      hole.lineTo(0.26, 0);
      hole.closePath();
      s.holes.push(hole);
      geo = new THREE.ExtrudeGeometry(s, {
        depth: 1,
        bevelEnabled: true,
        bevelSize: 0.02,
        bevelThickness: 0.02,
      });
      geo.translate(0, -0.5, -0.5);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU * 0.4, uvScaleV * 0.4);
      break;
    }
    case 'wedge': {
      const s = new THREE.Shape();
      s.moveTo(-0.5, -0.5);
      s.lineTo(0.5, -0.5);
      s.lineTo(-0.5, 0.5);
      s.closePath();
      geo = new THREE.ExtrudeGeometry(s, {
        depth: 1,
        bevelEnabled: false,
      });
      geo.translate(0, 0, -0.5);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU * 0.4, uvScaleV * 0.4);
      break;
    }
    case 'capsule': {
      geo = new THREE.CapsuleGeometry(0.28, 0.44, 8, 16);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'custom_lathe': {
      const rawPts = Array.isArray(part.lathePoints) && part.lathePoints.length >= 3
        ? part.lathePoints
        : [
            [0.0, 0.0],
            [0.44, 0.12],
            [0.24, 0.48],
            [0.48, 0.82],
            [0.14, 0.96],
            [0.0, 1.0],
          ];
      let maxR = 0;
      let minY = Infinity;
      let maxY = -Infinity;
      const vecPts = rawPts.map(([r, y]) => {
        const rr = THREE.MathUtils.clamp(Number(r) || 0, 0, 5);
        const yy = THREE.MathUtils.clamp(Number(y) || 0, -5, 5);
        if (rr > maxR) maxR = rr;
        if (yy < minY) minY = yy;
        if (yy > maxY) maxY = yy;
        return new THREE.Vector2(rr, yy);
      });
      const rScale = maxR > 0.55 ? 0.5 / maxR : 1;
      const spanY = Math.max(0.05, maxY - minY);
      const yNormScale = spanY > 1.1 ? 1 / spanY : 1;
      const yMid = (minY + maxY) * 0.5;
      const normPts = vecPts.map(
        (v) => new THREE.Vector2(v.x * rScale, (v.y - yMid) * yNormScale)
      );
      geo = new THREE.LatheGeometry(normPts, 32);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'custom_extrude': {
      const rawPts = Array.isArray(part.shapePoints) && part.shapePoints.length >= 3
        ? part.shapePoints
        : [
            [-0.5, -0.3],
            [0.0, -0.5],
            [0.5, -0.2],
            [0.25, 0.5],
            [-0.35, 0.4],
          ];
      let maxAbs = 0.5;
      for (const [px, py] of rawPts) {
        maxAbs = Math.max(maxAbs, Math.abs(Number(px) || 0), Math.abs(Number(py) || 0));
      }
      const normScale = maxAbs > 0.65 ? 0.5 / maxAbs : 1;
      const s = new THREE.Shape();
      rawPts.forEach(([px, py], idx) => {
        const nx = THREE.MathUtils.clamp((Number(px) || 0) * normScale, -0.55, 0.55);
        const ny = THREE.MathUtils.clamp((Number(py) || 0) * normScale, -0.55, 0.55);
        if (idx === 0) s.moveTo(nx, ny);
        else s.lineTo(nx, ny);
      });
      s.closePath();
      geo = new THREE.ExtrudeGeometry(s, {
        depth: 0.9,
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: 0.028,
        bevelThickness: 0.028,
      });
      geo.center();
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU * 0.5, uvScaleV * 0.5);
      break;
    }
    case 'custom_tube': {
      const rawPts = Array.isArray(part.curvePoints) && part.curvePoints.length >= 2
        ? part.curvePoints
        : [
            [-0.5, -0.3, 0],
            [-0.15, 0.35, 0.25],
            [0.2, -0.2, -0.25],
            [0.5, 0.4, 0],
          ];
      const curvePts = rawPts.map(
        ([cx, cy, cz]) =>
          new THREE.Vector3(
            THREE.MathUtils.clamp(Number(cx) || 0, -10, 10),
            THREE.MathUtils.clamp(Number(cy) || 0, -10, 10),
            THREE.MathUtils.clamp(Number(cz) || 0, -10, 10)
          )
      );
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const tubeR = THREE.MathUtils.clamp(Number(part.tubeRadius) || 0.08, 0.015, 0.45);
      geo = new THREE.TubeGeometry(curve, Math.max(24, curvePts.length * 8), tubeR, 12, false);
      geo.scale(w, h, d);
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
    case 'custom_mesh': {
      const rawVerts =
        Array.isArray(part.vertices) && part.vertices.length >= 3
          ? part.vertices.slice(0, 400)
          : [
              [0, 0.5, 0],
              [-0.45, 0, 0.45],
              [0.45, 0, 0.45],
              [0.45, 0, -0.45],
              [-0.45, 0, -0.45],
              [0, -0.5, 0],
            ];
      const rawFaces =
        Array.isArray(part.faces) && part.faces.length >= 1
          ? part.faces.slice(0, 600)
          : [
              [0, 1, 2],
              [0, 2, 3],
              [0, 3, 4],
              [0, 4, 1],
              [5, 2, 1],
              [5, 3, 2],
              [5, 4, 3],
              [5, 1, 4],
            ];

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let maxAbs = 0;

      const cleanVerts = rawVerts.map((v) => {
        const vx = THREE.MathUtils.clamp(Number(v[0]) || 0, -10, 10);
        const vy = THREE.MathUtils.clamp(Number(v[1]) || 0, -10, 10);
        const vz = THREE.MathUtils.clamp(Number(v[2]) || 0, -10, 10);
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
        if (vz < minZ) minZ = vz;
        if (vz > maxZ) maxZ = vz;
        maxAbs = Math.max(maxAbs, Math.abs(vx), Math.abs(vy), Math.abs(vz));
        return [vx, vy, vz] as [number, number, number];
      });

      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const spanX = Math.max(0.001, maxX - minX);
      const spanY = Math.max(0.001, maxY - minY);
      const spanZ = Math.max(0.001, maxZ - minZ);
      const normSpan = Math.max(spanX, spanY, spanZ);
      const needsNorm = maxAbs > 0.65;

      const positions = new Float32Array(cleanVerts.length * 3);
      const uvs = new Float32Array(cleanVerts.length * 2);
      for (let i = 0; i < cleanVerts.length; i++) {
        const [vx, vy, vz] = cleanVerts[i];
        const nx = needsNorm ? (vx - cx) / normSpan : vx;
        const ny = needsNorm ? (vy - cy) / normSpan : vy;
        const nz = needsNorm ? (vz - cz) / normSpan : vz;
        positions[i * 3] = nx;
        positions[i * 3 + 1] = ny;
        positions[i * 3 + 2] = nz;
        uvs[i * 2] = 0.5 + (nx + nz * 0.35);
        uvs[i * 2 + 1] = 0.5 + ny;
      }

      const indices: number[] = [];
      const vertCount = cleanVerts.length;
      for (const face of rawFaces) {
        if (!Array.isArray(face) || face.length < 3) continue;
        const a = Math.round(Number(face[0]));
        if (a < 0 || a >= vertCount) continue;
        for (let k = 1; k + 1 < face.length; k++) {
          const b = Math.round(Number(face[k]));
          const c = Math.round(Number(face[k + 1]));
          if (b >= 0 && b < vertCount && c >= 0 && c < vertCount && a !== b && b !== c && a !== c) {
            indices.push(a, b, c);
          }
        }
      }

      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      if (indices.length >= 3) {
        geo.setIndex(indices);
      }
      geo.scale(w, h, d);
      if (part.smoothNormals === false) {
        const flat = geo.toNonIndexed();
        geo.dispose();
        geo = flat;
      }
      break;
    }
    case 'box':
    default: {
      if (taper !== null && Math.abs(taper - 1) > 0.02) {
        geo = new THREE.CylinderGeometry(0.7071 * taper, 0.7071, 1, 4);
        geo.rotateY(Math.PI / 4);
        geo.scale(w, h, d);
      } else {
        geo = new THREE.BoxGeometry(w, h, d);
      }
      scaleGeometryUVs(geo, uvScaleU, uvScaleV);
      break;
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function attachAnimationHook(
  target: THREE.Object3D,
  anim: ModelAnimationConfig,
  animatedHooks: AnimatedStructureHook[],
  seed: number,
  opts?: {
    materials?: THREE.Material[];
    terrain?: TerrainConfig;
    waterLevelY?: number | null;
    altitudeOffset?: number;
  }
): void {
  const axis = anim.axis === 'x' || anim.axis === 'z' ? anim.axis : 'y';
  const speed = THREE.MathUtils.clamp(
    typeof anim.speed === 'number' && Number.isFinite(anim.speed) ? anim.speed : 1.0,
    -12,
    12
  );
  const amp = THREE.MathUtils.clamp(
    typeof anim.amplitude === 'number' && Number.isFinite(anim.amplitude) ? anim.amplitude : 0.4,
    0,
    90
  );
  const phase = typeof anim.phase === 'number' && Number.isFinite(anim.phase) ? anim.phase : seed * 0.37;
  const radius = THREE.MathUtils.clamp(
    typeof anim.radius === 'number' && Number.isFinite(anim.radius) ? anim.radius : 8,
    0.2,
    45
  );
  const altOffset = THREE.MathUtils.clamp(
    typeof anim.altitudeOffset === 'number' && Number.isFinite(anim.altitudeOffset)
      ? anim.altitudeOffset
      : (opts?.altitudeOffset ?? 0),
    -4,
    28
  );

  const baseX = target.position.x;
  const baseY = target.position.y;
  const baseZ = target.position.z;
  const baseRx = target.rotation.x;
  const baseRy = target.rotation.y;
  const baseRz = target.rotation.z;

  if (anim.type === 'spin') {
    animatedHooks.push({
      update: (elapsed: number) => {
        const val = elapsed * speed + phase;
        if (axis === 'x') target.rotation.x = baseRx + val;
        else if (axis === 'z') target.rotation.z = baseRz + val;
        else target.rotation.y = baseRy + val;
      },
    });
    return;
  }

  if (anim.type === 'pendulum' || anim.type === 'wing_flap') {
    const radAmp = THREE.MathUtils.degToRad(Math.min(85, Math.max(2, amp > 1.5 ? amp : 22)));
    const effSpeed = anim.type === 'wing_flap' && Math.abs(speed) < 1.5 ? 5.5 : speed;
    animatedHooks.push({
      update: (elapsed: number) => {
        const val = Math.sin(elapsed * effSpeed + phase) * radAmp;
        if (axis === 'x') target.rotation.x = baseRx + val;
        else if (axis === 'z') target.rotation.z = baseRz + val;
        else target.rotation.y = baseRy + val;
      },
    });
    return;
  }

  if (anim.type === 'sway') {
    const radAmp = THREE.MathUtils.degToRad(Math.min(35, amp > 1.5 ? amp : 5));
    animatedHooks.push({
      update: (elapsed: number) => {
        target.rotation.z = baseRz + Math.sin(elapsed * speed + phase) * radAmp;
        target.rotation.x = baseRx + Math.cos(elapsed * speed * 0.78 + phase) * radAmp * 0.65;
      },
    });
    return;
  }

  if (anim.type === 'bob') {
    const ampM = Math.min(6, amp);
    animatedHooks.push({
      update: (elapsed: number) => {
        target.position.y = baseY + Math.sin(elapsed * speed + phase) * ampM;
      },
    });
    return;
  }

  if (anim.type === 'orbit' || anim.type === 'patrol_circle') {
    const isPatrol = anim.type === 'patrol_circle';
    const ampM = Math.min(4, amp);
    const terrain = opts?.terrain;
    const waterY = opts?.waterLevelY ?? null;
    animatedHooks.push({
      update: (elapsed: number) => {
        const a = elapsed * speed + phase;
        const nx = baseX + Math.cos(a) * radius;
        const nz = baseZ + Math.sin(a) * radius;
        let ny = baseY + Math.sin(elapsed * 1.45 + phase) * ampM * 0.45;
        if (terrain) {
          const gY = sampleTerrainHeight(nx, nz, terrain);
          const floorY = waterY !== null ? Math.max(gY, waterY) : gY;
          ny = floorY + altOffset + Math.sin(elapsed * 1.45 + phase) * ampM * 0.45;
        }
        target.position.set(nx, ny, nz);
        if (isPatrol) {
          // Tangent angle along counter-clockwise/clockwise circle so planes/creatures face forward
          const dx = -Math.sin(a) * speed;
          const dz = Math.cos(a) * speed;
          target.rotation.y = Math.atan2(dx, dz);
          target.rotation.z = (speed >= 0 ? 1 : -1) * 0.14;
        }
      },
    });
    return;
  }

  if (anim.type === 'pulse_glow' && opts?.materials && opts.materials.length > 0) {
    const mats = opts.materials;
    const baseIntensities = mats.map((m) =>
      m instanceof THREE.MeshStandardMaterial ? m.emissiveIntensity : 1.0
    );
    const pulseDepth = THREE.MathUtils.clamp(amp, 0.2, 2.5);
    animatedHooks.push({
      update: (elapsed: number) => {
        const f = 0.5 + 0.5 * Math.sin(elapsed * speed * 2.2 + phase);
        for (let i = 0; i < mats.length; i++) {
          const m = mats[i];
          if (m instanceof THREE.MeshStandardMaterial) {
            if (m.emissive.r === 0 && m.emissive.g === 0 && m.emissive.b === 0) {
              m.emissive.copy(m.color);
            }
            m.emissiveIntensity = Math.max(0.15, baseIntensities[i] * (0.45 + f * pulseDepth * 1.6));
          }
        }
      },
    });
    return;
  }

  if (anim.type === 'spline_path') {
    const rawPts =
      Array.isArray(anim.pathPoints) && anim.pathPoints.length >= 2
        ? anim.pathPoints
        : [
            [-12, 6, 0],
            [0, 8, 12],
            [12, 6, 0],
            [0, 8, -12],
          ];
    const closed = anim.closed !== false;
    const faceTangent = anim.faceTangent !== false;
    const terrainFollow = anim.terrainFollow === true;
    const curvePts = rawPts.map(
      ([px, py, pz]) =>
        new THREE.Vector3(
          THREE.MathUtils.clamp(Number(px) || 0, -55, 55),
          THREE.MathUtils.clamp(Number(py) || 0, -10, 45),
          THREE.MathUtils.clamp(Number(pz) || 0, -55, 55)
        )
    );
    const curve = new THREE.CatmullRomCurve3(curvePts, closed, 'catmullrom', 0.5);
    const duration = THREE.MathUtils.clamp(
      typeof anim.duration === 'number' && Number.isFinite(anim.duration)
        ? anim.duration
        : 22 / Math.max(0.2, Math.abs(speed)),
      2,
      120
    );
    const terrain = opts?.terrain;
    const waterY = opts?.waterLevelY ?? null;

    animatedHooks.push({
      update: (elapsed: number) => {
        const rawT = ((elapsed + phase) / duration) % 1;
        const normT = rawT < 0 ? rawT + 1 : rawT;
        const u = closed ? normT : 1 - Math.abs(normT * 2 - 1);

        curve.getPointAt(u, _splinePos);
        const wx = baseX + _splinePos.x;
        const wz = baseZ + _splinePos.z;
        let wy = baseY + _splinePos.y;
        if (terrain && terrainFollow) {
          const gY = sampleTerrainHeight(wx, wz, terrain);
          const floorY = waterY !== null ? Math.max(gY, waterY) : gY;
          wy = floorY + altOffset + _splinePos.y;
        }
        target.position.set(wx, wy, wz);

        if (faceTangent) {
          curve.getTangentAt(u, _splineTan);
          if (!closed && normT > 0.5) {
            _splineTan.negate();
          }
          target.rotation.y = Math.atan2(_splineTan.x, _splineTan.z);
          target.rotation.x = -Math.asin(THREE.MathUtils.clamp(_splineTan.y, -0.6, 0.6)) * 0.55;
        }
      },
    });
    return;
  }

  if (anim.type === 'keyframes' && Array.isArray(anim.keyframes) && anim.keyframes.length >= 2) {
    const frames = [...anim.keyframes]
      .filter((k) => k && typeof k.t === 'number' && Number.isFinite(k.t))
      .sort((a, b) => a.t - b.t)
      .slice(0, 24)
      .map((k) => ({
        t: THREE.MathUtils.clamp(k.t, 0, 1),
        x: THREE.MathUtils.clamp(k.x ?? 0, -40, 40),
        y: THREE.MathUtils.clamp(k.y ?? 0, -40, 40),
        z: THREE.MathUtils.clamp(k.z ?? 0, -40, 40),
        rx: THREE.MathUtils.degToRad(THREE.MathUtils.clamp(k.rx ?? 0, -720, 720)),
        ry: THREE.MathUtils.degToRad(THREE.MathUtils.clamp(k.ry ?? 0, -720, 720)),
        rz: THREE.MathUtils.degToRad(THREE.MathUtils.clamp(k.rz ?? 0, -720, 720)),
        scale: THREE.MathUtils.clamp(k.scale ?? 1, 0.1, 4.0),
      }));
    if (frames.length < 2) return;

    const baseScale = target.scale.x || 1;
    const duration = THREE.MathUtils.clamp(
      typeof anim.duration === 'number' && Number.isFinite(anim.duration)
        ? anim.duration
        : 4 / Math.max(0.2, Math.abs(speed)),
      0.5,
      60
    );
    const easing = anim.easing ?? 'smooth';

    animatedHooks.push({
      update: (elapsed: number) => {
        const rawT = ((elapsed + phase) / duration) % 1;
        const u = rawT < 0 ? rawT + 1 : rawT;

        let idxA = 0;
        let idxB = frames.length - 1;
        for (let i = 0; i < frames.length - 1; i++) {
          if (u >= frames[i].t && u <= frames[i + 1].t) {
            idxA = i;
            idxB = i + 1;
            break;
          }
        }
        const fA = frames[idxA];
        const fB = frames[idxB];
        const span = Math.max(0.0001, fB.t - fA.t);
        const lin = THREE.MathUtils.clamp((u - fA.t) / span, 0, 1);

        let w = lin;
        if (easing === 'smooth') {
          w = lin * lin * (3 - 2 * lin);
        } else if (easing === 'bounce') {
          w = 1 - Math.abs(Math.cos(lin * Math.PI * 1.5)) * (1 - lin);
        }

        target.position.set(
          baseX + THREE.MathUtils.lerp(fA.x, fB.x, w),
          baseY + THREE.MathUtils.lerp(fA.y, fB.y, w),
          baseZ + THREE.MathUtils.lerp(fA.z, fB.z, w)
        );
        target.rotation.set(
          baseRx + THREE.MathUtils.lerp(fA.rx, fB.rx, w),
          baseRy + THREE.MathUtils.lerp(fA.ry, fB.ry, w),
          baseRz + THREE.MathUtils.lerp(fA.rz, fB.rz, w)
        );
        target.scale.setScalar(baseScale * THREE.MathUtils.lerp(fA.scale, fB.scale, w));
      },
    });
  }
}

function appendCustomPartLayer(
  renderer: THREE.WebGLRenderer,
  parentGroup: THREE.Group,
  parts: CustomStructurePart[],
  seed: number,
  animatedHooks: AnimatedStructureHook[],
  depth = 0,
  lightBudget: { remaining: number } = { remaining: 0 }
): void {
  if (depth > 2) return;
  const maxCount = depth === 0 ? 32 : 16;
  let partIdx = 0;
  for (const part of parts.slice(0, maxCount)) {
    partIdx++;
    const geo = buildCustomPartGeometry(part, seed + partIdx + depth * 97);
    const mat = buildCustomPartMaterial(renderer, part);

    const baseX = Number(part.x) || 0;
    const baseY = Number(part.y) || 0;
    const baseZ = Number(part.z) || 0;
    const rx = THREE.MathUtils.degToRad(Number(part.rx) || 0);
    const ry = THREE.MathUtils.degToRad(Number(part.ry) || 0);
    const rz = THREE.MathUtils.degToRad(Number(part.rz) || 0);

    const piv = Array.isArray(part.pivotOffset) ? part.pivotOffset : [0, 0, 0];
    const pivX = THREE.MathUtils.clamp(Number(piv[0]) || 0, -12, 12);
    const pivY = THREE.MathUtils.clamp(Number(piv[1]) || 0, -12, 12);
    const pivZ = THREE.MathUtils.clamp(Number(piv[2]) || 0, -12, 12);

    const radialCount = Math.min(32, Math.max(0, Math.round(Number(part.radialCount) || 0)));
    const arrayCount = Math.min(24, Math.max(0, Math.round(Number(part.arrayCount) || 0)));
    const twistRad = THREE.MathUtils.degToRad(Number(part.twistDeg) || 0);
    const scaleStep =
      typeof part.scaleStep === 'number' && Number.isFinite(part.scaleStep)
        ? THREE.MathUtils.clamp(part.scaleStep, 0.5, 1.35)
        : 1.0;

    const placements: Array<{
      px: number;
      py: number;
      pz: number;
      rx: number;
      ry: number;
      rz: number;
      scale: number;
    }> = [];

    if (radialCount >= 2) {
      const r = Number(part.radialRadius) || Math.hypot(baseX, baseZ) || 3.5;
      for (let i = 0; i < radialCount; i++) {
        const angle = (i / radialCount) * Math.PI * 2;
        placements.push({
          px: Math.sin(angle) * r,
          py: baseY,
          pz: Math.cos(angle) * r,
          rx,
          ry: ry + angle + twistRad * i,
          rz,
          scale: Math.pow(scaleStep, i),
        });
      }
    } else if (arrayCount >= 2) {
      const step = Array.isArray(part.arrayStep) ? part.arrayStep : [0, 0, 2];
      const sx = Number(step[0]) || 0;
      const sy = Number(step[1]) || 0;
      const sz = Number(step[2]) || 0;
      for (let i = 0; i < arrayCount; i++) {
        placements.push({
          px: baseX + sx * i,
          py: baseY + sy * i,
          pz: baseZ + sz * i,
          rx,
          ry: ry + twistRad * i,
          rz,
          scale: Math.pow(scaleStep, i),
        });
      }
    } else {
      placements.push({ px: baseX, py: baseY, pz: baseZ, rx, ry, rz, scale: 1.0 });
    }

    const finalPlacements = [...placements];
    if (part.mirrorX) {
      for (const p of placements) {
        if (Math.abs(p.px) > 0.05) {
          finalPlacements.push({ ...p, px: -p.px, ry: -p.ry, rz: -p.rz });
        }
      }
    }
    if (part.mirrorZ) {
      const snapshot = [...finalPlacements];
      for (const p of snapshot) {
        if (Math.abs(p.pz) > 0.05) {
          finalPlacements.push({ ...p, pz: -p.pz, rx: -p.rx, ry: -p.ry });
        }
      }
    }

    const isStoneOrWood =
      part.material === 'stone_masonry' ||
      part.material === 'granite_cliff' ||
      part.material === 'timber_log' ||
      part.material === 'foliage_organic';

    const hasChildren = Array.isArray(part.children) && part.children.length > 0;
    const needsPivotGroup = Boolean(part.animate || hasChildren);

    finalPlacements.forEach((pl, copyIdx) => {
      let meshMat = mat;
      if (isStoneOrWood && finalPlacements.length > 2 && copyIdx % 3 !== 0 && mat instanceof THREE.MeshStandardMaterial) {
        const varied = mat.clone();
        const deltaL = ((copyIdx % 5) - 2) * 0.018;
        varied.color.offsetHSL(0, 0, deltaL);
        meshMat = varied;
      }

      if (needsPivotGroup) {
        const pivotGroup = new THREE.Group();
        pivotGroup.position.set(pl.px + pivX, pl.py + pivY, pl.pz + pivZ);
        pivotGroup.rotation.set(pl.rx, pl.ry, pl.rz);
        if (Math.abs(pl.scale - 1.0) > 0.005) {
          pivotGroup.scale.setScalar(pl.scale);
        }

        const mesh = new THREE.Mesh(geo, meshMat);
        mesh.position.set(-pivX, -pivY, -pivZ);
        pivotGroup.add(mesh);

        if (hasChildren && part.children) {
          const childHolder = new THREE.Group();
          childHolder.position.set(-pivX, -pivY, -pivZ);
          appendCustomPartLayer(
            renderer,
            childHolder,
            part.children,
            seed + partIdx * 13 + copyIdx,
            animatedHooks,
            depth + 1,
            lightBudget
          );
          pivotGroup.add(childHolder);
        }

        if (part.light && copyIdx === 0 && lightBudget.remaining > 0) {
          const ptLight = new THREE.PointLight(
            part.light.color || part.color || '#fbbf24',
            THREE.MathUtils.clamp(part.light.intensity ?? 2.8, 0.2, 8.0),
            THREE.MathUtils.clamp(part.light.distance ?? 18, 2, 45),
            1.8
          );
          ptLight.position.set(-pivX, -pivY, -pivZ);
          pivotGroup.add(ptLight);
          lightBudget.remaining--;
        }

        if (part.animate) {
          attachAnimationHook(pivotGroup, part.animate, animatedHooks, seed + partIdx + copyIdx, {
            materials: [meshMat],
          });
        }
        parentGroup.add(pivotGroup);
      } else {
        const mesh = new THREE.Mesh(geo, meshMat);
        mesh.position.set(pl.px, pl.py, pl.pz);
        mesh.rotation.set(pl.rx, pl.ry, pl.rz);
        if (Math.abs(pl.scale - 1.0) > 0.005) {
          mesh.scale.setScalar(pl.scale);
        }
        parentGroup.add(mesh);

        if (part.light && copyIdx === 0 && lightBudget.remaining > 0) {
          const ptLight = new THREE.PointLight(
            part.light.color || part.color || '#fbbf24',
            THREE.MathUtils.clamp(part.light.intensity ?? 2.8, 0.2, 8.0),
            THREE.MathUtils.clamp(part.light.distance ?? 18, 2, 45),
            1.8
          );
          ptLight.position.set(pl.px, pl.py, pl.pz);
          parentGroup.add(ptLight);
          lightBudget.remaining--;
        }
      }
    });
  }
}

function assembleCustomParts(
  renderer: THREE.WebGLRenderer,
  group: THREE.Group,
  parts: CustomStructurePart[],
  seed: number,
  animatedHooks: AnimatedStructureHook[],
  skipAutoGround = false,
  isSoftwareGl = false
): void {
  const localRoot = new THREE.Group();
  const lightBudget = { remaining: isSoftwareGl ? 0 : 2 };
  appendCustomPartLayer(renderer, localRoot, parts, seed, animatedHooks, 0, lightBudget);

  // Auto-grounding: shift assembly vertically if its lowest bounding point floats or sinks deeply
  if (!skipAutoGround) {
    localRoot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(localRoot);
    if (Number.isFinite(box.min.y)) {
      if (box.min.y > 0.16 || box.min.y < -0.35) {
        localRoot.position.y -= box.min.y;
      }
    }
  }
  group.add(localRoot);
}

function createDisplacedBoulderGeometry(
  radius: number,
  detail: number,
  seed: number,
  squishY = 0.78
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = ridgedFbm2D(x * 0.8 + seed, z * 0.8 - seed, seed, 3);
    const f = fbm2D(y * 0.9 + seed, x * 0.7, seed + 13, 2);
    const disp = 0.72 + n * 0.44 + f * 0.14;
    pos.setXYZ(i, x * disp, y * disp * squishY, z * disp);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSculptedMountainGeometry(
  radius: number,
  height: number,
  seed: number,
  rockColorHex: string,
  snowColorHex: string
): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, height, 36, 20, false);
  geo.translate(0, height * 0.5, 0);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hRatio = THREE.MathUtils.clamp(y / height, 0, 1);

    if (y > 0.05) {
      const angle = Math.atan2(z, x);
      const ridge = ridgedFbm2D(x * 0.34 + seed, z * 0.34 - seed, seed, 4);
      const gullies = Math.sin(angle * 5 + ridge * 2.5) * 0.5 + 0.5;
      const radialScale = 0.78 + ridge * 0.48 + gullies * 0.18 * (1 - hRatio * 0.6);
      const yWarp = (ridge - 0.35) * height * 0.22 * (1 - Math.abs(hRatio - 0.55));
      pos.setXYZ(i, x * radialScale, Math.max(0, y + yWarp), z * radialScale);
    }
  }
  geo.computeVertexNormals();

  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const cRock = new THREE.Color(rockColorHex);
  const cRockDark = cRock.clone().multiplyScalar(0.55);
  const cSnow = new THREE.Color(snowColorHex);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const ny = norm.getY(i);
    const hRatio = THREE.MathUtils.clamp(py / height, 0, 1);
    const crevice = THREE.MathUtils.clamp(1 - ny, 0, 1);
    tmp.copy(cRock).lerp(cRockDark, crevice * 0.65);

    // Snow accumulates on ledges and upper elevations where slope isn't vertical cliff
    const snowMask =
      THREE.MathUtils.smoothstep(hRatio, 0.28, 0.62) *
      THREE.MathUtils.smoothstep(ny, 0.32, 0.72);
    tmp.lerp(cSnow, snowMask);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function createCurvedPalmFrondGeometry(length: number, width: number): THREE.BufferGeometry {
  const segs = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * length;
    const y = Math.sin(t * Math.PI * 0.72) * 0.48 - Math.pow(t, 2.2) * 1.15;
    const w = Math.sin(Math.pow(t, 0.7) * Math.PI) * width * (1 - t * 0.25);
    const droop = w * 0.22;

    // Left edge, center spine, right edge for realistic V-folded leaflet blade
    positions.push(-w, y - droop, z);
    positions.push(0, y + 0.04, z);
    positions.push(w, y - droop, z);

    uvs.push(0, t, 0.5, t, 1, t);

    if (i < segs) {
      const row = i * 3;
      const next = (i + 1) * 3;
      indices.push(row, next, row + 1, row + 1, next, next + 1);
      indices.push(row + 1, next + 1, row + 2, row + 2, next + 1, next + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createFlutedColumnGeometry(
  radiusTop: number,
  radiusBot: number,
  height: number
): THREE.BufferGeometry {
  const radialSegs = 32;
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBot, height, radialSegs, 4);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.05 && Math.abs(y) < height * 0.48) {
      const angle = Math.atan2(z, x);
      const flute = Math.cos(angle * 16) * 0.045;
      const scale = 1 + flute;
      pos.setX(i, x * scale);
      pos.setZ(i, z * scale);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function addShadowFlags(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

export function buildStructureGroup(
  renderer: THREE.WebGLRenderer,
  item: WorldStructure,
  terrain: TerrainConfig,
  waterLevelY: number | null,
  isSoftwareGl: boolean,
  animatedHooks: AnimatedStructureHook[],
  contactShadowTex?: THREE.Texture
): THREE.Group {
  const group = new THREE.Group();
  const seed = Math.round(Math.abs(item.x * 13 + item.z * 29)) + 7;
  const rand = seededRandom(seed);

  switch (item.archetype) {
    case 'pyramid': {
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor, 0.9, 0.03, 1.35);
      const darkStoneMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor, 0.94, 0.02, 1.5);
      const capMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor, 0.28, 0.85, 0.7);
      const sandCollarMat = makePBRMaterial(renderer, 'sand_ripples', terrain.baseColor, 0.94, 0.02, 0.9);

      // Stepped receding limestone courses (13 realistic stepped tiers instead of smooth cone)
      const tiers = 13;
      const baseW = 6.4;
      const tierH = 0.36;
      for (let t = 0; t < tiers; t++) {
        const ratio = 1 - t / tiers;
        const w = Math.max(0.7, baseW * ratio);
        const tierMesh = new THREE.Mesh(
          new THREE.BoxGeometry(w, tierH, w),
          t % 3 === 0 ? darkStoneMat : stoneMat
        );
        tierMesh.position.y = t * tierH + tierH * 0.5;
        tierMesh.rotation.y = (rand() - 0.5) * 0.012;
        group.add(tierMesh);
      }

      // Gilded / limestone pyramidion capstone
      const cap = new THREE.Mesh(
        new THREE.ConeGeometry(0.55, 0.68, 4),
        capMat
      );
      cap.position.y = tiers * tierH + 0.32;
      cap.rotation.y = Math.PI / 4;
      group.add(cap);

      // Entrance gallery masonry surround + shadow portal
      const portal = new THREE.Mesh(new THREE.BoxGeometry(1.35, 1.15, 0.9), darkStoneMat);
      portal.position.set(0, 0.62, baseW * 0.46);
      group.add(portal);
      const portalLintel = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.28, 1.05), stoneMat);
      portalLintel.position.set(0, 1.25, baseW * 0.46);
      group.add(portalLintel);
      const recess = new THREE.Mesh(
        new THREE.BoxGeometry(0.72, 0.85, 0.96),
        new THREE.MeshStandardMaterial({ color: '#0e0b08', roughness: 0.98 })
      );
      recess.position.set(0, 0.54, baseW * 0.465);
      group.add(recess);

      // Wind-blown sand drift apron around base
      const apron = new THREE.Mesh(new THREE.ConeGeometry(4.9, 0.55, 16), sandCollarMat);
      apron.position.y = 0.22;
      group.add(apron);
      break;
    }

    case 'sphinx_monolith': {
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor, 0.9, 0.03, 1.4);
      const trimMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor, 0.94, 0.02, 1.5);
      const goldMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor, 0.32, 0.78, 0.8);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.45, 6.0), trimMat);
      plinth.position.y = 0.225;
      group.add(plinth);
      // Stratified haunches & torso
      const haunch = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.35, 3.6), stoneMat);
      haunch.position.set(0, 1.1, -0.45);
      group.add(haunch);
      const chest = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.2, 1.65, 10), stoneMat);
      chest.position.set(0, 1.25, 1.15);
      group.add(chest);
      // Carved forepaws
      for (const sx of [-0.68, 0.68]) {
        const paw = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.42, 2.0), stoneMat);
        paw.position.set(sx, 0.64, 1.95);
        group.add(paw);
        const claw = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), trimMat);
        claw.scale.set(1, 0.7, 1.2);
        claw.position.set(sx, 0.6, 2.95);
        group.add(claw);
      }
      // Sculpted Nemes headdress & eroded face
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.68, 14, 12), stoneMat);
      head.scale.set(0.92, 1.12, 1.0);
      head.position.set(0, 2.55, 1.25);
      group.add(head);
      const nemesL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.35, 0.78), goldMat);
      nemesL.position.set(-0.62, 2.38, 1.05);
      nemesL.rotation.z = 0.16;
      group.add(nemesL);
      const nemesR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.35, 0.78), goldMat);
      nemesR.position.set(0.62, 2.38, 1.05);
      nemesR.rotation.z = -0.16;
      group.add(nemesR);
      const uraeus = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.4, 8), goldMat);
      uraeus.position.set(0, 3.12, 1.68);
      group.add(uraeus);
      break;
    }

    case 'obelisk': {
      const graniteMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor, 0.78, 0.06, 1.2);
      const baseMat = makePBRMaterial(renderer, 'granite_cliff', item.secondaryColor, 0.88, 0.04, 1.3);
      const tipMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor, 0.22, 0.88, 0.6);

      const step1 = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.5, 2.1), baseMat);
      step1.position.y = 0.25;
      group.add(step1);
      const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.95, 1.35), baseMat);
      pedestal.position.y = 0.95;
      group.add(pedestal);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 5.2, 4), graniteMat);
      shaft.position.y = 1.42 + 2.6;
      shaft.rotation.y = Math.PI / 4;
      group.add(shaft);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.39, 0.72, 4), tipMat);
      tip.position.y = 1.42 + 5.2 + 0.36;
      tip.rotation.y = Math.PI / 4;
      group.add(tip);
      break;
    }

    case 'temple_colonnade': {
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor, 0.88, 0.04, 1.35);
      const friezeMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor, 0.92, 0.03, 1.4);
      const goldMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor, 0.35, 0.72, 0.8);

      const podium1 = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.35, 4.8), friezeMat);
      podium1.position.y = 0.175;
      group.add(podium1);
      const podium2 = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.35, 4.2), stoneMat);
      podium2.position.y = 0.525;
      group.add(podium2);

      const flutedGeo = createFlutedColumnGeometry(0.27, 0.34, 3.2);
      const colPositions = [
        [-2.7, -1.4],
        [-0.9, -1.4],
        [0.9, -1.4],
        [2.7, -1.4],
        [-2.7, 1.4],
        [-0.9, 1.4],
        [0.9, 1.4],
        [2.7, 1.4],
      ];
      for (const [cx, cz] of colPositions) {
        const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.22, 16), friezeMat);
        plinth.position.set(cx, 0.81, cz);
        group.add(plinth);
        const col = new THREE.Mesh(flutedGeo, stoneMat);
        col.position.set(cx, 0.92 + 1.6, cz);
        group.add(col);
        const capital = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.28, 0.34, 16), goldMat);
        capital.position.set(cx, 0.92 + 3.28, cz);
        group.add(capital);
        const abacus = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.18, 0.86), friezeMat);
        abacus.position.set(cx, 0.92 + 3.52, cz);
        group.add(abacus);
      }
      const architrave = new THREE.Mesh(new THREE.BoxGeometry(6.9, 0.48, 3.8), friezeMat);
      architrave.position.y = 0.92 + 3.84;
      group.add(architrave);
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(7.35, 0.28, 4.25), stoneMat);
      cornice.position.y = 0.92 + 4.2;
      group.add(cornice);
      break;
    }

    case 'palm_tree': {
      const barkMat = makePBRMaterial(renderer, 'tree_bark', item.secondaryColor || '#6b4c33', 0.94, 0.02, 1.5);
      const frondMat = makePBRMaterial(renderer, 'foliage_organic', item.primaryColor || '#386632', 0.72, 0.03, 0.9, {
        side: THREE.DoubleSide,
      });

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.28, 1.4, 0.12),
        new THREE.Vector3(0.68, 3.1, -0.05),
        new THREE.Vector3(0.85, 4.7, 0.08),
      ]);
      const trunkGeo = new THREE.TubeGeometry(curve, 14, 0.2, 10, false);
      // Taper trunk radius upward
      const tPos = trunkGeo.attributes.position;
      for (let i = 0; i < tPos.count; i++) {
        const y = tPos.getY(i);
        const taper = 1.25 - THREE.MathUtils.clamp(y / 5.0, 0, 1) * 0.55;
        const center = curve.getPointAt(THREE.MathUtils.clamp(y / 4.7, 0, 1));
        tPos.setX(i, center.x + (tPos.getX(i) - center.x) * taper);
        tPos.setZ(i, center.z + (tPos.getZ(i) - center.z) * taper);
      }
      trunkGeo.computeVertexNormals();
      const trunk = new THREE.Mesh(trunkGeo, barkMat);
      group.add(trunk);

      const crown = new THREE.Group();
      crown.position.set(0.85, 4.65, 0.08);
      const frondGeo = createCurvedPalmFrondGeometry(2.35, 0.42);
      for (let f = 0; f < 11; f++) {
        const frond = new THREE.Mesh(frondGeo, frondMat);
        frond.rotation.y = (f / 11) * Math.PI * 2 + (rand() - 0.5) * 0.2;
        frond.rotation.x = -0.25 + (f % 3) * 0.16;
        crown.add(frond);
      }
      const dates = new THREE.Mesh(
        createDisplacedBoulderGeometry(0.28, 1, seed, 0.9),
        makePBRMaterial(renderer, 'tree_bark', item.accentColor || '#5c3c1e', 0.85, 0.04)
      );
      dates.position.y = -0.15;
      crown.add(dates);
      group.add(crown);
      animatedHooks.push({
        update: (t: number) => {
          crown.rotation.z = Math.sin(t * 1.15 + seed) * 0.035;
          crown.rotation.x = Math.cos(t * 0.9 + seed) * 0.025;
        },
      });
      break;
    }

    case 'desert_tent': {
      const clothMat = makePBRMaterial(renderer, 'woven_fabric', item.primaryColor || '#8c3b27', 0.9, 0.02, 1.1, {
        side: THREE.DoubleSide,
      });
      const woodMat = makePBRMaterial(renderer, 'timber_log', item.secondaryColor || '#543b24', 0.88, 0.03, 1.2);
      const brassMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor || '#c99b42', 0.3, 0.82);

      // Draped catenary canopy via LatheGeometry
      const pts = [
        new THREE.Vector2(0.02, 2.8),
        new THREE.Vector2(0.65, 2.25),
        new THREE.Vector2(1.45, 1.75),
        new THREE.Vector2(2.35, 1.4),
        new THREE.Vector2(2.55, 1.15),
      ];
      const canopyGeo = new THREE.LatheGeometry(pts, 8);
      const canopy = new THREE.Mesh(canopyGeo, clothMat);
      group.add(canopy);

      // Corner timber poles & side drapes
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = Math.cos(a) * 2.25;
        const pz = Math.sin(a) * 2.25;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 1.45, 8), woodMat);
        pole.position.set(px, 0.72, pz);
        group.add(pole);
      }
      const centerPole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 2.85, 8), woodMat);
      centerPole.position.y = 1.42;
      group.add(centerPole);
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), brassMat);
      finial.position.y = 2.9;
      group.add(finial);
      break;
    }

    case 'snowy_peak': {
      // Sculpted displaced alpine peak with slope/altitude snow accumulation + granite normal map
      const rockHex = item.secondaryColor || '#475569';
      const snowHex = item.primaryColor || '#f1f5f9';
      const mtnGeo = createSculptedMountainGeometry(5.6, 10.6, seed, rockHex, snowHex);
      const mtnMat = makePBRMaterial(renderer, 'granite_cliff', '#ffffff', 0.86, 0.04, 1.6, {
        vertexColors: true,
      });
      const mtnMesh = new THREE.Mesh(mtnGeo, mtnMat);
      group.add(mtnMesh);

      // Flanking granite ridge buttress
      const spurGeo = createSculptedMountainGeometry(3.4, 5.8, seed + 29, rockHex, snowHex);
      const spur = new THREE.Mesh(spurGeo, mtnMat);
      spur.position.set(-2.9, -0.35, 1.6);
      spur.rotation.y = 1.1;
      group.add(spur);
      break;
    }

    case 'pine_tree': {
      const barkMat = makePBRMaterial(renderer, 'tree_bark', item.secondaryColor || '#4a3525', 0.94, 0.02, 1.5);
      const needleMat = makePBRMaterial(renderer, 'foliage_organic', item.primaryColor || '#1e3a28', 0.82, 0.02, 1.2);
      const snowHex = item.accentColor || '#e2e8f0';
      const hasSnow = new THREE.Color(snowHex).getHSL({ h: 0, s: 0, l: 0 }).l > 0.65;
      const snowMat = hasSnow
        ? makePBRMaterial(renderer, 'snow_drift', snowHex, 0.7, 0.03, 0.9)
        : needleMat;

      // Tapered trunk
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.28, 4.2, 10), barkMat);
      trunk.position.y = 2.1;
      group.add(trunk);

      // Organic tiered conifer boughs (multi-branch displaced clusters instead of single cones)
      const boughBaseGeo = createDisplacedBoulderGeometry(0.75, 1, seed, 0.36);
      for (let tier = 0; tier < 6; tier++) {
        const y = 1.45 + tier * 0.68;
        const spread = 1.35 - tier * 0.18;
        const branchesInTier = tier > 4 ? 4 : 6;
        for (let b = 0; b < branchesInTier; b++) {
          const angle = (b / branchesInTier) * Math.PI * 2 + tier * 0.55 + (rand() - 0.5) * 0.3;
          const bough = new THREE.Mesh(boughBaseGeo, needleMat);
          bough.scale.set(spread * 0.95, 0.85, spread * 1.15);
          bough.position.set(Math.cos(angle) * spread * 0.48, y, Math.sin(angle) * spread * 0.48);
          bough.rotation.y = -angle + Math.PI / 2;
          bough.rotation.x = 0.28; // natural downward droop
          group.add(bough);

          if (hasSnow && tier >= 1 && b % 2 === 0) {
            const snowCap = new THREE.Mesh(boughBaseGeo, snowMat);
            snowCap.scale.set(spread * 0.72, 0.42, spread * 0.88);
            snowCap.position.set(
              Math.cos(angle) * spread * 0.5,
              y + 0.18,
              Math.sin(angle) * spread * 0.5
            );
            snowCap.rotation.y = -angle + Math.PI / 2;
            snowCap.rotation.x = 0.24;
            group.add(snowCap);
          }
        }
      }
      break;
    }

    case 'deciduous_tree': {
      const barkMat = makePBRMaterial(renderer, 'tree_bark', item.secondaryColor || '#4d3929', 0.93, 0.02, 1.5);
      const leafMat = makePBRMaterial(renderer, 'foliage_organic', item.primaryColor || '#325c39', 0.78, 0.02, 1.1);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.38, 2.4, 10), barkMat);
      trunk.position.y = 1.2;
      group.add(trunk);

      const branchConfigs = [
        [0, 2.2, 0, -0.5, 0.65, 0.2],
        [0, 2.1, 0, 0.6, 0.7, -0.35],
        [0, 2.3, 0, 0.1, 0.75, 0.55],
      ];
      for (const [bx, by, bz, dx, dy, dz] of branchConfigs) {
        const limbCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(bx, by, bz),
          new THREE.Vector3(bx + dx * 1.1, by + dy * 1.1, bz + dz * 1.1),
        ]);
        const limb = new THREE.Mesh(new THREE.TubeGeometry(limbCurve, 6, 0.11, 7, false), barkMat);
        group.add(limb);
      }

      const clusters = [
        [0, 3.25, 0, 1.25],
        [-0.85, 2.75, 0.4, 0.92],
        [0.88, 2.82, -0.42, 0.95],
        [0.12, 2.78, 0.85, 0.88],
        [-0.35, 3.0, -0.78, 0.86],
      ];
      clusters.forEach(([cx, cy, cz, r], idx) => {
        const puffGeo = createDisplacedBoulderGeometry(r, 2, seed + idx * 11, 0.72);
        const puff = new THREE.Mesh(puffGeo, leafMat);
        puff.position.set(cx, cy, cz);
        group.add(puff);
      });
      break;
    }

    case 'alpine_cabin': {
      const logMat = makePBRMaterial(renderer, 'timber_log', item.primaryColor || '#694124', 0.86, 0.03, 1.35);
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor || '#5c6470', 0.92, 0.04, 1.45);
      const roofSnowMat = makePBRMaterial(renderer, 'snow_drift', item.accentColor || '#e8edf2', 0.68, 0.03, 1.0);

      // Stone foundation plinth
      const foundation = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.55, 3.2), stoneMat);
      foundation.position.y = 0.275;
      group.add(foundation);

      // Stacked notched log walls (real log courses, not a flat cube!)
      const logCourses = 7;
      for (let i = 0; i < logCourses; i++) {
        const ly = 0.66 + i * 0.24;
        for (const sz of [-1.25, 1.25]) {
          const logFB = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 3.65, 8), logMat);
          logFB.rotation.z = Math.PI / 2;
          logFB.position.set(0, ly, sz);
          group.add(logFB);
        }
        for (const sx of [-1.58, 1.58]) {
          const logLR = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 2.95, 8), logMat);
          logLR.rotation.x = Math.PI / 2;
          logLR.position.set(sx, ly + 0.06, 0);
          group.add(logLR);
        }
      }

      // Overhanging pitched timber roof + snow mantle (ExtrudeGeometry gable)
      const gableShape = new THREE.Shape();
      gableShape.moveTo(-2.15, 0);
      gableShape.lineTo(0, 1.48);
      gableShape.lineTo(2.15, 0);
      gableShape.lineTo(1.9, -0.15);
      gableShape.lineTo(0, 1.18);
      gableShape.lineTo(-1.9, -0.15);
      gableShape.closePath();

      const roofGeo = new THREE.ExtrudeGeometry(gableShape, {
        depth: 3.6,
        bevelEnabled: true,
        bevelSize: 0.04,
        bevelThickness: 0.04,
      });
      roofGeo.translate(0, 2.25, -1.8);
      const roof = new THREE.Mesh(roofGeo, logMat);
      group.add(roof);

      const snowRoofGeo = new THREE.ExtrudeGeometry(gableShape, {
        depth: 3.45,
        bevelEnabled: true,
        bevelSize: 0.06,
        bevelThickness: 0.06,
      });
      snowRoofGeo.translate(0, 2.38, -1.725);
      const snowRoof = new THREE.Mesh(snowRoofGeo, roofSnowMat);
      group.add(snowRoof);

      // Gable triangle infill
      const infillShape = new THREE.Shape();
      infillShape.moveTo(-1.58, 0);
      infillShape.lineTo(0, 1.15);
      infillShape.lineTo(1.58, 0);
      infillShape.closePath();
      const infillGeo = new THREE.ExtrudeGeometry(infillShape, { depth: 2.5, bevelEnabled: false });
      infillGeo.translate(0, 2.22, -1.25);
      group.add(new THREE.Mesh(infillGeo, logMat));

      // Cobblestone chimney
      const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.58, 2.2, 0.58), stoneMat);
      chimney.position.set(1.05, 3.05, -0.65);
      group.add(chimney);

      // Warm lit mullioned windows + wooden door
      const winGlowMat = new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 1.5,
        roughness: 0.25,
      });
      for (const wx of [-0.82, 0.82]) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.66, 0.14), logMat);
        frame.position.set(wx, 1.45, 1.32);
        group.add(frame);
        const pane = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.16), winGlowMat);
        pane.position.set(wx, 1.45, 1.33);
        group.add(pane);
      }
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.64, 1.25, 0.16), logMat);
      door.position.set(0, 1.15, 1.32);
      group.add(door);
      break;
    }

    case 'rock_outcrop': {
      const rockMat = makePBRMaterial(renderer, 'granite_cliff', item.primaryColor || '#57534e', 0.9, 0.04, 1.55);
      const secMat = makePBRMaterial(renderer, 'granite_cliff', item.secondaryColor || '#44403c', 0.92, 0.04, 1.5);

      const mainGeo = createDisplacedBoulderGeometry(1.55, 2, seed, 0.72);
      const main = new THREE.Mesh(mainGeo, rockMat);
      main.position.y = 0.72;
      group.add(main);

      const b1 = new THREE.Mesh(createDisplacedBoulderGeometry(0.95, 2, seed + 5, 0.68), secMat);
      b1.position.set(1.2, 0.42, 0.45);
      group.add(b1);

      const b2 = new THREE.Mesh(createDisplacedBoulderGeometry(0.82, 2, seed + 9, 0.65), rockMat);
      b2.position.set(-1.05, 0.36, -0.5);
      group.add(b2);
      break;
    }

    case 'wooden_bridge': {
      const woodMat = makePBRMaterial(renderer, 'timber_log', item.primaryColor || '#694429', 0.88, 0.03, 1.35);
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor || '#475569', 0.92, 0.04, 1.3);

      for (const sz of [-2.4, 2.4]) {
        const abutment = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.85, 0.9), stoneMat);
        abutment.position.set(0, 0.42, sz);
        group.add(abutment);
      }
      for (let i = -4; i <= 4; i++) {
        const archY = 0.55 + Math.cos((i / 5) * (Math.PI / 2)) * 0.48;
        const plank = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 0.46), woodMat);
        plank.position.set(0, archY, i * 0.54);
        group.add(plank);
      }
      for (const sx of [-0.8, 0.8]) {
        for (const sz of [-2.1, 0, 2.1]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 1.4, 8), woodMat);
          post.position.set(sx, 0.95, sz);
          group.add(post);
        }
        const railCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx, 1.42, -2.1),
          new THREE.Vector3(sx, 1.82, 0),
          new THREE.Vector3(sx, 1.42, 2.1),
        ]);
        const rail = new THREE.Mesh(new THREE.TubeGeometry(railCurve, 12, 0.055, 8, false), woodMat);
        group.add(rail);
      }
      break;
    }

    case 'torii_gate': {
      const lacquerMat = makePBRMaterial(renderer, 'timber_log', item.primaryColor || '#9e231b', 0.45, 0.08, 0.7);
      const stoneMat = makePBRMaterial(renderer, 'granite_cliff', item.secondaryColor || '#334155', 0.9, 0.04, 1.3);
      const trimMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor || '#1e293b', 0.35, 0.6);

      for (const sx of [-1.4, 1.4]) {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.6, 12), stoneMat);
        base.position.set(sx, 0.3, 0);
        group.add(base);
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 3.65, 14), lacquerMat);
        pillar.position.set(sx, 2.12, 0);
        group.add(pillar);
      }
      const nuki = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.24, 0.22), lacquerMat);
      nuki.position.y = 3.1;
      group.add(nuki);
      const kasagiCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-2.35, 4.18, 0),
        new THREE.Vector3(0, 3.92, 0),
        new THREE.Vector3(2.35, 4.18, 0),
      ]);
      const kasagi = new THREE.Mesh(new THREE.TubeGeometry(kasagiCurve, 14, 0.22, 8, false), trimMat);
      kasagi.scale.set(1, 0.75, 1.1);
      group.add(kasagi);
      break;
    }

    case 'pagoda': {
      const wallMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor || '#d6d3d1', 0.82, 0.04, 1.1);
      const roofMat = makePBRMaterial(renderer, 'timber_log', item.primaryColor || '#7f1d1d', 0.62, 0.08, 1.1);
      const spireMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor || '#c99b42', 0.28, 0.85);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.55, 3.8), wallMat);
      plinth.position.y = 0.275;
      group.add(plinth);
      for (let t = 0; t < 3; t++) {
        const w = 2.6 - t * 0.48;
        const y = 0.55 + t * 1.48;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, 0.96, w), wallMat);
        body.position.y = y + 0.48;
        group.add(body);
        const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.98, 0.72, 4), roofMat);
        roof.position.y = y + 1.28;
        roof.rotation.y = Math.PI / 4;
        group.add(roof);
      }
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 1.35, 10), spireMat);
      spire.position.y = 5.55;
      group.add(spire);
      break;
    }

    case 'sky_tower': {
      // Sleek architectural steel-and-glass observation spire (replaces simple cylinder/cone)
      const steelMat = makePBRMaterial(renderer, 'iron_lattice', item.primaryColor || '#3c4654', 0.34, 0.78, 1.0);
      const glassMat = makeLitFacadeMaterial(
        renderer,
        'skyscraper_glass',
        item.secondaryColor || '#68829a',
        0.16,
        0.25,
        1.1,
        0.95
      );
      const beaconMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(item.accentColor || '#e2a856'),
        emissive: new THREE.Color(item.accentColor || '#e2a856'),
        emissiveIntensity: 1.6,
        roughness: 0.2,
      });

      const plaza = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.45, 3.4), steelMat);
      plaza.position.y = 0.225;
      group.add(plaza);
      const lobby = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 2.6), glassMat);
      lobby.position.y = 1.1;
      group.add(lobby);

      const lowerShaft = new THREE.Mesh(new THREE.BoxGeometry(1.75, 4.4, 1.75), glassMat);
      lowerShaft.position.y = 3.95;
      group.add(lowerShaft);

      // Structural corner mullions
      for (const sx of [-0.9, 0.9]) {
        for (const sz of [-0.9, 0.9]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.18, 6.4, 0.18), steelMat);
          pier.position.set(sx, 3.65, sz);
          group.add(pier);
        }
      }

      // Observation pod ring
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.28, 0.68, 16), steelMat);
      pod.position.y = 6.5;
      group.add(pod);
      const podGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.48, 0.34, 16), glassMat);
      podGlass.position.y = 6.52;
      group.add(podGlass);

      const upperShaft = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.1, 0.85), glassMat);
      upperShaft.position.y = 7.85;
      group.add(upperShaft);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.12, 2.4, 8), steelMat);
      mast.position.y = 10.05;
      group.add(mast);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), beaconMat);
      beacon.position.y = 11.28;
      group.add(beacon);
      break;
    }

    case 'skyscraper_glass': {
      const facadeMat = makeLitFacadeMaterial(
        renderer,
        'skyscraper_glass',
        item.primaryColor || '#708499',
        0.15,
        0.22,
        1.15,
        1.0
      );
      const frameMat = makePBRMaterial(
        renderer,
        'iron_lattice',
        item.secondaryColor || '#2f3742',
        0.38,
        0.72,
        1.0
      );
      const accentMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(item.accentColor || '#ffd9a0'),
        emissive: new THREE.Color(item.accentColor || '#ffd9a0'),
        emissiveIntensity: 1.5,
        roughness: 0.25,
      });

      const w = 2.6 + (seed % 3) * 0.35;
      const d = 2.4 + ((seed >> 2) % 3) * 0.3;
      const h1 = 4.6 + (seed % 4) * 0.6;
      const h2 = 2.8 + ((seed >> 1) % 3) * 0.5;

      // Ground podium lobby
      const podium = new THREE.Mesh(new THREE.BoxGeometry(w + 0.45, 1.15, d + 0.45), frameMat);
      podium.position.y = 0.575;
      group.add(podium);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 0.12, 0.7), frameMat);
      canopy.position.set(0, 0.88, (d + 0.45) * 0.5 + 0.3);
      group.add(canopy);

      // Main curtain-wall glass shaft
      const shaft1 = new THREE.Mesh(new THREE.BoxGeometry(w, h1, d), facadeMat);
      shaft1.position.y = 1.15 + h1 * 0.5;
      group.add(shaft1);

      // Vertical corner steel piers
      for (const sx of [-w * 0.5, w * 0.5]) {
        for (const sz of [-d * 0.5, d * 0.5]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.16, h1 + 0.15, 0.16), frameMat);
          pier.position.set(sx, 1.15 + h1 * 0.5, sz);
          group.add(pier);
        }
      }

      // Mid mechanical band
      const mechBand = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.28, d + 0.1), frameMat);
      mechBand.position.y = 1.15 + h1;
      group.add(mechBand);

      // Upper setback tier
      const w2 = w * 0.76;
      const d2 = d * 0.76;
      const shaft2 = new THREE.Mesh(new THREE.BoxGeometry(w2, h2, d2), facadeMat);
      shaft2.position.y = 1.29 + h1 + h2 * 0.5;
      group.add(shaft2);

      // Crown parapet & mechanical penthouse
      const crownY = 1.29 + h1 + h2;
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(w2 + 0.12, 0.22, d2 + 0.12), frameMat);
      parapet.position.y = crownY + 0.11;
      group.add(parapet);
      const penthouse = new THREE.Mesh(new THREE.BoxGeometry(w2 * 0.5, 0.55, d2 * 0.5), frameMat);
      penthouse.position.y = crownY + 0.48;
      group.add(penthouse);

      // Twin aviation spires
      for (const ax of [-0.22, 0.22]) {
        const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.05, 1.85, 6), frameMat);
        ant.position.set(ax, crownY + 1.45, 0);
        group.add(ant);
      }
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), accentMat);
      tip.position.set(0.22, crownY + 2.4, 0);
      group.add(tip);
      break;
    }

    case 'skyscraper_artdeco': {
      // Classic NYC Empire State / Chrysler limestone & steel setback tower
      const facadeMat = makeLitFacadeMaterial(
        renderer,
        'urban_facade',
        item.primaryColor || '#b7ad9f',
        0.72,
        0.08,
        1.3,
        0.85
      );
      const stoneMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.secondaryColor || '#8c8376',
        0.86,
        0.05,
        1.25
      );
      const crownMat = makePBRMaterial(
        renderer,
        'weathered_bronze',
        item.accentColor || '#c2a670',
        0.28,
        0.82,
        0.8
      );

      // Wide base podium
      const podium = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.8, 3.1), stoneMat);
      podium.position.y = 0.9;
      group.add(podium);

      // Tier 1 shaft
      const tier1 = new THREE.Mesh(new THREE.BoxGeometry(2.65, 3.8, 2.4), facadeMat);
      tier1.position.y = 1.8 + 1.9;
      group.add(tier1);
      // Limestone vertical fins
      for (const fx of [-1.0, 0, 1.0]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 5.2, 2.52), stoneMat);
        fin.position.set(fx, 4.4, 0);
        group.add(fin);
      }

      // Tier 2 setback
      const tier2 = new THREE.Mesh(new THREE.BoxGeometry(1.95, 2.8, 1.8), facadeMat);
      tier2.position.y = 5.6 + 1.4;
      group.add(tier2);

      // Tier 3 setback
      const tier3 = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.6, 1.25), facadeMat);
      tier3.position.y = 8.4 + 0.8;
      group.add(tier3);

      // Art Deco metallic stepped crown & mooring mast spire
      const crown1 = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.78, 0.9, 8), crownMat);
      crown1.position.y = 10.45;
      crown1.rotation.y = Math.PI / 8;
      group.add(crown1);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.24, 2.3, 10), crownMat);
      mast.position.y = 11.95;
      group.add(mast);
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 10),
        new THREE.MeshStandardMaterial({
          color: '#fde68a',
          emissive: new THREE.Color('#f59e0b'),
          emissiveIntensity: 2.0,
        })
      );
      beacon.position.y = 13.15;
      group.add(beacon);
      break;
    }

    case 'haussmann_building': {
      // Classic Parisian 6-story limestone apartment block with zinc mansard roof & street shopfront
      const facadeMat = makeLitFacadeMaterial(
        renderer,
        'urban_facade',
        item.primaryColor || '#d4c8b4',
        0.78,
        0.04,
        1.35,
        0.88
      );
      const roofMat = makePBRMaterial(
        renderer,
        'slate_roof',
        item.secondaryColor || '#3c4552',
        0.66,
        0.22,
        1.2
      );
      const shopMat = makePBRMaterial(
        renderer,
        'timber_log',
        item.accentColor || '#382a22',
        0.74,
        0.08,
        1.0
      );
      const ironMat = makePBRMaterial(renderer, 'iron_lattice', '#22262c', 0.45, 0.75, 1.0);

      const w = 4.6;
      const d = 3.2;

      // Ground-floor boutique/café arcade
      const groundFloor = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 1.15, d + 0.08), shopMat);
      groundFloor.position.y = 0.575;
      group.add(groundFloor);

      // Warm lit café storefront windows
      const shopGlowMat = new THREE.MeshStandardMaterial({
        color: '#f7d89c',
        emissive: new THREE.Color('#f5b963'),
        emissiveIntensity: 1.15,
        roughness: 0.2,
      });
      for (const sx of [-1.35, 0, 1.35]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.74, d + 0.12), shopGlowMat);
        win.position.set(sx, 0.52, 0);
        group.add(win);
      }

      // Main 4 limestone stories
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, 2.95, d), facadeMat);
      body.position.y = 1.15 + 1.475;
      group.add(body);

      // Continuous wrought-iron Parisian balcony cornices (2nd and 5th floor)
      for (const by of [1.22, 3.35]) {
        const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.26, 0.12, d + 0.26), facadeMat);
        ledge.position.y = by;
        group.add(ledge);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(w + 0.28, 0.18, d + 0.28), ironMat);
        rail.position.y = by + 0.16;
        group.add(rail);
      }

      // Angled zinc Mansard roof (trapezoidal prism via CylinderGeometry 4-sided frustum)
      const mansard = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.56, w * 0.71, 1.05, 4),
        roofMat
      );
      mansard.rotation.y = Math.PI / 4;
      mansard.scale.set(1, 1, d / w);
      mansard.position.y = 4.1 + 0.52;
      group.add(mansard);

      // Dormer windows + terracotta chimney pots
      for (const dx of [-1.35, 0, 1.35]) {
        const dormer = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.48, 0.55), facadeMat);
        dormer.position.set(dx, 4.48, d * 0.44);
        group.add(dormer);
      }
      for (const cx of [-1.4, 1.2]) {
        const stack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.75, 0.42), facadeMat);
        stack.position.set(cx, 5.25, -0.35);
        group.add(stack);
      }
      break;
    }

    case 'lattice_tower': {
      // Iconic Parisian Eiffel-style sweeping wrought-iron lattice tower
      const ironMat = makePBRMaterial(
        renderer,
        'iron_lattice',
        item.primaryColor || '#594a3c',
        0.42,
        0.72,
        1.25
      );
      const stoneMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.secondaryColor || '#a89c8a',
        0.9,
        0.04,
        1.3
      );
      const beaconMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(item.accentColor || '#ffd98a'),
        emissive: new THREE.Color(item.accentColor || '#fbbf24'),
        emissiveIntensity: 1.9,
        roughness: 0.2,
      });

      const baseSpread = 2.05;
      // Four masonry anchor piers
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.45, 0.88), stoneMat);
          pier.position.set(sx * baseSpread, 0.225, sz * baseSpread);
          group.add(pier);
        }
      }

      // Profile radius curve of the Eiffel Tower from base (y=0.35) to spire (y=9.6)
      const radiusAtY = (y: number): number => {
        if (y < 2.2) return THREE.MathUtils.lerp(baseSpread, 1.12, y / 2.2);
        if (y < 4.4) return THREE.MathUtils.lerp(1.12, 0.62, (y - 2.2) / 2.2);
        return THREE.MathUtils.lerp(0.62, 0.14, Math.min(1, (y - 4.4) / 4.8));
      };

      // 4 parabolic curving iron leg trusses + horizontal girders + diagonal cross-bracing
      const levels = [0.35, 1.25, 2.2, 3.3, 4.4, 5.8, 7.3, 8.8];
      for (let li = 0; li < levels.length - 1; li++) {
        const y0 = levels[li];
        const y1 = levels[li + 1];
        const r0 = radiusAtY(y0);
        const r1 = radiusAtY(y1);
        const thick = THREE.MathUtils.lerp(0.24, 0.08, li / (levels.length - 1));

        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const p0 = new THREE.Vector3(sx * r0, y0, sz * r0);
            const p1 = new THREE.Vector3(sx * r1, y1, sz * r1);
            const mid = p0.clone().add(p1).multiplyScalar(0.5);
            const len = p0.distanceTo(p1);
            const strut = new THREE.Mesh(new THREE.BoxGeometry(thick, len, thick), ironMat);
            strut.position.copy(mid);
            strut.quaternion.setFromUnitVectors(
              new THREE.Vector3(0, 1, 0),
              p1.clone().sub(p0).normalize()
            );
            group.add(strut);
          }
        }

        // Cross-bracing rings & diagonal X-struts on each face
        const rMid = (r0 + r1) * 0.5;
        const yMid = (y0 + y1) * 0.5;
        const span = rMid * 2;
        const beamH = new THREE.BoxGeometry(span + thick, thick * 0.65, thick * 0.65);
        for (const sz of [-rMid, rMid]) {
          const b = new THREE.Mesh(beamH, ironMat);
          b.position.set(0, yMid, sz);
          group.add(b);
        }
        const beamZ = new THREE.BoxGeometry(thick * 0.65, thick * 0.65, span + thick);
        for (const sx of [-rMid, rMid]) {
          const b = new THREE.Mesh(beamZ, ironMat);
          b.position.set(sx, yMid, 0);
          group.add(b);
        }
      }

      // Lower decorative iron arches between legs
      for (let side = 0; side < 4; side++) {
        const archCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-1.32, 0.85, 0),
          new THREE.Vector3(0, 1.85, 0),
          new THREE.Vector3(1.32, 0.85, 0),
        ]);
        const archMesh = new THREE.Mesh(
          new THREE.TubeGeometry(archCurve, 12, 0.08, 6, false),
          ironMat
        );
        const angle = (side * Math.PI) / 2;
        archMesh.position.set(Math.sin(angle) * 1.48, 0, Math.cos(angle) * 1.48);
        archMesh.rotation.y = angle;
        group.add(archMesh);
      }

      // 1st, 2nd and 3rd observation deck platforms
      const decks: Array<[number, number]> = [
        [2.2, 2.48],
        [4.4, 1.46],
        [8.8, 0.56],
      ];
      for (const [dy, dw] of decks) {
        const deck = new THREE.Mesh(new THREE.BoxGeometry(dw, 0.24, dw), ironMat);
        deck.position.y = dy;
        group.add(deck);
        const deckGlow = new THREE.Mesh(new THREE.BoxGeometry(dw * 0.9, 0.09, dw * 0.9), beaconMat);
        deckGlow.position.y = dy + 0.14;
        group.add(deckGlow);
      }

      // Cupola & illuminated summit beacon spire
      const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 0.55, 10), ironMat);
      cupola.position.y = 9.15;
      group.add(cupola);
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.08, 1.5, 8), ironMat);
      spire.position.y = 10.1;
      group.add(spire);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), beaconMat);
      beacon.position.y = 10.88;
      group.add(beacon);
      break;
    }

    case 'triumph_arch': {
      // Monumental Parisian Arc de Triomphe with true vaulted arch cutout
      const stoneMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.primaryColor || '#cbbca4',
        0.88,
        0.04,
        1.45
      );
      const reliefMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.secondaryColor || '#a89982',
        0.9,
        0.04,
        1.5
      );

      const archShape = new THREE.Shape();
      archShape.moveTo(-2.35, 0);
      archShape.lineTo(2.35, 0);
      archShape.lineTo(2.35, 3.85);
      archShape.lineTo(-2.35, 3.85);
      archShape.closePath();

      const hole = new THREE.Path();
      hole.moveTo(-0.88, 0);
      hole.lineTo(-0.88, 1.95);
      hole.absarc(0, 1.95, 0.88, Math.PI, 0, true);
      hole.lineTo(0.88, 0);
      hole.closePath();
      archShape.holes.push(hole);

      const bodyGeo = new THREE.ExtrudeGeometry(archShape, {
        depth: 1.9,
        bevelEnabled: true,
        bevelSize: 0.04,
        bevelThickness: 0.04,
      });
      bodyGeo.translate(0, 0.25, -0.95);
      const bodyMesh = new THREE.Mesh(bodyGeo, stoneMat);
      group.add(bodyMesh);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.28, 2.3), reliefMat);
      plinth.position.y = 0.14;
      group.add(plinth);
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(5.05, 0.26, 2.25), reliefMat);
      cornice.position.y = 3.55;
      group.add(cornice);
      const attic = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.72, 2.02), stoneMat);
      attic.position.y = 4.02;
      group.add(attic);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.18, 2.18), reliefMat);
      crown.position.y = 4.44;
      group.add(crown);

      // Relief piers flanking the arch
      for (const px of [-1.62, 1.62]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.8, 2.06), reliefMat);
        panel.position.set(px, 1.75, 0);
        group.add(panel);
      }

      // Eternal flame brazier beneath vault
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.14, 0.35, 6),
        new THREE.MeshBasicMaterial({ color: item.accentColor || '#fb923c' })
      );
      flame.position.set(0, 0.42, 0);
      group.add(flame);
      break;
    }

    case 'suspension_bridge': {
      // Twin-tower suspension bridge (Brooklyn / Golden Gate / monumental river crossing)
      const towerMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.primaryColor || '#8d7d6b',
        0.84,
        0.08,
        1.35
      );
      const steelMat = makePBRMaterial(
        renderer,
        'iron_lattice',
        item.secondaryColor || '#3a424d',
        0.4,
        0.74,
        1.1
      );
      const roadMat = makePBRMaterial(renderer, 'urban_asphalt', '#2d323a', 0.85, 0.04, 1.1);
      const lampMat = new THREE.MeshStandardMaterial({
        color: '#fde68a',
        emissive: new THREE.Color(item.accentColor || '#f59e0b'),
        emissiveIntensity: 1.7,
      });

      const spanLen = 18.0;
      const deckY = 1.45;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.24, spanLen), roadMat);
      deck.position.y = deckY;
      group.add(deck);

      // Side steel deck trusses
      for (const sx of [-1.22, 1.22]) {
        const girder = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, spanLen), steelMat);
        girder.position.set(sx, deckY + 0.12, 0);
        group.add(girder);
      }

      // Twin monumental towers
      const towerZList = [-4.4, 4.4];
      for (const tz of towerZList) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(2.95, 1.2, 1.15), towerMat);
        pier.position.set(0, 0.6, tz);
        group.add(pier);
        for (const sx of [-1.05, 0, 1.05]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 4.8, 0.62), towerMat);
          leg.position.set(sx, 2.8, tz);
          group.add(leg);
        }
        const cross1 = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.38, 0.56), towerMat);
        cross1.position.set(0, 3.65, tz);
        group.add(cross1);
        const cross2 = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.44, 0.62), towerMat);
        cross2.position.set(0, 5.15, tz);
        group.add(cross2);
      }

      // Sweeping parabolic main suspension cables & vertical hanger ropes
      for (const sx of [-1.14, 1.14]) {
        const cableCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(sx, deckY + 0.15, -spanLen * 0.5),
          new THREE.Vector3(sx, 5.3, -4.4),
          new THREE.Vector3(sx, 2.25, 0),
          new THREE.Vector3(sx, 5.3, 4.4),
          new THREE.Vector3(sx, deckY + 0.15, spanLen * 0.5),
        ]);
        const cable = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 36, 0.065, 8, false), steelMat);
        group.add(cable);

        for (let hi = -7; hi <= 7; hi++) {
          const hz = hi * 1.05;
          if (Math.abs(Math.abs(hz) - 4.4) < 0.5) continue;
          const t = (hz + spanLen * 0.5) / spanLen;
          const topY = cableCurve.getPointAt(THREE.MathUtils.clamp(t, 0.02, 0.98)).y;
          const hLen = Math.max(0.2, topY - deckY);
          const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, hLen, 5), steelMat);
          hanger.position.set(sx, deckY + hLen * 0.5, hz);
          group.add(hanger);
        }
      }

      // Warm roadway lamps
      for (const lz of [-6.5, -2.2, 2.2, 6.5]) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), lampMat);
        bulb.position.set(1.16, deckY + 0.65, lz);
        group.add(bulb);
      }
      break;
    }

    case 'liberty_monument': {
      // Monumental harbor statue on stepped granite star-pedestal holding a glowing torch
      const graniteMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.secondaryColor || '#8d877e',
        0.9,
        0.04,
        1.4
      );
      const copperMat = makePBRMaterial(
        renderer,
        'weathered_bronze',
        item.primaryColor || '#5e8c7b',
        0.48,
        0.38,
        1.0
      );
      const torchMat = new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: new THREE.Color(item.accentColor || '#f59e0b'),
        emissiveIntensity: 2.2,
      });

      const fortBase = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.6, 0.75, 8), graniteMat);
      fortBase.position.y = 0.375;
      group.add(fortBase);
      const pedLower = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.5, 1.9), graniteMat);
      pedLower.position.y = 1.5;
      group.add(pedLower);
      const pedUpper = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 1.5), graniteMat);
      pedUpper.position.y = 2.7;
      group.add(pedUpper);

      // Draped copper figure
      const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.65, 2.55, 14), copperMat);
      robe.position.y = 4.42;
      group.add(robe);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 12), copperMat);
      head.position.y = 5.95;
      group.add(head);
      const crown = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.24, 7), copperMat);
      crown.position.y = 6.2;
      group.add(crown);

      // Raised torch arm & glowing flame
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 1.35, 8), copperMat);
      arm.position.set(0.42, 6.25, 0.12);
      arm.rotation.z = -0.25;
      group.add(arm);
      const flame = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), torchMat);
      flame.position.set(0.6, 6.95, 0.12);
      group.add(flame);
      break;
    }

    case 'cafe_terrace': {
      // Parisian street cafe terrace with parasols, wrought-iron tables & warm bistro glow
      const stoneMat = makePBRMaterial(renderer, 'cobblestone', '#78726a', 0.88, 0.04, 1.3);
      const ironMat = makePBRMaterial(renderer, 'iron_lattice', '#252930', 0.48, 0.72, 1.0);
      const fabricMat = makePBRMaterial(
        renderer,
        'woven_fabric',
        item.primaryColor || '#8c3b2f',
        0.88,
        0.02,
        1.0,
        { side: THREE.DoubleSide }
      );
      const foliageMat = makePBRMaterial(renderer, 'foliage_organic', '#354f34', 0.82, 0.02, 1.2);

      const terrace = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 2.8), stoneMat);
      terrace.position.y = 0.09;
      group.add(terrace);

      for (const tx of [-1.25, 0, 1.25]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.12, 0.65, 8), ironMat);
        leg.position.set(tx, 0.5, 0.15);
        group.add(leg);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 14), stoneMat);
        top.position.set(tx, 0.84, 0.15);
        group.add(top);

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.9, 6), ironMat);
        pole.position.set(tx, 1.45, 0.15);
        group.add(pole);
        const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.42, 8), fabricMat);
        canopy.position.set(tx, 2.42, 0.15);
        group.add(canopy);
      }

      // Planter boxes with greenery
      for (const px of [-2.0, 2.0]) {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 2.4), ironMat);
        box.position.set(px, 0.36, 0);
        group.add(box);
        const hedge = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.45, 2.2), foliageMat);
        hedge.position.set(px, 0.72, 0);
        group.add(hedge);
      }
      break;
    }

    case 'city_street_lamp': {
      // Classic ornate cast-iron European/NYC streetlamp
      const ironMat = makePBRMaterial(
        renderer,
        'iron_lattice',
        item.primaryColor || '#22272e',
        0.42,
        0.78,
        0.9
      );
      const globeMat = new THREE.MeshStandardMaterial({
        color: '#fff4d4',
        emissive: new THREE.Color(item.accentColor || '#fbbf24'),
        emissiveIntensity: 1.9,
        roughness: 0.15,
      });

      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.55, 10), ironMat);
      plinth.position.y = 0.275;
      group.add(plinth);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.1, 2.9, 10), ironMat);
      shaft.position.y = 1.95;
      group.add(shaft);
      const crossArm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.06, 0.06), ironMat);
      crossArm.position.y = 3.28;
      group.add(crossArm);
      for (const gx of [-0.38, 0.38]) {
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 10), globeMat);
        globe.position.set(gx, 3.44, 0);
        group.add(globe);
      }
      break;
    }

    case 'road_avenue': {
      // Urban asphalt avenue with stone sidewalk curbs and lane markings
      const asphaltMat = makePBRMaterial(
        renderer,
        'urban_asphalt',
        item.primaryColor || '#2c3038',
        0.86,
        0.04,
        1.1
      );
      const curbMat = makePBRMaterial(
        renderer,
        'cobblestone',
        item.secondaryColor || '#8c857b',
        0.88,
        0.03,
        1.2
      );
      const stripeMat = new THREE.MeshStandardMaterial({
        color: item.accentColor || '#d4c9a8',
        roughness: 0.8,
      });

      const road = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 14.0), asphaltMat);
      road.position.y = 0.06;
      group.add(road);

      for (const cx of [-2.05, 2.05]) {
        const sidewalk = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.22, 14.0), curbMat);
        sidewalk.position.set(cx, 0.11, 0);
        group.add(sidewalk);
      }

      for (let dz = -5.6; dz <= 5.6; dz += 1.85) {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.85), stripeMat);
        dash.position.set(0, 0.13, dz);
        group.add(dash);
      }
      break;
    }

    case 'domed_pavilion': {
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor || '#d6d3d1', 0.85, 0.04, 1.2);
      const trimMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor || '#a8a29e', 0.88, 0.04, 1.3);
      const domeMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor || '#78909c', 0.35, 0.72, 0.9);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.8, 0.5, 20), trimMat);
      base.position.y = 0.25;
      group.add(base);
      const colGeo = createFlutedColumnGeometry(0.16, 0.2, 2.35);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const col = new THREE.Mesh(colGeo, stoneMat);
        col.position.set(Math.cos(a) * 1.95, 1.65, Math.sin(a) * 1.95);
        group.add(col);
      }
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 0.32, 20), trimMat);
      ring.position.y = 2.95;
      group.add(ring);
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(2.1, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2),
        domeMat
      );
      dome.position.y = 3.1;
      group.add(dome);
      break;
    }

    case 'archway_ruin': {
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor || '#a89f91', 0.92, 0.03, 1.45);
      const darkStoneMat = makePBRMaterial(renderer, 'stone_masonry', item.secondaryColor || '#78716c', 0.94, 0.03, 1.5);

      const leftP = new THREE.Mesh(new THREE.BoxGeometry(0.82, 2.9, 0.82), stoneMat);
      leftP.position.set(-1.35, 1.45, 0);
      group.add(leftP);
      const rightP = new THREE.Mesh(new THREE.BoxGeometry(0.82, 2.4, 0.82), stoneMat);
      rightP.position.set(1.35, 1.2, 0);
      group.add(rightP);
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.56, 0.86), darkStoneMat);
      lintel.position.set(-0.22, 3.05, 0);
      lintel.rotation.z = -0.09;
      group.add(lintel);
      const fallen = new THREE.Mesh(createDisplacedBoulderGeometry(0.62, 1, seed, 0.65), darkStoneMat);
      fallen.position.set(1.3, 0.32, 0.85);
      group.add(fallen);
      break;
    }

    case 'crystal_cluster': {
      const baseMat = makePBRMaterial(renderer, 'granite_cliff', item.secondaryColor || '#334155', 0.9, 0.06, 1.4);
      const baseRock = new THREE.Mesh(createDisplacedBoulderGeometry(1.0, 2, seed, 0.55), baseMat);
      baseRock.position.y = 0.35;
      group.add(baseRock);

      const crystalMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(item.primaryColor || '#38bdf8'),
        emissive: new THREE.Color(item.accentColor || '#0284c7'),
        emissiveIntensity: 0.4,
        roughness: 0.08,
        metalness: 0.1,
        clearcoat: 1.0,
        ior: 1.6,
        transparent: true,
        opacity: 0.88,
      });
      const shards = [
        [0, 1.45, 0, 0.34, 2.7, 0, 0],
        [-0.48, 1.08, 0.25, 0.23, 1.9, 0.22, 0.28],
        [0.45, 1.15, -0.22, 0.24, 2.05, -0.18, -0.26],
        [0.12, 0.96, 0.48, 0.19, 1.55, 0.3, -0.1],
      ];
      for (const [sx, sy, sz, r, h, rx, rz] of shards) {
        const shard = new THREE.Mesh(new THREE.CylinderGeometry(0.03, r, h, 6), crystalMat);
        shard.position.set(sx, sy, sz);
        shard.rotation.set(rx, 0, rz);
        group.add(shard);
      }
      break;
    }

    case 'campfire': {
      const stoneMat = makePBRMaterial(renderer, 'granite_cliff', item.secondaryColor || '#57534e', 0.92, 0.04, 1.5);
      const logMat = makePBRMaterial(renderer, 'tree_bark', '#2c1e16', 0.95, 0.02, 1.4);

      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const st = new THREE.Mesh(createDisplacedBoulderGeometry(0.24, 1, seed + i, 0.68), stoneMat);
        st.position.set(Math.cos(a) * 0.72, 0.12, Math.sin(a) * 0.72);
        group.add(st);
      }
      for (let l = 0; l < 4; l++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.1, 1.1, 8), logMat);
        log.position.y = 0.22;
        log.rotation.z = Math.PI / 2.25;
        log.rotation.y = (l / 4) * Math.PI;
        group.add(log);
      }
      const emberBed = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.5, 0.08, 12),
        new THREE.MeshStandardMaterial({
          color: '#7c2d12',
          emissive: new THREE.Color('#ea580c'),
          emissiveIntensity: 1.8,
          roughness: 0.9,
        })
      );
      emberBed.position.y = 0.06;
      group.add(emberBed);

      const flameMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(item.accentColor || '#fb923c'),
        transparent: true,
        opacity: 0.88,
      });
      const flame1 = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.88, 7), flameMat);
      flame1.position.y = 0.58;
      group.add(flame1);
      const flame2 = new THREE.Mesh(
        new THREE.ConeGeometry(0.16, 0.55, 6),
        new THREE.MeshBasicMaterial({ color: '#fef08a' })
      );
      flame2.position.set(0.06, 0.48, 0.04);
      group.add(flame2);

      let fireLight: THREE.PointLight | null = null;
      if (!isSoftwareGl) {
        fireLight = new THREE.PointLight('#fb923c', 3.0, 18, 2);
        fireLight.position.y = 0.95;
        group.add(fireLight);
      }
      animatedHooks.push({
        update: (t: number) => {
          const pulse = 1 + Math.sin(t * 9.5 + item.x) * 0.14 + Math.cos(t * 15.2) * 0.08;
          flame1.scale.set(1, pulse, 1);
          flame2.scale.set(1, 0.9 + Math.cos(t * 12.1 + item.z) * 0.18, 1);
          if (fireLight) {
            fireLight.intensity = 2.6 + Math.sin(t * 11.3 + item.x) * 0.65;
          }
        },
      });
      break;
    }

    case 'lantern_post': {
      const ironMat = makePBRMaterial(renderer, 'weathered_bronze', item.primaryColor || '#27272a', 0.48, 0.78, 0.9);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.42, 10), ironMat);
      base.position.y = 0.21;
      group.add(base);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.095, 2.95, 10), ironMat);
      pole.position.y = 1.68;
      group.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.075, 0.075), ironMat);
      arm.position.set(0.28, 3.02, 0);
      group.add(arm);
      const lantern = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.14, 0.38, 6),
        new THREE.MeshStandardMaterial({
          color: item.accentColor || '#fde047',
          emissive: new THREE.Color(item.accentColor || '#f59e0b'),
          emissiveIntensity: 1.7,
          roughness: 0.2,
        })
      );
      lantern.position.set(0.56, 2.76, 0);
      group.add(lantern);
      break;
    }

    case 'boat': {
      const hullMat = makePBRMaterial(renderer, 'timber_log', item.primaryColor || '#5e3d24', 0.82, 0.04, 1.3);
      const trimMat = makePBRMaterial(renderer, 'timber_log', item.secondaryColor || '#a6865e', 0.76, 0.04, 1.1);
      const sailMat = makePBRMaterial(renderer, 'woven_fabric', item.accentColor || '#ede7dc', 0.9, 0.01, 0.9, {
        side: THREE.DoubleSide,
      });

      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.46, 3.2), hullMat);
      hull.position.y = 0.24;
      group.add(hull);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.1, 4), hullMat);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.z = Math.PI / 4;
      bow.position.set(0, 0.26, 2.05);
      group.add(bow);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 2.6, 8), trimMat);
      mast.position.set(0, 1.5, 0.1);
      group.add(mast);
      const sail = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.7, 6, 4), sailMat);
      sail.position.set(0, 1.75, 0.22);
      group.add(sail);
      const baseRockingRot = (rand() - 0.5) * 0.04;
      animatedHooks.push({
        update: (t: number) => {
          group.rotation.z = baseRockingRot + Math.sin(t * 1.4 + seed) * 0.035;
          group.rotation.x = Math.cos(t * 1.05 + seed) * 0.022;
        },
      });
      break;
    }

    case 'custom_assembly': {
      const parts = Array.isArray(item.parts) ? item.parts : [];
      if (parts.length > 0) {
        const isAirborne = Boolean(
          (item.animate?.altitudeOffset && item.animate.altitudeOffset > 0.8) ||
            item.animate?.type === 'spline_path'
        );
        assembleCustomParts(renderer, group, parts, seed, animatedHooks, isAirborne, isSoftwareGl);
        break;
      }
      // Fallback stone plinth if parts unexpectedly empty
      const fallbackMat = makePBRMaterial(
        renderer,
        'stone_masonry',
        item.primaryColor || '#9e8f7b',
        0.88,
        0.04,
        1.35
      );
      const fallbackMesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, 2.4), fallbackMat);
      fallbackMesh.position.y = 1.2;
      group.add(fallbackMesh);
      break;
    }

    case 'statue_pillar':
    default: {
      if (Array.isArray(item.parts) && item.parts.length > 0) {
        assembleCustomParts(renderer, group, item.parts, seed, animatedHooks, false, isSoftwareGl);
        break;
      }
      const stoneMat = makePBRMaterial(renderer, 'stone_masonry', item.primaryColor || '#9e8f7b', 0.88, 0.04, 1.35);
      const baseMat = makePBRMaterial(renderer, 'granite_cliff', item.secondaryColor || '#57534e', 0.9, 0.04, 1.4);
      const accentMat = makePBRMaterial(renderer, 'weathered_bronze', item.accentColor || '#c99b42', 0.3, 0.82, 0.8);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.55, 1.4), baseMat);
      plinth.position.y = 0.275;
      group.add(plinth);
      const col = new THREE.Mesh(createFlutedColumnGeometry(0.35, 0.42, 2.2), stoneMat);
      col.position.y = 0.55 + 1.1;
      group.add(col);
      const totem = new THREE.Mesh(new THREE.OctahedronGeometry(0.56, 1), accentMat);
      totem.position.y = 3.22;
      group.add(totem);
      break;
    }
  }

  addShadowFlags(group, true, true);

  const altitudeOffset =
    typeof item.animate?.altitudeOffset === 'number' && Number.isFinite(item.animate.altitudeOffset)
      ? THREE.MathUtils.clamp(item.animate.altitudeOffset, -2, 28)
      : 0;

  // Soft radial contact shadow disc for grounding non-road, non-water landmarks
  if (
    contactShadowTex &&
    altitudeOffset < 1.2 &&
    item.archetype !== 'road_avenue' &&
    item.archetype !== 'boat' &&
    item.archetype !== 'wooden_bridge' &&
    item.archetype !== 'suspension_bridge' &&
    item.archetype !== 'snowy_peak'
  ) {
    group.updateMatrixWorld(true);
    const footprintBox = new THREE.Box3().setFromObject(group);
    const spanX = footprintBox.max.x - footprintBox.min.x;
    const spanZ = footprintBox.max.z - footprintBox.min.z;
    const shadowDiam = THREE.MathUtils.clamp(Math.max(spanX, spanZ) * 1.18, 2.2, 18.0);
    const cShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(shadowDiam, shadowDiam),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.42,
      })
    );
    cShadow.rotation.x = -Math.PI / 2;
    cShadow.position.y = 0.04;
    group.add(cShadow);
  }

  group.scale.setScalar(Math.max(0.45, Math.min(4.8, item.scale)));
  group.rotation.y = THREE.MathUtils.degToRad(item.rotationYDeg || 0);

  let groundY = sampleTerrainHeight(item.x, item.z, terrain);
  if (waterLevelY !== null) {
    if (item.archetype === 'boat') {
      groundY = Math.max(groundY, waterLevelY - 0.12);
    } else if (item.archetype === 'suspension_bridge') {
      groundY = Math.max(groundY, waterLevelY - 0.65);
    } else if (item.archetype === 'wooden_bridge') {
      groundY = Math.max(groundY, waterLevelY - 0.28);
    } else if (item.archetype === 'liberty_monument') {
      groundY = Math.max(groundY, waterLevelY - 0.22);
    }
  }
  group.position.set(item.x, groundY + altitudeOffset, item.z);

  if (item.animate) {
    const structMaterials: THREE.Material[] = [];
    if (item.animate.type === 'pulse_glow') {
      group.traverse((child) => {
        if (child instanceof THREE.Mesh && !Array.isArray(child.material)) {
          structMaterials.push(child.material);
        }
      });
    }
    attachAnimationHook(group, item.animate, animatedHooks, seed, {
      materials: structMaterials,
      terrain,
      waterLevelY,
      altitudeOffset,
    });
  }

  return group;
}

export function buildInstancedScatter(
  renderer: THREE.WebGLRenderer,
  scatter: ScatterConfig,
  terrain: TerrainConfig,
  waterLevelY: number | null
): THREE.InstancedMesh | null {
  if (scatter.type === 'none' || scatter.count <= 0) return null;

  const count = Math.min(260, Math.max(1, scatter.count));
  let geometry: THREE.BufferGeometry;
  let texKind: PBRMaterialKind = 'granite_cliff';
  let roughness = 0.88;
  let metalness = 0.04;

  switch (scatter.type) {
    case 'cacti':
      geometry = new THREE.CapsuleGeometry(0.16, 0.9, 4, 8);
      geometry.translate(0, 0.6, 0);
      texKind = 'foliage_organic';
      roughness = 0.8;
      break;
    case 'ice_shards':
      geometry = createDisplacedBoulderGeometry(0.32, 1, terrain.seed + 3, 1.85);
      geometry.translate(0, 0.45, 0);
      texKind = 'snow_drift';
      roughness = 0.28;
      metalness = 0.14;
      break;
    case 'grass_tufts':
      geometry = createDisplacedBoulderGeometry(0.28, 1, terrain.seed + 5, 0.95);
      geometry.translate(0, 0.2, 0);
      texKind = 'foliage_organic';
      roughness = 0.84;
      break;
    case 'flowers':
      geometry = createDisplacedBoulderGeometry(0.2, 1, terrain.seed + 7, 0.8);
      geometry.translate(0, 0.18, 0);
      texKind = 'foliage_organic';
      roughness = 0.68;
      break;
    case 'mushrooms':
      geometry = new THREE.ConeGeometry(0.25, 0.36, 8);
      geometry.translate(0, 0.22, 0);
      texKind = 'woven_fabric';
      roughness = 0.65;
      break;
    case 'ruin_stones':
      geometry = createDisplacedBoulderGeometry(0.36, 1, terrain.seed + 11, 0.58);
      geometry.translate(0, 0.16, 0);
      texKind = 'stone_masonry';
      roughness = 0.92;
      break;
    case 'rocks':
    default:
      geometry = createDisplacedBoulderGeometry(0.34, 1, terrain.seed + 17, 0.65);
      geometry.translate(0, 0.16, 0);
      texKind = 'granite_cliff';
      roughness = 0.9;
      break;
  }

  const tex = getPBRTextureSet(renderer, texKind);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    map: tex.map ?? null,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: tex.roughnessMap ?? null,
    roughness,
    metalness,
  });

  const instanced = new THREE.InstancedMesh(geometry, material, count);
  instanced.castShadow = true;
  instanced.receiveShadow = true;

  const rand = seededRandom(terrain.seed + 77);
  const dummy = new THREE.Object3D();
  const baseColor = new THREE.Color(scatter.color);
  const tint = new THREE.Color();

  let placed = 0;
  for (let attempt = 0; attempt < count * 3 && placed < count; attempt++) {
    const x = (rand() - 0.5) * 116;
    const z = (rand() - 0.5) * 116;
    const y = sampleTerrainHeight(x, z, terrain);
    if (waterLevelY !== null && y < waterLevelY + 0.15) {
      continue;
    }

    const s = scatter.scale * (0.85 + rand() * 0.34);
    dummy.position.set(x, y - 0.04, z);
    dummy.rotation.set((rand() - 0.5) * 0.22, rand() * Math.PI * 2, (rand() - 0.5) * 0.22);
    dummy.scale.set(s, s * (0.82 + rand() * 0.38), s);
    dummy.updateMatrix();
    instanced.setMatrixAt(placed, dummy.matrix);

    tint.copy(baseColor).offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.14);
    instanced.setColorAt(placed, tint);
    placed++;
  }

  instanced.count = placed;
  instanced.instanceMatrix.needsUpdate = true;
  if (instanced.instanceColor) {
    instanced.instanceColor.needsUpdate = true;
  }
  instanced.computeBoundingSphere();

  return instanced;
}

function createWingedCreatureGeometry(wingSpan: number, bodyLen: number): THREE.BufferGeometry {
  const hw = wingSpan * 0.5;
  const hb = bodyLen * 0.5;
  // Two swept wings + subtle V-body triangles
  const positions = new Float32Array([
    // Left wing front triangle
    0, 0, hb,
    -hw, 0.08, -hb * 0.25,
    0, 0.02, -hb * 0.6,
    // Right wing triangle
    0, 0, hb,
    0, 0.02, -hb * 0.6,
    hw, 0.08, -hb * 0.25,
    // Tail fin
    0, 0.02, -hb * 0.45,
    -hw * 0.24, 0.04, -hb * 1.1,
    hw * 0.24, 0.04, -hb * 1.1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildAnimatedWildlife(
  wildlife: WildlifeConfig | undefined,
  terrain: TerrainConfig,
  waterLevelY: number | null,
  animatedHooks: AnimatedStructureHook[]
): THREE.InstancedMesh | null {
  if (!wildlife || wildlife.type === 'none' || wildlife.count <= 0) return null;

  const count = Math.min(60, Math.max(4, Math.round(wildlife.count)));
  const speed = THREE.MathUtils.clamp(wildlife.speed || 1.0, 0.2, 3.0);
  const rand = seededRandom(terrain.seed + 503);

  let geometry: THREE.BufferGeometry;
  let material: THREE.MeshStandardMaterial;
  const timeUniform = { value: 0 };

  if (wildlife.type === 'lanterns_floating') {
    geometry = new THREE.CapsuleGeometry(0.18, 0.28, 6, 10);
    material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wildlife.color || '#fbbf24'),
      emissive: new THREE.Color(wildlife.color || '#f59e0b'),
      emissiveIntensity: 1.9,
      roughness: 0.35,
    });
  } else if (wildlife.type === 'drones') {
    geometry = new THREE.OctahedronGeometry(0.32, 0);
    geometry.scale(1.3, 0.42, 1.8);
    material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wildlife.color || '#38bdf8'),
      emissive: new THREE.Color(wildlife.color || '#0ea5e9'),
      emissiveIntensity: 1.4,
      metalness: 0.78,
      roughness: 0.22,
    });
  } else {
    const isButterflies = wildlife.type === 'butterflies';
    geometry = createWingedCreatureGeometry(isButterflies ? 0.36 : 1.05, isButterflies ? 0.22 : 0.62);
    material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wildlife.color || (isButterflies ? '#f59e0b' : '#e2e8f0')),
      roughness: 0.58,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const flapFreq = isButterflies ? 13.5 : 7.8;
    const flapAmp = isButterflies ? 0.72 : 0.42;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWildTime = timeUniform;
      shader.vertexShader =
        `uniform float uWildTime;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float flapPhase = uWildTime * ${flapFreq.toFixed(1)} + float(gl_InstanceID) * 1.93;
        transformed.y += abs(position.x) * sin(flapPhase) * ${flapAmp.toFixed(2)};`
      );
    };
  }

  const instanced = new THREE.InstancedMesh(geometry, material, count);
  instanced.frustumCulled = false;
  instanced.castShadow = wildlife.type === 'birds' || wildlife.type === 'drones';

  interface AgentPath {
    cx: number;
    cz: number;
    rx: number;
    rz: number;
    baseY: number;
    angSpeed: number;
    phase: number;
    scale: number;
  }

  const paths: AgentPath[] = [];
  for (let i = 0; i < count; i++) {
    const cx = (rand() - 0.5) * 44;
    const cz = (rand() - 0.5) * 44;
    const isButterfly = wildlife.type === 'butterflies';
    const isLantern = wildlife.type === 'lanterns_floating';
    const rx = isButterfly ? 2.5 + rand() * 5 : isLantern ? 1.5 + rand() * 4 : 10 + rand() * 24;
    const rz = rx * (0.65 + rand() * 0.65);
    const ground = sampleTerrainHeight(cx, cz, terrain);
    const floor = waterLevelY !== null ? Math.max(ground, waterLevelY) : ground;
    const baseY = isButterfly
      ? floor + 1.2 + rand() * 2.2
      : isLantern
        ? floor + 2.5 + rand() * 14
        : floor + 9.5 + rand() * 11;
    paths.push({
      cx,
      cz,
      rx,
      rz,
      baseY,
      angSpeed: (rand() > 0.3 ? 1 : -1) * (isLantern ? 0.12 + rand() * 0.14 : 0.24 + rand() * 0.22) * speed,
      phase: rand() * Math.PI * 2,
      scale: 0.78 + rand() * 0.45,
    });
  }

  const dummy = new THREE.Object3D();
  animatedHooks.push({
    update: (elapsed: number) => {
      timeUniform.value = elapsed * speed;
      for (let i = 0; i < count; i++) {
        const p = paths[i];
        const a = elapsed * p.angSpeed + p.phase;
        const x = p.cx + Math.cos(a) * p.rx;
        const z = p.cz + Math.sin(a) * p.rz;

        if (wildlife.type === 'lanterns_floating') {
          const rise = ((elapsed * 0.55 * speed + p.phase * 4) % 24) - 4;
          dummy.position.set(
            x + Math.sin(elapsed * 0.7 + i) * 0.6,
            Math.max(1.8, p.baseY + rise),
            z + Math.cos(elapsed * 0.6 + i) * 0.6
          );
          dummy.rotation.set(
            Math.sin(elapsed * 1.1 + i) * 0.08,
            a * 0.3,
            Math.cos(elapsed * 0.9 + i) * 0.08
          );
        } else {
          const dx = -Math.sin(a) * p.rx * p.angSpeed;
          const dz = Math.cos(a) * p.rz * p.angSpeed;
          const y = p.baseY + Math.sin(elapsed * 1.4 + p.phase) * 1.1;
          dummy.position.set(x, y, z);
          dummy.rotation.set(0, Math.atan2(dx, dz), (p.angSpeed >= 0 ? 1 : -1) * 0.18);
        }
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        instanced.setMatrixAt(i, dummy.matrix);
      }
      instanced.instanceMatrix.needsUpdate = true;
    },
  });

  return instanced;
}

