import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BLOOP_THREE_FRAG, BLOOP_THREE_VERT, deriveOrbPalette } from '../gl/orbShaderSource';
import type { CameraPreset, SceneEnvironmentId, SpatialEmitter } from '../types/studio';
import {
  getAnimatedSpherical,
  pathPoseAt,
  LISTENER_HEIGHT,
  sphericalToWorld,
  worldXZToAzimuthDistance,
} from '../utils/spatialMath';
import { createSceneEnvironment, type ProceduralEnvironmentRig } from './sceneEnvironments';

export interface RoomShape {
  widthM: number;
  depthM: number;
  heightM: number;
}

interface SpatialStageCanvasProps {
  /** Room enclosure that rises around the existing stage. */
  room?: RoomShape;
  /** Increment to replay the wall-rise animation. */
  roomRiseKey?: number;
  /** Show the halo ring around the listener head. */
  ringVisible?: boolean;
  /** Free orbit, slow cinematic auto-orbit, or a first-person view from the head. */
  cameraMode?: 'free' | 'cinematic' | 'first-person';
  /** Walkable listener pose (Game mode). Overrides the fixed centre position. */
  walker?: { x: number; z: number; y: number; yawDeg: number; vehicle?: { speed: number } | null } | null;
  /** Imported models to place in the scene. */
  models?: Array<{ assetId: string; name: string; x: number; z: number; scale: number }>;
  /** Resolves an imported model id to a cloneable object. */
  resolveModel?: (assetId: string) => Promise<THREE.Object3D | null>;
  /** Drag an imported model on the floor plane. */
  onMoveModel?: (assetId: string, x: number, z: number) => void;
  /** Reports the live camera pose, e.g. so a shot can be captured from it. */
  onCameraPose?: (pose: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } }) => void;
  /** Reports the WebGL canvas so a recorder can capture it. */
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
  /** While set, the camera follows this pose instead of user input. */
  playbackPose?: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov: number } | null;
  emitters: SpatialEmitter[];
  selectedId: string;
  sceneEnvironment: SceneEnvironmentId;
  isPlaying: boolean;
  elapsedSeconds: number;
  headYawDeg: number;
  headPitchDeg: number;
  cameraPreset: CameraPreset;
  cameraTrigger: number;
  channelLevels: Record<string, number>;
  onSelectEmitter: (id: string) => void;
  onDragEmitterXZ: (id: string, azimuth: number, distance: number, elevation?: number) => void;
}

interface EmitterNodeRig {
  root: THREE.Group;
  /** Visible keyframe path: a line through the keys plus a marker per key. */
  pathGroup: THREE.Group;
  pathPoints: THREE.Mesh[];
  pathKey: string;
  orbGroup: THREE.Group;
  bloopMesh: THREE.Mesh;
  bloopMat: THREE.ShaderMaterial;
  avatarMesh: THREE.Mesh;
  avatarMat: THREE.MeshBasicMaterial;
  avatarTex: THREE.CanvasTexture | null;
  avatarSrcKey: string;
  glowMesh: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  pulseRingA: THREE.Mesh;
  pulseRingB: THREE.Mesh;
  pulseMatA: THREE.MeshBasicMaterial;
  pulseMatB: THREE.MeshBasicMaterial;
  tetherLine: THREE.Line;
  tetherGeom: THREE.BufferGeometry;
  floorMarker: THREE.Group;
  floorRingMat: THREE.MeshBasicMaterial;
  hitMesh: THREE.Mesh;
  currentPos: THREE.Vector3;
  smoothLevel: number;
  smoothAvg: number;
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  perspective: { pos: [0, 4.8, 8.4], target: [0, 1.15, 0] },
  top: { pos: [0, 11.4, 0.01], target: [0, 0.6, 0] },
  side: { pos: [9.0, 2.3, 0], target: [0, 1.25, 0] },
  listener: { pos: [0, 1.8, 1.35], target: [0, 1.35, -3.6] },
};

const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -LISTENER_HEIGHT);
const _intersectPt = new THREE.Vector3();

function createAzimuthDialTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  const radii = [125, 225, 325, 425, 488];
  radii.forEach((r, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle =
      idx === radii.length - 1 ? 'rgba(56, 189, 248, 0.34)' : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = idx === radii.length - 1 ? 2 : 1.4;
    ctx.stroke();
  });

  for (let deg = 0; deg < 360; deg += 5) {
    const rad = ((deg - 90) * Math.PI) / 180;
    const isMajor = deg % 30 === 0;
    const isMid = deg % 15 === 0;
    const inner = isMajor ? 454 : isMid ? 468 : 476;
    const outer = 488;

    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * inner, cy + Math.sin(rad) * inner);
    ctx.lineTo(cx + Math.cos(rad) * outer, cy + Math.sin(rad) * outer);
    ctx.strokeStyle =
      deg === 0
        ? 'rgba(56, 189, 248, 0.92)'
        : isMajor
          ? 'rgba(221, 229, 238, 0.38)'
          : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = isMajor ? 2.4 : 1.2;
    ctx.stroke();
  }

  const labels: Array<{ deg: number; text: string; highlight?: boolean }> = [
    { deg: 0, text: '0° FRONT', highlight: true },
    { deg: 90, text: '+90° R' },
    { deg: 180, text: '180° REAR' },
    { deg: 270, text: '-90° L' },
  ];

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 22px "JetBrains Mono", monospace';

  labels.forEach(({ deg, text, highlight }) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    const r = 434;
    ctx.save();
    ctx.translate(cx + Math.cos(rad) * r, cy + Math.sin(rad) * r);
    ctx.fillStyle = highlight ? 'rgba(56, 189, 248, 0.95)' : 'rgba(180, 198, 218, 0.52)';
    ctx.fillText(text, 0, 0);
    ctx.restore();
  });

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 410);
  ctx.lineTo(cx, cy + 410);
  ctx.moveTo(cx - 410, cy);
  ctx.lineTo(cx + 410, cy);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAniso;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.85)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.68)');
  grad.addColorStop(0.38, 'rgba(255, 255, 255, 0.22)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCircularAvatarTexture(
  avatarUrl: string,
  ringColor: string,
  onReady?: () => void,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const paint = (img?: HTMLImageElement) => {
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.42;
    ctx.clearRect(0, 0, size, size);

    // Outer colored ring glow
    ctx.save();
    ctx.shadowColor = ringColor;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#0a0f18';
    ctx.fill();
    ctx.restore();

    // Circular clipped portrait
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    if (img) {
      const side = Math.min(img.width, img.height);
      const sx = (img.width - side) / 2;
      const sy = (img.height - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#141c28';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    ctx.restore();

    // Crisp colored luminous ring border
    ctx.beginPath();
    ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 6;
    ctx.stroke();

    // Inner bright specular highlight rim
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    tex.needsUpdate = true;
    onReady?.();
  };

  paint();
  if (avatarUrl) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => paint(img);
    img.src = avatarUrl;
  }

  return tex;
}


/**
 * Bake a light-independent "studio clay" shade into vertex colours.
 * Shading is computed once from the geometry normals against a fixed key
 * direction, so the bust looks identical regardless of scene lighting.
 */
function applyFixedClayShading(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = source.clone();
  const position = geometry.getAttribute('position');
  if (!position) return geometry;
  const normal = geometry.getAttribute('normal');
  if (!normal) geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');

  // Neutral grey clay, matching the legacy stage bust tone.
  const base = new THREE.Color(0x9ca3ad);
  const keyDir = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
  const fillDir = new THREE.Vector3(-0.5, 0.15, -0.6).normalize();

  const colors = new Float32Array(position.count * 3);
  const n = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    n.fromBufferAttribute(normals, i).normalize();
    const key = Math.max(0, n.dot(keyDir));
    const fill = Math.max(0, n.dot(fillDir));
    // 0.52 ambient floor keeps the silhouette readable, key light shapes it.
    const shade = 0.52 + key * 0.42 + fill * 0.12;
    const clamped = Math.min(1.16, shade);
    colors[i * 3] = base.r * clamped;
    colors[i * 3 + 1] = base.g * clamped;
    colors[i * 3 + 2] = base.b * clamped;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function buildListenerRig(maxAniso: number): {
  group: THREE.Group;
  headRig: THREE.Group;
  haloRing: THREE.Mesh;
  dialDisc: THREE.Mesh;
  domeWire: THREE.LineSegments;
  textures: THREE.Texture[];
  headCore: THREE.Mesh | null;
  eyeRing: THREE.Mesh;
  zoneSpheres: THREE.Mesh[];
  disposeBust: () => void;
} {
  const group = new THREE.Group();
  const headRig = new THREE.Group();
  group.add(headRig);
  const textures: THREE.Texture[] = [];

  const shadowTex = createContactShadowTexture();
  textures.push(shadowTex);
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.8, 2.8),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    }),
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.01;
  group.add(contactShadow);

  const headCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.23, 36, 28),
    new THREE.MeshPhysicalMaterial({
      color: 0x131924,
      metalness: 0.42,
      roughness: 0.26,
      clearcoat: 0.65,
      clearcoatRoughness: 0.14,
    }),
  );
  headCore.name = 'listener-head-proxy';
  headCore.scale.set(0.86, 1.08, 0.96);
  headCore.position.y = LISTENER_HEIGHT;
  headCore.castShadow = true;
  headRig.add(headCore);

  // Proxy ears only render if the bust fails to load.
  const proxyMetal = new THREE.MeshPhysicalMaterial({
    color: 0x526074,
    metalness: 0.85,
    roughness: 0.28,
    anisotropy: 0.6,
  });
  const earGeom = new THREE.CylinderGeometry(0.085, 0.085, 0.048, 28);
  earGeom.rotateZ(Math.PI / 2);
  const leftEar = new THREE.Mesh(earGeom, proxyMetal);
  leftEar.position.set(-0.21, LISTENER_HEIGHT, 0);
  const rightEar = new THREE.Mesh(earGeom, proxyMetal);
  rightEar.position.set(0.21, LISTENER_HEIGHT, 0);
  headRig.add(leftEar, rightEar);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.02, 0.05),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    }),
  );
  visor.position.set(0, LISTENER_HEIGHT + 0.02, -0.21);
  headRig.add(visor);

  const haloRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.52, 0.009, 14, 72),
    new THREE.MeshStandardMaterial({
      color: 0x4b5c70,
      metalness: 0.78,
      roughness: 0.28,
    }),
  );
  haloRing.position.y = LISTENER_HEIGHT;
  haloRing.rotation.x = Math.PI / 2 - 0.14;
  headRig.add(haloRing);

  const dialTex = createAzimuthDialTexture(maxAniso);
  textures.push(dialTex);
  const dialDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(13.8, 13.8),
    new THREE.MeshBasicMaterial({
      map: dialTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  dialDisc.rotation.x = -Math.PI / 2;
  dialDisc.position.y = 0.015;
  group.add(dialDisc);

  const domeWire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(7.2, 2)),
    new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.045,
      depthWrite: false,
    }),
  );
  domeWire.position.y = 0.45;
  group.add(domeWire);

  // --- Ported from the legacy 3D Sound Studio studio stage (bust + eye-level ring + two zones) ---
  // Thin ring exactly at eye height: the "line around the eyes" of the old stage.
  const eyeRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.42, 0.005, 8, 96),
    new THREE.MeshBasicMaterial({
      color: 0x8b5cf6,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    }),
  );
  eyeRing.rotation.x = Math.PI / 2;
  eyeRing.position.y = LISTENER_HEIGHT;
  headRig.add(eyeRing);

  // Two wireframe reference spheres around the head (1 m near-field, 2 m guide).
  const zoneSpheres: THREE.Mesh[] = [];
  // Proportions follow the legacy stage: guide sphere ~0.83 x bust height,
  // near-field sphere ~half of that again.
  const zoneSpecs: Array<[number, number, number]> = [
    [0.55, 0x8b5cf6, 0.075],
    [1.10, 0x5b6080, 0.055],
  ];
  for (const [radius, color, opacity] of zoneSpecs) {
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 32, 22),
      new THREE.MeshBasicMaterial({
        color,
        wireframe: true,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
    );
    sphere.position.y = LISTENER_HEIGHT;
    group.add(sphere);
    zoneSpheres.push(sphere);
  }

  // Photoreal bust from the legacy engine replaces the stylized proxy head.
  let bust: THREE.Object3D | null = null;
  const disposeBust = () => {
    if (!bust) return;
    headRig.remove(bust);
    bust.traverse((child: THREE.Object3D) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry?.dispose();
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          if ((value as THREE.Texture | undefined)?.isTexture) (value as THREE.Texture).dispose();
        }
        material.dispose();
      }
    });
    bust = null;
  };

  const loader = new GLTFLoader();
  const loadBust = () => {
    disposeBust();
    headCore.visible = true;
    leftEar.visible = true;
    rightEar.visible = true;
    visor.visible = true;
    loader.load(
    '/models/bust_b.glb',
    (gltf) => {
      const model = gltf.scene;
      model.traverse((child: THREE.Object3D) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        // Bake a fixed studio-clay shading into vertex colours, then render the
        // bust unlit. The result is an identical mid grey under every light
        // setup: scene lights, tone mapping and the environment map cannot
        // brighten or tint it any more.
        mesh.geometry = applyFixedClayShading(mesh.geometry);
        const replacement = new THREE.MeshBasicMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          toneMapped: false,
        });
        for (const material of materials) material?.dispose();
        mesh.material = replacement;
      });
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      if (!Number.isFinite(size.y) || size.y <= 0) return;

      // bust_b is the version with shoulders and chest, so the whole model is
      // much taller than the bare head. Align it the way the legacy stage did:
      // anchor the eye line on the listener height, and let the chest run down
      // to the base instead of scaling the total height blindly (which buried
      // the torso inside the plinth).
      // On bust_b the eye line sits ~25% below the crown, so anchoring the
      // total height to 1.85 m puts the eyes on the listener plane while the
      // chest still reaches down to the grid.
      const EYE_FROM_TOP = 0.25;
      const BASE_Y = 0.06;
      const totalHeight = (LISTENER_HEIGHT - BASE_Y) / (1 - EYE_FROM_TOP);
      const scale = totalHeight / size.y;
      model.scale.setScalar(scale);

      box.setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      model.position.y = BASE_Y - box.min.y;
      model.position.x -= center.x;
      model.position.z -= center.z;
      headRig.add(model);
      bust = model;
      headCore.visible = false;
      leftEar.visible = false;
      rightEar.visible = false;
      visor.visible = false;
    },
    undefined,
    () => {
      // Keep the procedural proxy head visible if the model cannot load.
    },
    );
  };
  loadBust();

  return { group, headRig, haloRing, dialDisc, domeWire, textures, headCore, eyeRing, zoneSpheres, disposeBust };
}

function buildEmitterRig(emitter: SpatialEmitter, glowTex: THREE.Texture): EmitterNodeRig {
  const root = new THREE.Group();
  const orbGroup = new THREE.Group();
  root.add(orbGroup);
  // Keyframe path lives in world space, not in the moving orb group, otherwise it
  // would drag along with the orb it is supposed to describe.
  const pathGroup = new THREE.Group();
  pathGroup.renderOrder = -1;

  const baseColor = new THREE.Color(emitter.color);
  const pal = deriveOrbPalette(emitter.color);

  // Soft back-aura behind billboarded Bloop Orb
  const glowMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: baseColor,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const glowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), glowMat);
  glowMesh.renderOrder = 2;
  orbGroup.add(glowMesh);

  // Exact fluid Bloop Orb ShaderMaterial billboard matching left panel orbs
  const bloopMat = new THREE.ShaderMaterial({
    vertexShader: BLOOP_THREE_VERT,
    fragmentShader: BLOOP_THREE_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: emitter.seed * 3.1 },
      uLevel: { value: 0.3 },
      uAvg: { value: 0.25 },
      uState: { value: 1.0 },
      uColMain: { value: new THREE.Vector3(...pal.main) },
      uColLow: { value: new THREE.Vector3(...pal.low) },
      uColMid: { value: new THREE.Vector3(...pal.mid) },
      uColHigh: { value: new THREE.Vector3(...pal.high) },
      uWater: { value: 0.55 },
      uScale: { value: 1.0 },
      uOpacity: { value: 1.0 },
    },
  });
  const bloopMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), bloopMat);
  bloopMesh.renderOrder = 3;
  orbGroup.add(bloopMesh);

  // Circular portrait billboard for Character emitters
  const avatarSrcKey = emitter.kind === 'character' ? `${emitter.avatarUrl ?? ''}|${emitter.color}` : '';
  const avatarTex =
    emitter.kind === 'character' && emitter.avatarUrl
      ? createCircularAvatarTexture(emitter.avatarUrl, emitter.color)
      : null;
  const avatarMat = new THREE.MeshBasicMaterial({
    map: avatarTex,
    transparent: true,
    depthWrite: false,
  });
  const avatarMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.76), avatarMat);
  avatarMesh.renderOrder = 4;
  avatarMesh.visible = emitter.kind === 'character';
  bloopMesh.visible = emitter.kind !== 'character';
  orbGroup.add(avatarMesh);

  const pulseMatA = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pulseMatB = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pulseRingA = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.296, 48), pulseMatA);
  const pulseRingB = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.296, 48), pulseMatB);
  pulseRingA.rotation.x = -Math.PI / 2;
  pulseRingB.rotation.x = -Math.PI / 2;
  orbGroup.add(pulseRingA, pulseRingB);

  const hitMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.48, 12, 12),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hitMesh.layers.set(1);
  hitMesh.userData.emitterId = emitter.id;
  orbGroup.add(hitMesh);

  const tetherGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -1, 0),
  ]);
  const tetherLine = new THREE.Line(
    tetherGeom,
    new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.28,
    }),
  );
  root.add(tetherLine);

  const floorMarker = new THREE.Group();
  const floorRingMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const floorRing = new THREE.Mesh(new THREE.RingGeometry(0.19, 0.22, 36), floorRingMat);
  floorRing.rotation.x = -Math.PI / 2;
  const floorDot = new THREE.Mesh(
    new THREE.CircleGeometry(0.046, 20),
    new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    }),
  );
  floorDot.rotation.x = -Math.PI / 2;
  floorMarker.add(floorRing, floorDot);
  floorMarker.position.y = 0.025;
  root.add(floorMarker);

  const initialWorld = sphericalToWorld(emitter.azimuth, emitter.elevation, emitter.distance);
  const currentPos = new THREE.Vector3(initialWorld.x, initialWorld.y, initialWorld.z);
  orbGroup.position.copy(currentPos);

  return {
    root,
    orbGroup,
    bloopMesh,
    bloopMat,
    avatarMesh,
    avatarMat,
    avatarTex,
    avatarSrcKey,
    glowMesh,
    glowMat,
    pulseRingA,
    pulseRingB,
    pulseMatA,
    pulseMatB,
    tetherLine,
    tetherGeom,
    pathGroup,
    pathPoints: [] as THREE.Mesh[],
    pathKey: '',
    floorMarker,
    floorRingMat,
    hitMesh,
    currentPos,
    smoothLevel: 0.28,
    smoothAvg: 0.22,
  };
}

/**
 * Creates the four room walls as one group inside the host scene.
 * Walls are pivoted on the floor edge so `scale.y` grows them upward, which is
 * what produces the "rising out of the flat stage" animation.
 */
function createRoomRig(
  scene: THREE.Scene,
  shape: RoomShape,
): { walls: THREE.Mesh[]; group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();

  const wallMat = new THREE.MeshBasicMaterial({
    color: 0x2a5f8a,
    transparent: true,
    opacity: 0.12,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x6fdcff,
    transparent: true,
    opacity: 0.95,
  });

  const makeWall = (length: number, position: THREE.Vector3, rotY: number) => {
    const geometry = new THREE.PlaneGeometry(length, shape.heightM);
    geometry.translate(0, shape.heightM / 2, 0);
    // Each wall needs its own material instance for the cutaway fade.
    const mesh = new THREE.Mesh(geometry, wallMat.clone());
    mesh.position.copy(position);
    mesh.rotation.y = rotY;
    mesh.scale.y = 0.001;
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMat));
    group.add(mesh);
    return mesh;
  };

  const walls = [
    makeWall(shape.widthM, new THREE.Vector3(0, 0, -shape.depthM / 2), 0),
    makeWall(shape.widthM, new THREE.Vector3(0, 0, shape.depthM / 2), 0),
    makeWall(shape.depthM, new THREE.Vector3(-shape.widthM / 2, 0, 0), Math.PI / 2),
    makeWall(shape.depthM, new THREE.Vector3(shape.widthM / 2, 0, 0), Math.PI / 2),
  ];
  // Outward normal per wall, used for the cutaway fade.
  walls[0].userData.outward = new THREE.Vector3(0, 0, -1);
  walls[1].userData.outward = new THREE.Vector3(0, 0, 1);
  walls[2].userData.outward = new THREE.Vector3(-1, 0, 0);
  walls[3].userData.outward = new THREE.Vector3(1, 0, 0);

  scene.add(group);
  return {
    walls,
    group,
    dispose: () => {
      scene.remove(group);
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        (mesh.geometry as THREE.BufferGeometry | undefined)?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else material?.dispose();
      });
    },
  };
}

export function SpatialStageCanvas({
  room,
  roomRiseKey = 0,
  ringVisible = true,
  cameraMode = 'free',
  walker = null,
  models = [],
  resolveModel,
  onMoveModel,
  onCameraPose,
  onCanvasReady,
  playbackPose = null,
  emitters,
  selectedId,
  sceneEnvironment,
  isPlaying,
  elapsedSeconds,
  headYawDeg,
  headPitchDeg,
  cameraPreset,
  cameraTrigger,
  channelLevels,
  onSelectEmitter,
  onDragEmitterXZ,
}: SpatialStageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  // True only when the context could never be created (no recovery possible).
  const [webglFatal, setWebglFatal] = useState(false);
  const roomRef = useRef<{ walls: THREE.Mesh[]; dispose: () => void } | null>(null);
  const ringRef = useRef<THREE.Mesh | null>(null);
  const listenerGroupRef = useRef<THREE.Group | null>(null);
  const syncModelsRef = useRef<(() => void) | null>(null);
  const onCanvasReadyRef = useRef(onCanvasReady);
  onCanvasReadyRef.current = onCanvasReady;
  const modelsRef = useRef(models);
  modelsRef.current = models;
  const resolveModelRef = useRef(resolveModel);
  resolveModelRef.current = resolveModel;
  const onMoveModelRef = useRef(onMoveModel);
  onMoveModelRef.current = onMoveModel;
  const onCameraPoseRef = useRef(onCameraPose);
  const emittersRef = useRef(emitters);
  emittersRef.current = emitters;
  onCameraPoseRef.current = onCameraPose;
  const playbackPoseRef = useRef(playbackPose);
  playbackPoseRef.current = playbackPose;
  const headRigRef = useRef<THREE.Group | null>(null);
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;
  const walkerRef = useRef(walker);
  walkerRef.current = walker;
  const cinematicAngleRef = useRef(0);
  const sceneRef = useRef<THREE.Scene | null>(null);

  const propsRef = useRef({
    emitters,
    selectedId,
    sceneEnvironment,
    isPlaying,
    elapsedSeconds,
    headYawDeg,
    headPitchDeg,
    channelLevels,
    onSelectEmitter,
    onDragEmitterXZ,
  });
  propsRef.current = {
    emitters,
    selectedId,
    sceneEnvironment,
    isPlaying,
    elapsedSeconds,
    headYawDeg,
    headPitchDeg,
    channelLevels,
    onSelectEmitter,
    onDragEmitterXZ,
  };

  const cameraTransitionRef = useRef<{ active: boolean; preset: CameraPreset }>({
    active: false,
    preset: cameraPreset,
  });

  // Re-sync imported models when the placement list changes.
  const modelsKey = models.map((m) => `${m.assetId}@${m.x},${m.z},${m.scale}`).join('|');
  useEffect(() => {
    // The stage owns the sync function; expose it through a ref set below.
    syncModelsRef.current?.();
  }, [modelsKey]);

  // Ring visibility is a plain display flag; no scene rebuild needed.
  useEffect(() => {
    const ring = ringRef.current;
    if (ring) ring.visible = ringVisible;
  }, [ringVisible]);

  useEffect(() => {
    if (cameraTrigger > 0) {
      cameraTransitionRef.current = { active: true, preset: cameraPreset };
    }
  }, [cameraPreset, cameraTrigger]);

  // Rebuild the room only when its NUMBERS change.
  // `room` is a fresh object on every render, so depending on the object itself
  // rebuilt thirteen walls on every keystroke — that pressure is what pushed the
  // WebGL context over the edge.
  const roomKey = room ? `${room.widthM}:${room.depthM}:${room.heightM}` : '';
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !room) return;

    roomRef.current?.dispose();
    const rig = createRoomRig(scene, room);
    roomRef.current = { walls: rig.walls, dispose: rig.dispose };

    const startedAt = performance.now();
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (performance.now() - startedAt) / 1100);
      const eased = t < 1 ? 1 - Math.pow(1 - t, 4) : 1;
      for (const wall of rig.walls) wall.scale.y = Math.max(0.001, eased);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, roomRiseKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        // 'high-performance' makes software renderers (SwiftShader in headless
        // Chromium) drop the context almost immediately. Only ask for it when a
        // real GPU is behind the context.
        powerPreference: isSoftwareGl ? 'default' : 'high-performance',
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: true,
      });
    } catch {
      setWebglError('WebGL2 viewport unavailable.');
      setWebglFatal(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      // preventDefault is what allows the browser to fire 'restored' later.
      // Without it the context is gone for good and the stage stays black.
      e.preventDefault();
      setWebglError('WebGL context paused — wird wiederhergestellt …');
    };
    const onContextRestored = () => {
      setWebglError(null);
      // Geometry lives in three.js objects, so a restored context only needs a
      // repaint; the loop picks this up on its next frame.
      renderer?.resetState?.();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    // Blank backdrop: a flat clear colour, no atmospheric fog, no editorial diorama.
    scene.background = new THREE.Color(0x080b11);
    scene.fog = null;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      46,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      80,
    );
    camera.position.set(...CAMERA_PRESETS.perspective.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.perspective.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 2.0;
    controls.maxDistance = 60.0;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.update();

    controls.addEventListener('start', () => {
      cameraTransitionRef.current.active = false;
    });

    const hemiLight = new THREE.HemisphereLight(0x6b86b8, 0x070a10, 0.52);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xdbeafe, 1.12);
    keyLight.position.set(5.5, 9.5, 6.0);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 28;
    const d = 8.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.68);
    rimLight.position.set(-6.0, 5.0, -7.5);
    scene.add(rimLight);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const {
      group: listenerGroup,
      headRig,
      haloRing,
      dialDisc,
      domeWire,
      textures: rigTextures,
    } = buildListenerRig(maxAniso);
    listenerGroupRef.current = listenerGroup;
    headRigRef.current = headRig;
    ringRef.current = haloRing;
    const glowTex = createSoftGlowTexture();
    rigTextures.push(glowTex);
    scene.add(listenerGroup);

    let envRig: ProceduralEnvironmentRig | null = null;
    const syncEnvironment = (nextEnv: SceneEnvironmentId) => {
      if (envRig && envRig.id === nextEnv) return;
      if (envRig) {
        scene.remove(envRig.group);
        envRig.dispose();
        envRig = null;
      }
      envRig = createSceneEnvironment(nextEnv, maxAniso);
      scene.add(envRig.group);
      const fog = envRig.fogDensity > 0 ? new THREE.FogExp2(envRig.fogColor, envRig.fogDensity) : null;
      scene.fog = fog;
      // One shared blank stage now, so the polar dial and dome stay identical.
      dialDisc.position.y = 0.015;
      (dialDisc.material as THREE.MeshBasicMaterial).opacity = 1.0;
      (domeWire.material as THREE.LineBasicMaterial).opacity = 0.045;
    };
    syncEnvironment(propsRef.current.sceneEnvironment);

    // The room is (re)built by its own effect so slider changes take effect.

    // Imported models: reconcile on every change, disposed when removed.
    const modelRigs = new Map<string, { object: THREE.Object3D; key: string }>();
    let disposedModels = false;

    const syncModels = async () => {
      const resolve = resolveModelRef.current;
      const currentModels = modelsRef.current;
      if (!resolve) return;
      const wanted = new Map(currentModels.map((model) => [model.assetId, model]));
      for (const [assetId, rig] of modelRigs.entries()) {
        if (!wanted.has(assetId)) {
          scene.remove(rig.object);
          rig.object.traverse((child) => {
            const mesh = child as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.geometry?.dispose();
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            materials.forEach((material) => material?.dispose?.());
          });
          modelRigs.delete(assetId);
        }
      }
      for (const model of currentModels) {
        const key = `${model.x}:${model.z}:${model.scale}`;
        const existing = modelRigs.get(model.assetId);
        if (existing && existing.key === key) continue;
        if (existing) {
          scene.remove(existing.object);
          modelRigs.delete(model.assetId);
        }
        const object = await resolve(model.assetId);
        if (!object || disposedModels) continue;
        object.position.set(model.x, 0, model.z);
        object.scale.multiplyScalar(Math.max(0.05, Math.min(50, model.scale)));
        object.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          // Share the emitter picking layer so the same raycaster can grab it.
          mesh.layers.enable(1);
          mesh.userData.modelAssetId = model.assetId;
        });
        scene.add(object);
        modelRigs.set(model.assetId, { object, key });
      }
    };
    syncModelsRef.current = () => {
      void syncModels();
    };
    void syncModels();

    const rigs = new Map<string, EmitterNodeRig>();
    const hitMeshes: THREE.Object3D[] = [];

    const syncRigPool = (list: SpatialEmitter[]) => {
      const wanted = new Set(list.map((e) => e.id));
      for (const [id, rig] of rigs.entries()) {
        if (!wanted.has(id)) {
          scene.remove(rig.root);
          scene.remove(rig.pathGroup);
          for (const marker of rig.pathPoints) {
            marker.geometry.dispose();
            (marker.material as THREE.Material).dispose();
          }
          rig.pathGroup.traverse((child) => {
            const line = child as THREE.Line;
            if (line.isLine) {
              line.geometry?.dispose();
              (line.material as THREE.Material)?.dispose?.();
            }
          });
          const idx = hitMeshes.indexOf(rig.hitMesh);
          if (idx >= 0) hitMeshes.splice(idx, 1);
          rigs.delete(id);
        }
      }
      for (const em of list) {
        if (!rigs.has(em.id)) {
          const rig = buildEmitterRig(em, glowTex);
          rigs.set(em.id, rig);
          hitMeshes.push(rig.hitMesh);
          scene.add(rig.root);
          scene.add(rig.pathGroup);
        }
      }
    };

    syncRigPool(propsRef.current.emitters);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // The recorder needs the canvas regardless of GPU path, so this must not sit
    // inside the GPU-only branch.
    onCanvasReadyRef.current?.(renderer.domElement);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let draggingId: string | null = null;
    let draggingModelId: string | null = null;
    let pointerDownPos = { x: 0, y: 0 };
    let dragStartElev = 0;
    let lastHoverCheck = 0;

    const updateNdc = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      updateNdc(e);
      pointerDownPos = { x: e.clientX, y: e.clientY };
      raycaster.setFromCamera(pointerNdc, camera);
      // Models are checked first so a big prop cannot hide behind an orb.
      const modelTargets = [...modelRigs.values()].map((rig) => rig.object);
      const modelHits = modelTargets.length
        ? raycaster.intersectObjects(modelTargets, true)
        : [];
      const modelHit = modelHits.find((hit) => hit.object.userData.modelAssetId);
      if (modelHit) {
        draggingModelId = modelHit.object.userData.modelAssetId as string;
        controls.enabled = false;
        _dragPlane.constant = 0;
        renderer.domElement.style.cursor = 'grabbing';
        return;
      }
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.emitterId as string | undefined;
        if (hitId) {
          draggingId = hitId;
          controls.enabled = false;
          propsRef.current.onSelectEmitter(hitId);
          const em = propsRef.current.emitters.find((x) => x.id === hitId);
          dragStartElev = em?.elevation ?? 0;
          const targetRig = rigs.get(hitId);
          if (targetRig) {
            _dragPlane.constant = -targetRig.currentPos.y;
          }
          renderer.domElement.style.cursor = 'grabbing';
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      updateNdc(e);
      if (draggingModelId) {
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(_dragPlane, _intersectPt)) {
          onMoveModelRef.current?.(draggingModelId, _intersectPt.x, _intersectPt.z);
        }
        return;
      }
      if (draggingId) {
        if (e.shiftKey) {
          const dy = pointerDownPos.y - e.clientY;
          const em = propsRef.current.emitters.find((x) => x.id === draggingId);
          if (em) {
            const nextElev = Math.max(-85, Math.min(85, Math.round(dragStartElev + dy * 0.45)));
            propsRef.current.onDragEmitterXZ(draggingId, em.azimuth, em.distance, nextElev);
          }
          return;
        }
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(_dragPlane, _intersectPt)) {
          const { azimuth, distance } = worldXZToAzimuthDistance(_intersectPt.x, _intersectPt.z);
          propsRef.current.onDragEmitterXZ(draggingId, azimuth, distance);
        }
        return;
      }
      const now = performance.now();
      if (now - lastHoverCheck < 45) return;
      lastHoverCheck = now;
      raycaster.setFromCamera(pointerNdc, camera);
      const modelTargetsHover = [...modelRigs.values()].map((rig) => rig.object);
      const overModel =
        modelTargetsHover.length > 0 &&
        raycaster.intersectObjects(modelTargetsHover, true).length > 0;
      if (overModel) {
        renderer.domElement.style.cursor = 'move';
        return;
      }
      const hits = raycaster.intersectObjects(hitMeshes, false);
      renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
    };

    const onPointerUp = (e: PointerEvent) => {
      if (draggingModelId) {
        draggingModelId = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
        return;
      }
      if (draggingId) {
        const distMoved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        if (distMoved < 4) {
          propsRef.current.onSelectEmitter(draggingId);
        }
        draggingId = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.1);
      const wallElapsed = clock.getElapsedTime();

      const {
        emitters: currentEmitters,
        selectedId: curSelectedId,
        sceneEnvironment: curEnvId,
        isPlaying: playing,
        elapsedSeconds: audioElapsed,
        headYawDeg: curYaw,
        headPitchDeg: curPitch,
        channelLevels: levels,
      } = propsRef.current;

      syncEnvironment(curEnvId);
      envRig?.update(wallElapsed, delta);
      syncRigPool(currentEmitters);
      haloRing.rotation.z = wallElapsed * 0.18;
      headRig.rotation.y = THREE.MathUtils.damp(
        headRig.rotation.y,
        (-curYaw * Math.PI) / 180,
        10,
        delta,
      );
      headRig.rotation.x = THREE.MathUtils.damp(
        headRig.rotation.x,
        (curPitch * Math.PI) / 180,
        10,
        delta,
      );
      const anySolo = currentEmitters.some((e) => e.solo);

      currentEmitters.forEach((em, idx) => {
        const rig = rigs.get(em.id);
        if (!rig) return;

        const isSelected = em.id === curSelectedId;
        const audible = !em.muted && (!anySolo || em.solo);
        const meterLevel = levels[em.id] ?? 0;

        // A keyframe path wins over the generic motion pattern, exactly like the
        // audio engine — otherwise the orb would sit still while the sound moves.
        const animated = em.spatialPath && em.spatialPath.length > 0
          ? pathPoseAt(em.spatialPath, audioElapsed, {
              azimuth: em.azimuth,
              elevation: em.elevation,
              distance: em.distance,
            })
          : getAnimatedSpherical(
              em.azimuth,
              em.elevation,
              em.distance,
              em.motion,
              em.motionSpeed,
              audioElapsed,
            );
        const worldPos = sphericalToWorld(animated.azimuth, animated.elevation, animated.distance);
        _vecA.set(worldPos.x, worldPos.y, worldPos.z);

        // ---- keyframe path: line through the keys plus one marker per key ----
        const pathKey = `${em.spatialPath?.length ?? 0}:${(em.spatialPath ?? [])
          .map((k) => `${k.t}|${Math.round(k.azimuth)}|${Math.round(k.elevation)}|${k.distance.toFixed(1)}`)
          .join(',')}`;
        if (rig.pathKey !== pathKey) {
          rig.pathKey = pathKey;
          // rebuild geometry only when the path actually changed
          for (const marker of rig.pathPoints) {
            rig.pathGroup.remove(marker);
            marker.geometry.dispose();
            (marker.material as THREE.Material).dispose();
          }
          rig.pathPoints = [];
          const existingLine = rig.pathGroup.getObjectByName('pathLine') as THREE.Line | undefined;
          if (existingLine) {
            rig.pathGroup.remove(existingLine);
            existingLine.geometry.dispose();
            (existingLine.material as THREE.Material).dispose();
          }

          const keys = [...(em.spatialPath ?? [])].sort((a, b) => a.t - b.t);
          if (keys.length > 0) {
            // A smooth curve through the sampled positions, so the drawn line is
            // exactly the route the engine will play (same interpolation).
            const samples: THREE.Vector3[] = [];
            const t0 = keys[0].t;
            const t1 = keys[keys.length - 1].t;
            const steps = Math.max(24, keys.length * 24);
            for (let i = 0; i <= steps; i += 1) {
              const t = t0 + ((t1 - t0) * i) / steps;
              const pose = pathPoseAt(keys, t, {
                azimuth: em.azimuth,
                elevation: em.elevation,
                distance: em.distance,
              });
              const world = sphericalToWorld(pose.azimuth, pose.elevation, pose.distance);
              samples.push(new THREE.Vector3(world.x, world.y, world.z));
            }
            const geometry = new THREE.BufferGeometry().setFromPoints(samples);
            const line = new THREE.Line(
              geometry,
              new THREE.LineBasicMaterial({
                color: new THREE.Color(em.color),
                transparent: true,
                opacity: 0.55,
                depthWrite: false,
              }),
            );
            line.name = 'pathLine';
            rig.pathGroup.add(line);

            for (const key of keys) {
              const world = sphericalToWorld(key.azimuth, key.elevation, key.distance);
              const marker = new THREE.Mesh(
                new THREE.OctahedronGeometry(0.085, 0),
                new THREE.MeshBasicMaterial({
                  color: new THREE.Color(em.color),
                  transparent: true,
                  opacity: 0.95,
                }),
              );
              marker.position.set(world.x, world.y, world.z);
              rig.pathPoints.push(marker);
              rig.pathGroup.add(marker);
            }
          }
        }
        // Only the selected orb shows its route; otherwise the stage turns into
        // a pile of lines once a few sounds move.
        rig.pathGroup.visible = isSelected && !em.muted;

        const dampRate = draggingId === em.id ? 28 : 9;
        rig.currentPos.x = THREE.MathUtils.damp(rig.currentPos.x, _vecA.x, dampRate, delta);
        rig.currentPos.y = THREE.MathUtils.damp(rig.currentPos.y, _vecA.y, dampRate, delta);
        rig.currentPos.z = THREE.MathUtils.damp(rig.currentPos.z, _vecA.z, dampRate, delta);

        const floatY = audible ? Math.sin(wallElapsed * 2.1 + idx * 1.1) * 0.035 : 0;
        rig.orbGroup.position.set(rig.currentPos.x, rig.currentPos.y + floatY, rig.currentPos.z);

        // Billboard Bloop Orb, Character Avatar, and soft aura toward camera
        rig.bloopMesh.quaternion.copy(camera.quaternion);
        rig.avatarMesh.quaternion.copy(camera.quaternion);
        rig.glowMesh.quaternion.copy(camera.quaternion);

        const isChar = em.kind === 'character';
        rig.bloopMesh.visible = !isChar;
        rig.avatarMesh.visible = isChar;

        if (isChar && em.avatarUrl) {
          const nextKey = `${em.avatarUrl}|${em.color}`;
          if (rig.avatarSrcKey !== nextKey) {
            rig.avatarSrcKey = nextKey;
            rig.avatarTex?.dispose();
            rig.avatarTex = createCircularAvatarTexture(em.avatarUrl, em.color);
            rig.avatarMat.map = rig.avatarTex;
            rig.avatarMat.needsUpdate = true;
          }
          rig.avatarMat.opacity = audible ? (isSelected ? 1.0 : 0.96) : 0.36;
        }

        const targetLvl = audible ? Math.max(0.18, meterLevel) : 0.05;
        rig.smoothLevel += (targetLvl - rig.smoothLevel) * 0.18;
        rig.smoothAvg += (rig.smoothLevel - rig.smoothAvg) * 0.04;

        const targetScale = (isSelected ? 1.24 : 0.98) + (playing && audible ? rig.smoothLevel * 0.16 : 0);
        const nextScale = THREE.MathUtils.damp(rig.bloopMesh.scale.x, targetScale, 12, delta);
        rig.bloopMesh.scale.setScalar(nextScale);
        rig.avatarMesh.scale.setScalar(nextScale);
        rig.glowMesh.scale.setScalar(nextScale * (isSelected ? 1.18 : 0.94));

        const pal = deriveOrbPalette(em.color);
        rig.bloopMat.uniforms.uTime.value = wallElapsed + em.seed * 3.1;
        rig.bloopMat.uniforms.uLevel.value = rig.smoothLevel;
        rig.bloopMat.uniforms.uAvg.value = rig.smoothAvg;
        rig.bloopMat.uniforms.uState.value = isSelected || playing ? 1.0 : 0.0;
        rig.bloopMat.uniforms.uColMain.value.set(...pal.main);
        rig.bloopMat.uniforms.uColLow.value.set(...pal.low);
        rig.bloopMat.uniforms.uColMid.value.set(...pal.mid);
        rig.bloopMat.uniforms.uColHigh.value.set(...pal.high);
        rig.bloopMat.uniforms.uOpacity.value = audible ? (isSelected ? 1.0 : 0.95) : 0.36;

        rig.glowMat.color.set(em.color);
        rig.glowMat.opacity = !audible
          ? 0.04
          : (isSelected ? 0.32 : 0.14) + (playing ? rig.smoothLevel * 0.16 : 0);

        const waveSpeed = playing && audible ? 0.85 + meterLevel * 0.45 : 0.28;
        const phaseA = (wallElapsed * waveSpeed + idx * 0.37) % 1;
        const phaseB = (phaseA + 0.5) % 1;
        const spreadFactor = 1 + (em.spread / 100) * 0.9;
        rig.pulseRingA.scale.setScalar((1 + phaseA * 1.65) * spreadFactor);
        rig.pulseRingB.scale.setScalar((1 + phaseB * 1.65) * spreadFactor);

        const baseOpacity = !audible ? 0 : isSelected ? 0.48 : playing ? 0.32 : 0.12;
        rig.pulseMatA.color.set(em.color);
        rig.pulseMatB.color.set(em.color);
        rig.pulseMatA.opacity = (1 - phaseA) * baseOpacity;
        rig.pulseMatB.opacity = (1 - phaseB) * baseOpacity;

        const posAttr = rig.tetherGeom.attributes.position as THREE.BufferAttribute;
        posAttr.setXYZ(0, rig.currentPos.x, rig.currentPos.y + floatY - 0.26, rig.currentPos.z);
        posAttr.setXYZ(1, rig.currentPos.x, 0.025, rig.currentPos.z);
        posAttr.needsUpdate = true;

        rig.floorMarker.position.set(rig.currentPos.x, 0.025, rig.currentPos.z);
        rig.floorMarker.scale.setScalar(isSelected ? 1.28 : 1.0);
        rig.floorRingMat.color.set(em.color);
        rig.floorRingMat.opacity = !audible ? 0.15 : isSelected ? 0.88 : 0.44;
      });

      if (cameraTransitionRef.current.active) {
        const presetCfg = CAMERA_PRESETS[cameraTransitionRef.current.preset];
        _camGoalPos.set(...presetCfg.pos);
        _camGoalTarget.set(...presetCfg.target);

        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, 6, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, 6, delta);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, 6, delta);

        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, 6, delta);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, 6, delta);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, 6, delta);

        if (
          camera.position.distanceTo(_camGoalPos) < 0.03 &&
          _vecB.copy(controls.target).distanceTo(_camGoalTarget) < 0.03
        ) {
          cameraTransitionRef.current.active = false;
        }
      }

      // In walk mode the head rig travels with the listener, so the visual and the
      // acoustic listener never drift apart.
      if (walkerRef.current && headRigRef.current) {
        headRigRef.current.position.set(0, 0, 0);
      }

      // Cutaway: the walls facing the camera would hide the orbs, so they fade
      // to a faint outline while the far walls stay readable. This keeps the
      // normal stage view usable instead of putting the camera inside a box.
      const roomWalls = roomRef.current?.walls ?? [];
      if (roomWalls.length > 0) {
        for (const wall of roomWalls) {
          const outward = wall.userData.outward as THREE.Vector3 | undefined;
          if (!outward) continue;
          // Vector from room centre to camera.
          _vecA.set(camera.position.x, 0, camera.position.z).normalize();
          const facing = outward.dot(_vecA);
          const material = wall.material as THREE.MeshBasicMaterial;
          const target = facing > 0.25 ? 0.035 : 0.12;
          material.opacity += (target - material.opacity) * Math.min(1, delta * 6);
        }
      }

      // Camera modes, mirroring the reference engine's FREE / CINEMATIC /
      // 1ST-PERSON cycle.
      if (cameraModeRef.current === 'cinematic') {
        // Slow automatic orbit around the listener, independent of the mouse.
        cinematicAngleRef.current += delta * 0.18;
        const radius = 8.4;
        camera.position.x = Math.sin(cinematicAngleRef.current) * radius;
        camera.position.z = Math.cos(cinematicAngleRef.current) * radius;
        camera.position.y = 4.8;
        controls.target.set(0, 1.15, 0);
        controls.enabled = false;
      } else if (walkerRef.current) {
        // Walk mode: the camera stands in the moving listener.
        const walker = walkerRef.current;
        const yaw = (walker.yawDeg * Math.PI) / 180;
        controls.enabled = false;
        // The eye height follows the walker, so jumping lifts the view.
        const eye = walker.y;
        camera.position.set(walker.x, eye, walker.z);
        controls.target.set(
          walker.x + Math.sin(yaw) * 3,
          eye - 0.05,
          walker.z - Math.cos(yaw) * 3,
        );
        if (listenerGroupRef.current) {
          listenerGroupRef.current.visible = false;
        }
      } else if (cameraModeRef.current === 'first-person') {
        // Sit at the eyes and look outward. The head model is hidden, otherwise
        // the camera sits inside its geometry and the view is a grey wall.
        controls.enabled = false;
        if (listenerGroupRef.current) listenerGroupRef.current.visible = false;
        camera.position.set(0, LISTENER_HEIGHT, 0.12);
        const yaw = (propsRef.current.headYawDeg * Math.PI) / 180;
        const pitch = (propsRef.current.headPitchDeg * Math.PI) / 180;
        controls.target.set(
          Math.sin(yaw) * Math.cos(pitch) * 4,
          LISTENER_HEIGHT - Math.sin(pitch) * 4,
          Math.cos(yaw) * Math.cos(pitch) * 4,
        );
      } else {
        controls.enabled = true;
        if (listenerGroupRef.current) listenerGroupRef.current.visible = true;
      }

      // Film playback overrides everything else so a shot list plays back exactly.
      const playback = playbackPoseRef.current;
      if (playback) {
        camera.position.set(playback.position.x, playback.position.y, playback.position.z);
        controls.target.set(playback.target.x, playback.target.y, playback.target.z);
        if (Math.abs(camera.fov - playback.fov) > 0.01) {
          camera.fov = playback.fov;
          camera.updateProjectionMatrix();
        }
        controls.enabled = false;
      }

      controls.update();
      // Project the orbs to screen space for the HUD/tests; cheap and only when
      // something asked for it.
      if (typeof window !== 'undefined' && (window as unknown as { __needOrbProjection?: boolean }).__needOrbProjection) {
        const rect = renderer.domElement.getBoundingClientRect();
        const projected: Record<string, { x: number; y: number; distance: number; azimuth: number }> = {};
        for (const em of emittersRef.current) {
          const rig = rigs.get(em.id);
          if (!rig) continue;
          _vecB.copy(rig.currentPos).project(camera);
          projected[em.id] = {
            x: Math.round(rect.left + ((_vecB.x + 1) / 2) * rect.width),
            y: Math.round(rect.top + ((1 - _vecB.y) / 2) * rect.height),
            distance: em.distance,
            azimuth: em.azimuth,
          };
        }
        (window as unknown as { __orbProjection?: unknown }).__orbProjection = projected;
      }
      onCameraPoseRef.current?.({
        position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        target: { x: controls.target.x, y: controls.target.y, z: controls.target.z },
      });
      if (walkerRef.current && container.dataset.walkerY !== String(walkerRef.current.y)) {
        container.dataset.walkerY = String(walkerRef.current.y);
      }
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      onCanvasReadyRef.current?.(null);
      disposedModels = true;
      for (const rig of modelRigs.values()) scene.remove(rig.object);
      modelRigs.clear();
      controls.dispose();
      roomRef.current?.dispose();
      envRig?.dispose();
      envTarget.dispose();
      rigTextures.forEach((t) => t.dispose());
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material.dispose();
          }
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // A hard failure (no context at creation) replaces the view. A temporary loss
  // must NOT unmount the canvas — removing it from the DOM makes the browser
  // unable to ever restore the context, which is exactly what happened before.
  if (webglError && webglFatal) {
    return (
      <div className="w-full h-full flex items-center justify-center text-[#7c8fa3] text-xs">
        {webglError}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full select-none" />
      {webglError && !webglFatal && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-[6px] border border-amber-400/40 bg-[#1a1508]/90 px-2.5 py-1 text-[10px] text-amber-200">
            {webglError}
          </span>
        </div>
      )}
    </div>
  );
}
