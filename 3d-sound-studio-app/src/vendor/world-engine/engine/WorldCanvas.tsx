import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { VignetteShader } from 'three/addons/shaders/VignetteShader.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type {
  CameraMotionConfig,
  CameraStartConfig,
  SoundOrbConfig,
  WorldBlueprint,
} from '../types/world';
import { sampleTerrainHeight } from './terrainMath';
import {
  createContactShadowTexture,
  createSoftParticleTexture,
  disposeRendererTextureCache,
  getPBRTextureSet,
  type PBRMaterialKind,
} from './proceduralTextures';
import {
  type AnimatedStructureHook,
  buildAnimatedWildlife,
  buildInstancedScatter,
  buildStructureGroup,
} from './structureBuilders';
import type { SpatialAudioEngine } from './spatialAudio';

interface WorldCanvasProps {
  blueprint: WorldBlueprint | null;
  selectedOrbId: string | null;
  cameraMode: 'orbit' | 'explore';
  sunIntensityScale: number;
  particleDensityScale: number;
  audioEngine: SpatialAudioEngine;
  onSelectOrb: (id: string | null) => void;
  onMoveOrb: (id: string, x: number, z: number) => void;
}

interface OrbVisualEntry {
  id: string;
  config: SoundOrbConfig;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  beaconMesh: THREE.Mesh;
  angleOffset: number;
}

const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3Fwd = new THREE.Vector3();
const _vec3Up = new THREE.Vector3();
const _vec3Right = new THREE.Vector3();
const _mouse = new THREE.Vector2();
const _dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

// Disposes geometries, materials, and per-part dynamic textures of world/orb objects without
// freeing shared PBR textures cached in proceduralTextures.ts (freed on unmount).
function disposeDynamicMaterialTextures(mat: THREE.Material): void {
  if (mat instanceof THREE.MeshStandardMaterial) {
    if (mat.map && mat.map.userData?.isDynamicPartTexture) {
      mat.map.dispose();
    }
    if (mat.emissiveMap && mat.emissiveMap !== mat.map && mat.emissiveMap.userData?.isDynamicPartTexture) {
      mat.emissiveMap.dispose();
    }
  }
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) {
          disposeDynamicMaterialTextures(m);
          m.dispose();
        }
      } else if (obj.material) {
        disposeDynamicMaterialTextures(obj.material);
        obj.material.dispose();
      }
    }
  });
}

function selectTerrainTextureKind(bp: WorldBlueprint): {
  kind: PBRMaterialKind;
  normalScale: number;
} {
  switch (bp.terrain.surfaceStyle) {
    case 'urban_asphalt':
      return { kind: 'urban_asphalt', normalScale: 0.85 };
    case 'cobblestone':
      return { kind: 'cobblestone', normalScale: 1.15 };
    case 'sand':
      return { kind: 'sand_ripples', normalScale: 1.15 };
    case 'snow':
      return { kind: 'snow_drift', normalScale: 0.95 };
    case 'grass_earth':
      return { kind: 'meadow_earth', normalScale: 0.95 };
    case 'rock':
      return { kind: 'granite_cliff', normalScale: 1.35 };
    default:
      break;
  }
  if (bp.terrain.type === 'dunes') {
    return { kind: 'sand_ripples', normalScale: 1.15 };
  }
  if (bp.terrain.snowLineY < 1.2) {
    return { kind: 'snow_drift', normalScale: 0.95 };
  }
  if (bp.terrain.type === 'rolling_hills' || bp.terrain.type === 'flat_plaza') {
    return { kind: 'meadow_earth', normalScale: 0.9 };
  }
  return { kind: 'granite_cliff', normalScale: 1.3 };
}

export function WorldCanvas({
  blueprint,
  selectedOrbId,
  cameraMode,
  sunIntensityScale,
  particleDensityScale,
  audioEngine,
  onSelectOrb,
  onMoveOrb,
}: WorldCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const blueprintRef = useRef<WorldBlueprint | null>(blueprint);
  const selectedOrbIdRef = useRef<string | null>(selectedOrbId);
  const cameraModeRef = useRef<'orbit' | 'explore'>(cameraMode);
  const sunScaleRef = useRef<number>(sunIntensityScale);
  const particleScaleRef = useRef<number>(particleDensityScale);
  const onSelectOrbRef = useRef(onSelectOrb);
  const onMoveOrbRef = useRef(onMoveOrb);
  const rebuildWorldRef = useRef<((bp: WorldBlueprint | null) => void) | null>(null);
  const syncOrbsRef = useRef<((orbs: SoundOrbConfig[]) => void) | null>(null);
  const flyCameraRef = useRef<((cam: CameraStartConfig) => void) | null>(null);
  const syncCameraMotionRef = useRef<((cm?: CameraMotionConfig) => void) | null>(null);

  blueprintRef.current = blueprint;
  selectedOrbIdRef.current = selectedOrbId;
  cameraModeRef.current = cameraMode;
  sunScaleRef.current = sunIntensityScale;
  particleScaleRef.current = particleDensityScale;
  onSelectOrbRef.current = onSelectOrb;
  onMoveOrbRef.current = onMoveOrb;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const initialW = container.clientWidth || window.innerWidth;
    const initialH = container.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(initialW, initialH);

    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0b1018');
    scene.fog = new THREE.FogExp2('#0b1018', 0.0085);

    const camera = new THREE.PerspectiveCamera(52, initialW / initialH, 0.15, 440);
    camera.position.set(0, 11, 28);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 5;
    controls.maxDistance = 92;
    controls.target.set(0, 2.5, 0);

    // Lighting Rig
    const hemiLight = new THREE.HemisphereLight('#93c5fd', '#1e293b', 0.72);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#fff7ed', 2.0);
    sunLight.position.set(28, 36, 20);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 155;
    const d = 62;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.025;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight('#bae6fd', 0.4);
    rimLight.position.set(-28, 16, -24);
    scene.add(rimLight);

    // Procedural Sky Dome with atmospheric scattering, solar halo & drifting GPU volumetric clouds
    const skyGeo = new THREE.SphereGeometry(240, 44, 28);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color('#0c1424') },
        horizonColor: { value: new THREE.Color('#1e293b') },
        groundBounceColor: { value: new THREE.Color('#141923') },
        sunDir: { value: new THREE.Vector3(0.4, 0.5, 0.3).normalize() },
        sunColor: { value: new THREE.Color('#fde68a') },
        uTime: { value: 0 },
        uCloudCover: { value: 0.48 },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPos;
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 groundBounceColor;
        uniform vec3 sunDir;
        uniform vec3 sunColor;
        uniform float uTime;
        uniform float uCloudCover;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float fbmCloud(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p = rot * p * 2.03 + vec2(17.1, 31.7);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 sky = mix(horizonColor, topColor, pow(h, 0.56));
          if (dir.y < 0.0) {
            sky = mix(horizonColor, groundBounceColor, clamp(-dir.y * 2.5, 0.0, 1.0));
          }
          vec3 sDir = normalize(sunDir);
          float sunDot = max(dot(dir, sDir), 0.0);
          float horizonBand = pow(1.0 - abs(dir.y), 4.0) * 0.25;
          float sunDisc = smoothstep(0.9974, 0.9994, sunDot);
          float sunMie = pow(sunDot, 10.0) * 0.34 + pow(sunDot, 92.0) * 0.48;
          sky += sunColor * (sunDisc * 1.55 + sunMie + horizonBand * max(sunDot, 0.16));

          if (dir.y > 0.035 && uCloudCover > 0.01) {
            vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.45 + vec2(uTime * 0.012, uTime * 0.005);
            float n = fbmCloud(cloudUv);
            float density = smoothstep(1.0 - uCloudCover * 0.65, 0.88, n) * smoothstep(0.035, 0.24, dir.y);
            vec3 cloudBase = mix(horizonColor * 0.85, vec3(0.94, 0.95, 0.98), clamp(sDir.y * 1.6 + 0.35, 0.18, 0.95));
            vec3 cloudLit = mix(cloudBase, sunColor * 1.15, pow(sunDot, 5.0) * 0.58 + (1.0 - n) * 0.22);
            sky = mix(sky, cloudLit, density * 0.68);
          }

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyDome);

    // Dynamic Sky-Matched PMREM IBL
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    let envTex: THREE.Texture | null = null;

    function updateSkyEnvironment(
      topHex: string,
      horizonHex: string,
      groundHex: string,
      sunDir: THREE.Vector3,
      sunHex: string
    ) {
      const envScene = new THREE.Scene();
      const envSkyMat = skyMat.clone();
      envSkyMat.uniforms.topColor.value.set(topHex);
      envSkyMat.uniforms.horizonColor.value.set(horizonHex);
      envSkyMat.uniforms.groundBounceColor.value.set(groundHex);
      envSkyMat.uniforms.sunDir.value.copy(sunDir);
      envSkyMat.uniforms.sunColor.value.set(sunHex);
      const envMesh = new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), envSkyMat);
      envScene.add(envMesh);
      const nextEnv = pmrem.fromScene(envScene, 0.035).texture;
      envMesh.geometry.dispose();
      envSkyMat.dispose();
      if (envTex) envTex.dispose();
      envTex = nextEnv;
      scene.environment = envTex;
    }

    updateSkyEnvironment(
      '#0b101b',
      '#182234',
      '#111824',
      new THREE.Vector3(0.4, 0.5, 0.3).normalize(),
      '#fde68a'
    );

    // GPU Post-Processing (skipped on software WebGL)
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    if (!isSoftwareGl) {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      composer.setSize(initialW, initialH);
      composer.addPass(new RenderPass(scene, camera));
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(initialW, initialH),
        0.22, // subtle bloom strength so natural textures remain crisp
        0.45,
        0.92 // high threshold so only bright highlights, fire & orbs softly glow
      );
      composer.addPass(bloomPass);
      const vignettePass = new ShaderPass(VignetteShader);
      vignettePass.uniforms.offset.value = 1.02;
      vignettePass.uniforms.darkness.value = 0.72;
      composer.addPass(vignettePass);
      composer.addPass(new OutputPass());
    }

    // Twinkling Starfield
    const starCount = 500;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.15 + Math.random() * 0.85);
      const r = 195;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: '#f8fafc',
      size: 0.72,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    });
    const starField = new THREE.Points(starGeo, starMat);
    scene.add(starField);

    // Dynamic world containers
    const worldGroup = new THREE.Group();
    const orbGroup = new THREE.Group();
    scene.add(worldGroup);
    scene.add(orbGroup);

    // Empty Studio Stage (shown before user runs their first prompt — no hardcoded presets)
    const studioStageGroup = new THREE.Group();
    const stageBundle = getPBRTextureSet(renderer, 'granite_cliff');
    const stageDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(28, 28, 0.2, 64),
      new THREE.MeshStandardMaterial({
        color: '#141b26',
        map: stageBundle.map ?? null,
        normalMap: stageBundle.normalMap,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughnessMap: stageBundle.roughnessMap ?? null,
        roughness: 0.78,
        metalness: 0.18,
      })
    );
    stageDisc.position.y = -0.1;
    stageDisc.receiveShadow = true;
    studioStageGroup.add(stageDisc);

    const gridHelper = new THREE.GridHelper(54, 27, 0x334155, 0x1e293b);
    gridHelper.position.y = 0.02;
    studioStageGroup.add(gridHelper);

    const listenerRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.8, 0.035, 12, 64),
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#d97706'),
        emissiveIntensity: 0.45,
        roughness: 0.3,
        metalness: 0.7,
      })
    );
    listenerRing.rotation.x = Math.PI / 2;
    listenerRing.position.y = 0.04;
    studioStageGroup.add(listenerRing);
    scene.add(studioStageGroup);

    const particleTexture = createSoftParticleTexture();
    const contactShadowTex = createContactShadowTexture();

    let animatedHooks: AnimatedStructureHook[] = [];
    let waterMesh: THREE.Mesh | null = null;
    let waterNormalTex: THREE.Texture | null = null;
    let waterBaseY = 0;
    let waterWaveSpeed = 0.8;
    let particleSystem: THREE.Points | null = null;
    let particleVelocities: Float32Array | null = null;
    let particleMode = 'none';
    let particleSpeed = 1;
    let baseSunIntensity = 1.8;

    const orbVisuals = new Map<string, OrbVisualEntry>();

    // Smooth camera transition & ambient cameraMotion
    let camTransitionActive = false;
    let activeCameraMotion: CameraMotionConfig | null = null;
    let cameraMotionCancelled = false;
    let cameraMotionElapsed = 0;
    const desiredCamPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();

    const cancelTransition = () => {
      camTransitionActive = false;
      cameraMotionCancelled = true;
    };
    controls.addEventListener('start', cancelTransition);

    function syncOrbs(orbs: SoundOrbConfig[]) {
      const bp = blueprintRef.current;
      // Remove orbs no longer present
      for (const [id, entry] of orbVisuals.entries()) {
        if (!orbs.some((o) => o.id === id)) {
          orbGroup.remove(entry.group);
          disposeObjectTree(entry.group);
          orbVisuals.delete(id);
        }
      }

      for (let idx = 0; idx < orbs.length; idx++) {
        const orb = orbs[idx];
        const existing = orbVisuals.get(orb.id);
        const groundY = bp ? sampleTerrainHeight(orb.x, orb.z, bp.terrain) : 0;

        if (existing) {
          existing.config = orb;
          (existing.coreMesh.material as THREE.MeshStandardMaterial).color.set(orb.color);
          (existing.coreMesh.material as THREE.MeshStandardMaterial).emissive.set(orb.color);
          (existing.ringMesh.material as THREE.MeshStandardMaterial).color.set(orb.color);
          (existing.beaconMesh.material as THREE.MeshBasicMaterial).color.set(orb.color);
          existing.group.position.set(orb.x, groundY + orb.yOffset, orb.z);
          existing.beaconMesh.position.y = -orb.yOffset + 0.06;
        } else {
          const g = new THREE.Group();
          g.position.set(orb.x, groundY + orb.yOffset, orb.z);

          const coreMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(orb.color),
            emissive: new THREE.Color(orb.color),
            emissiveIntensity: 0.95,
            roughness: 0.16,
            metalness: 0.25,
          });
          const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 2), coreMat);
          coreMesh.castShadow = true;

          const shellMesh = new THREE.Mesh(
            new THREE.SphereGeometry(0.68, 20, 20),
            new THREE.MeshPhysicalMaterial({
              color: '#ffffff',
              roughness: 0.1,
              metalness: 0.08,
              clearcoat: 1.0,
              transparent: true,
              opacity: 0.24,
              depthWrite: false,
            })
          );

          const ringMesh = new THREE.Mesh(
            new THREE.TorusGeometry(0.92, 0.045, 10, 40),
            new THREE.MeshStandardMaterial({
              color: new THREE.Color(orb.color),
              roughness: 0.25,
              metalness: 0.78,
            })
          );
          ringMesh.rotation.x = Math.PI / 2.4;

          const beaconMesh = new THREE.Mesh(
            new THREE.RingGeometry(0.75, 0.92, 32),
            new THREE.MeshBasicMaterial({
              color: new THREE.Color(orb.color),
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.45,
              depthWrite: false,
            })
          );
          beaconMesh.rotation.x = -Math.PI / 2;
          beaconMesh.position.y = -orb.yOffset + 0.06;

          const shadowPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(2.1, 2.1),
            new THREE.MeshBasicMaterial({
              map: contactShadowTex,
              transparent: true,
              depthWrite: false,
              opacity: 0.5,
            })
          );
          shadowPlane.rotation.x = -Math.PI / 2;
          shadowPlane.position.y = -orb.yOffset + 0.04;

          // Invisible enlarged hit proxy for effortless clicking & dragging
          const hitMesh = new THREE.Mesh(
            new THREE.SphereGeometry(1.15, 12, 12),
            new THREE.MeshBasicMaterial({ visible: false })
          );
          hitMesh.userData.orbId = orb.id;
          hitMesh.layers.enable(1);

          g.add(coreMesh, shellMesh, ringMesh, beaconMesh, shadowPlane, hitMesh);
          orbGroup.add(g);

          orbVisuals.set(orb.id, {
            id: orb.id,
            config: orb,
            group: g,
            hitMesh,
            coreMesh,
            ringMesh,
            beaconMesh,
            angleOffset: idx * 1.37,
          });
        }
      }
    }

    let lastBuiltWorldKey = '';
    function rebuildWorld(bp: WorldBlueprint | null) {
      disposeObjectTree(worldGroup);
      worldGroup.clear();
      if (waterNormalTex) {
        waterNormalTex.dispose();
        waterNormalTex = null;
      }
      animatedHooks = [];
      waterMesh = null;
      particleSystem = null;
      particleVelocities = null;

      if (!bp) {
        lastBuiltWorldKey = '';
        studioStageGroup.visible = true;
        scene.background = new THREE.Color('#0b1018');
        scene.fog = new THREE.FogExp2('#0b1018', 0.008);
        skyMat.uniforms.topColor.value.set('#0b101b');
        skyMat.uniforms.horizonColor.value.set('#182234');
        skyMat.uniforms.groundBounceColor.value.set('#111824');
        starMat.opacity = 0.35;
        sunLight.color.set('#fff7ed');
        baseSunIntensity = 1.8;
        sunLight.intensity = baseSunIntensity;
        hemiLight.color.set('#93c5fd');
        hemiLight.groundColor.set('#1e293b');
        hemiLight.intensity = 0.72;
        updateSkyEnvironment(
          '#0b101b',
          '#182234',
          '#111824',
          new THREE.Vector3(0.4, 0.5, 0.3).normalize(),
          '#fde68a'
        );
        syncOrbs([]);
        return;
      }

      const nextKey = `${bp.title}:${bp.terrain.seed}:${bp.prompt}`;
      const isNewWorld = nextKey !== lastBuiltWorldKey;
      lastBuiltWorldKey = nextKey;

      studioStageGroup.visible = false;

      // Atmosphere & Lighting
      const atmo = bp.atmosphere;
      scene.background = new THREE.Color(atmo.fogColor);
      scene.fog = new THREE.FogExp2(atmo.fogColor, atmo.fogDensity);
      renderer.toneMappingExposure = atmo.exposure;

      const elev = THREE.MathUtils.degToRad(atmo.sunElevationDeg);
      const azim = THREE.MathUtils.degToRad(atmo.sunAzimuthDeg);
      const sunDir = new THREE.Vector3(
        Math.cos(elev) * Math.cos(azim),
        Math.sin(elev),
        Math.cos(elev) * Math.sin(azim)
      ).normalize();

      skyMat.uniforms.topColor.value.set(atmo.skyTopColor);
      skyMat.uniforms.horizonColor.value.set(atmo.skyHorizonColor);
      skyMat.uniforms.groundBounceColor.value.set(atmo.hemiGroundColor);
      skyMat.uniforms.sunDir.value.copy(sunDir);
      skyMat.uniforms.sunColor.value.set(atmo.sunColor);
      skyMat.uniforms.uCloudCover.value = atmo.timeOfDay === 'night' ? 0.28 : 0.56;
      starMat.opacity = atmo.starsOpacity;

      updateSkyEnvironment(
        atmo.skyTopColor,
        atmo.skyHorizonColor,
        atmo.hemiGroundColor,
        sunDir,
        atmo.sunColor
      );

      sunLight.color.set(atmo.sunColor);
      baseSunIntensity = atmo.sunIntensity;
      sunLight.intensity = baseSunIntensity * sunScaleRef.current;
      sunLight.position.copy(sunDir).multiplyScalar(72);

      rimLight.color.set(atmo.skyHorizonColor);
      rimLight.position.set(-sunDir.x * 40, Math.max(12, sunDir.y * 28), -sunDir.z * 40);

      hemiLight.color.set(atmo.hemiSkyColor);
      hemiLight.groundColor.set(atmo.hemiGroundColor);
      hemiLight.intensity = atmo.hemiIntensity;

      // High-Density Procedural PBR Terrain Mesh (200x200) with Slope, Crevice AO, Snow & Wet Shoreline Shading
      const size = 210;
      const segs = 200;
      const terrainGeo = new THREE.PlaneGeometry(size, size, segs, segs);
      terrainGeo.rotateX(-Math.PI / 2);

      const posAttr = terrainGeo.attributes.position;
      const colors = new Float32Array(posAttr.count * 3);
      const cBase = new THREE.Color(bp.terrain.baseColor);
      const cSec = new THREE.Color(bp.terrain.secondaryColor);
      const cPeak = new THREE.Color(bp.terrain.peakColor);
      const cWet = cBase.clone().multiplyScalar(0.5);
      const tmpColor = new THREE.Color();

      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        const vy = sampleTerrainHeight(vx, vz, bp.terrain);
        posAttr.setY(i, vy);
      }
      terrainGeo.computeVertexNormals();

      const waterLevel = bp.water.enabled ? bp.water.levelY : null;
      const normAttr = terrainGeo.attributes.normal;
      for (let i = 0; i < posAttr.count; i++) {
        const vy = posAttr.getY(i);
        const ny = normAttr.getY(i); // 1 = flat, 0 = vertical cliff
        const slopeFactor = THREE.MathUtils.clamp((1 - ny) * 2.5, 0, 1);
        tmpColor.copy(cBase).lerp(cSec, slopeFactor);

        // Subtle valley crevice AO for richer micro-contrast
        if (bp.terrain.heightAmplitude > 1.2) {
          const aoFactor = THREE.MathUtils.clamp(0.84 + (vy / Math.max(4, bp.terrain.heightAmplitude)) * 0.16, 0.72, 1.0);
          tmpColor.multiplyScalar(aoFactor);
        }

        if (vy > bp.terrain.snowLineY - 1.5) {
          const snowBlend = THREE.MathUtils.smoothstep(
            vy,
            bp.terrain.snowLineY - 1.5,
            bp.terrain.snowLineY + 1.8
          );
          const snowSlopeMask = THREE.MathUtils.smoothstep(ny, 0.28, 0.72);
          tmpColor.lerp(cPeak, snowBlend * snowSlopeMask);
        } else {
          const heightRatio = THREE.MathUtils.clamp(
            (vy + 2) / Math.max(4, bp.terrain.heightAmplitude * 1.1),
            0,
            1
          );
          tmpColor.lerp(cPeak, heightRatio * 0.24);
        }

        // Subtle wet shoreline darkening near water/lava/oasis edge
        if (waterLevel !== null && bp.water.style !== 'ice' && bp.water.style !== 'lava') {
          const distFromWater = vy - waterLevel;
          if (distFromWater < 0.55) {
            const wetMask = 1 - THREE.MathUtils.smoothstep(distFromWater, -0.35, 0.55);
            tmpColor.lerp(cWet, wetMask * 0.65);
          }
        }

        colors[i * 3] = tmpColor.r;
        colors[i * 3 + 1] = tmpColor.g;
        colors[i * 3 + 2] = tmpColor.b;
      }
      terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

      const terrainTexChoice = selectTerrainTextureKind(bp);
      const terrainBundle = getPBRTextureSet(renderer, terrainTexChoice.kind);
      const terrainMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: terrainBundle.map ?? null,
        normalMap: terrainBundle.normalMap,
        normalScale: new THREE.Vector2(terrainTexChoice.normalScale, terrainTexChoice.normalScale),
        roughnessMap: terrainBundle.roughnessMap ?? null,
        roughness: bp.terrain.roughness,
        metalness: bp.terrain.metalness,
      });
      const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
      terrainMesh.receiveShadow = true;
      worldGroup.add(terrainMesh);

      // Normal-Mapped Reflective Water / River / Lava / Ice Plane
      if (bp.water.enabled) {
        const wGeo = new THREE.PlaneGeometry(210, 210, 96, 96);
        wGeo.rotateX(-Math.PI / 2);
        const isLava = bp.water.style === 'lava';
        const isIce = bp.water.style === 'ice';

        const baseWaterNorm = getPBRTextureSet(renderer, 'water_normal').normalMap;
        waterNormalTex = baseWaterNorm.clone();
        waterNormalTex.repeat.set(22, 22);
        waterNormalTex.needsUpdate = true;

        const wMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(bp.water.color),
          normalMap: waterNormalTex,
          normalScale: new THREE.Vector2(isIce ? 0.25 : 0.78, isIce ? 0.25 : 0.78),
          roughness: isIce ? 0.14 : isLava ? 0.48 : Math.min(0.14, Math.max(0.04, bp.water.roughness)),
          metalness: isIce ? 0.14 : 0.08,
          clearcoat: isLava ? 0.1 : 1.0,
          clearcoatRoughness: isIce ? 0.18 : 0.04,
          reflectivity: 0.98,
          envMapIntensity: 1.3,
          transparent: !isLava,
          opacity: isLava ? 1 : bp.water.opacity,
          emissive: isLava ? new THREE.Color(bp.water.color) : new THREE.Color('#000000'),
          emissiveIntensity: isLava ? 1.1 : 0,
        });
        waterMesh = new THREE.Mesh(wGeo, wMat);
        waterMesh.position.y = bp.water.levelY;
        waterMesh.receiveShadow = true;
        waterBaseY = bp.water.levelY;
        waterWaveSpeed = bp.water.waveSpeed;
        worldGroup.add(waterMesh);
      }

      // Composite Sculpted PBR 3D Structures with Contact Shadow Grounding
      let accentLightsAdded = 0;
      for (const item of bp.structures) {
        const grp = buildStructureGroup(
          renderer,
          item,
          bp.terrain,
          waterLevel,
          isSoftwareGl,
          animatedHooks,
          contactShadowTex
        );
        worldGroup.add(grp);

        // Add up to 2 subtle real PointLights on GPU near glowing landmarks/lamps for warm night/dusk ambiance
        if (!isSoftwareGl && accentLightsAdded < 2 && item.archetype !== 'campfire') {
          const glowPart = item.parts?.find((p) => p.material === 'emissive_glow');
          const isLitLandmark =
            glowPart ||
            item.archetype === 'city_street_lamp' ||
            item.archetype === 'lantern_post' ||
            item.archetype === 'liberty_monument';
          if (isLitLandmark) {
            const lightColor = glowPart?.color || item.accentColor || '#fbbf24';
            const ptLight = new THREE.PointLight(lightColor, 3.2, 22, 1.8);
            const yOff = glowPart ? glowPart.y * item.scale : 3.2 * item.scale;
            ptLight.position.set(
              item.x,
              sampleTerrainHeight(item.x, item.z, bp.terrain) + Math.min(14, yOff),
              item.z
            );
            worldGroup.add(ptLight);
            accentLightsAdded++;
          }
        }
      }

      // Instanced PBR Scatter
      const scatterMesh = buildInstancedScatter(renderer, bp.scatter, bp.terrain, waterLevel);
      if (scatterMesh) {
        worldGroup.add(scatterMesh);
      }

      // GPU-Flapping Living Wildlife / Sky Lanterns / Drones
      const wildlifeMesh = buildAnimatedWildlife(bp.wildlife, bp.terrain, waterLevel, animatedHooks);
      if (wildlifeMesh) {
        worldGroup.add(wildlifeMesh);
      }

      // Weather / Ambient Particles
      if (bp.particles.type !== 'none' && bp.particles.density > 0) {
        const count = Math.min(1400, Math.round(bp.particles.density * particleScaleRef.current));
        if (count > 0) {
          const pPos = new Float32Array(count * 3);
          const pVel = new Float32Array(count * 3);
          for (let i = 0; i < count; i++) {
            pPos[i * 3] = (Math.random() - 0.5) * 105;
            pPos[i * 3 + 1] = Math.random() * 28 + 0.5;
            pPos[i * 3 + 2] = (Math.random() - 0.5) * 105;

            if (bp.particles.type === 'sandstorm') {
              pVel[i * 3] = 4.5 + Math.random() * 3.0;
              pVel[i * 3 + 1] = (Math.random() - 0.5) * 0.6;
              pVel[i * 3 + 2] = 1.2 + Math.random() * 1.4;
            } else if (bp.particles.type === 'embers' || bp.particles.type === 'bubbles') {
              pVel[i * 3] = (Math.random() - 0.5) * 0.5;
              pVel[i * 3 + 1] = 0.8 + Math.random() * 1.5;
              pVel[i * 3 + 2] = (Math.random() - 0.5) * 0.5;
            } else if (bp.particles.type === 'fireflies') {
              pVel[i * 3] = (Math.random() - 0.5) * 0.8;
              pVel[i * 3 + 1] = (Math.random() - 0.5) * 0.4;
              pVel[i * 3 + 2] = (Math.random() - 0.5) * 0.8;
            } else {
              // snow, rain, leaves
              pVel[i * 3] = (Math.random() - 0.5) * 0.9;
              pVel[i * 3 + 1] = -(bp.particles.type === 'rain' ? 14 : 2.1 + Math.random() * 1.4);
              pVel[i * 3 + 2] = (Math.random() - 0.5) * 0.9;
            }
          }
          const pGeo = new THREE.BufferGeometry();
          pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
          const pMat = new THREE.PointsMaterial({
            color: new THREE.Color(bp.particles.color),
            size: bp.particles.size,
            map: particleTexture,
            transparent: true,
            opacity: bp.particles.type === 'rain' ? 0.55 : 0.82,
            depthWrite: false,
          });
          particleSystem = new THREE.Points(pGeo, pMat);
          particleVelocities = pVel;
          particleMode = bp.particles.type;
          particleSpeed = bp.particles.speed;
          worldGroup.add(particleSystem);
        }
      }

      // Orbs & Camera Transition
      syncOrbs(bp.soundOrbs);
      activeCameraMotion = bp.cameraMotion ?? null;
      if (isNewWorld) {
        desiredCamPos.set(bp.cameraStart.x, bp.cameraStart.y, bp.cameraStart.z);
        desiredTarget.set(bp.cameraStart.targetX, bp.cameraStart.targetY, bp.cameraStart.targetZ);
        camTransitionActive = true;
        cameraMotionCancelled = false;
        cameraMotionElapsed = 0;
      }
    }

    rebuildWorldRef.current = rebuildWorld;
    syncOrbsRef.current = syncOrbs;
    flyCameraRef.current = (cam: CameraStartConfig) => {
      desiredCamPos.set(cam.x, cam.y, cam.z);
      desiredTarget.set(cam.targetX, cam.targetY, cam.targetZ);
      camTransitionActive = true;
      cameraMotionCancelled = false;
      cameraMotionElapsed = 0;
    };
    syncCameraMotionRef.current = (cm?: CameraMotionConfig) => {
      activeCameraMotion = cm ?? null;
      cameraMotionCancelled = false;
      cameraMotionElapsed = 0;
    };

    if (blueprintRef.current) {
      rebuildWorld(blueprintRef.current);
    }

    // Raycasting for Selecting & Dragging Spatial Sound Orbs
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    let draggingOrbId: string | null = null;
    let pointerDownPos = { x: 0, y: 0 };

    const updateMouseNDC = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (cameraModeRef.current === 'explore') return;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      updateMouseNDC(e.clientX, e.clientY);
      raycaster.setFromCamera(_mouse, camera);

      const hitMeshes = Array.from(orbVisuals.values()).map((v) => v.hitMesh);
      const intersects = raycaster.intersectObjects(hitMeshes, false);

      if (intersects.length > 0) {
        const orbId = intersects[0].object.userData.orbId as string;
        const entry = orbVisuals.get(orbId);
        if (entry) {
          draggingOrbId = orbId;
          onSelectOrbRef.current(orbId);
          controls.enabled = false;
          _dragPlane.constant = -entry.group.position.y;
          renderer.domElement.style.cursor = 'grabbing';
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (draggingOrbId) {
        updateMouseNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(_mouse, camera);
        if (raycaster.ray.intersectPlane(_dragPlane, _vec3A)) {
          const clampedX = THREE.MathUtils.clamp(_vec3A.x, -40, 40);
          const clampedZ = THREE.MathUtils.clamp(_vec3A.z, -40, 40);
          onMoveOrbRef.current(draggingOrbId, clampedX, clampedZ);
        }
        return;
      }

      if (cameraModeRef.current === 'explore') return;
      updateMouseNDC(e.clientX, e.clientY);
      raycaster.setFromCamera(_mouse, camera);
      const hitMeshes = Array.from(orbVisuals.values()).map((v) => v.hitMesh);
      const intersects = raycaster.intersectObjects(hitMeshes, false);
      renderer.domElement.style.cursor = intersects.length > 0 ? 'grab' : 'default';
    };

    const onPointerUp = (e: PointerEvent) => {
      if (draggingOrbId) {
        draggingOrbId = null;
        controls.enabled = cameraModeRef.current === 'orbit';
        renderer.domElement.style.cursor = 'default';
        return;
      }

      const distMoved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (distMoved < 4 && cameraModeRef.current === 'orbit') {
        updateMouseNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(_mouse, camera);
        const hitMeshes = Array.from(orbVisuals.values()).map((v) => v.hitMesh);
        const intersects = raycaster.intersectObjects(hitMeshes, false);
        if (intersects.length === 0) {
          onSelectOrbRef.current(null);
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // Keyboard WASD Explore controls
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // Resize Observer
    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (composer) {
        composer.setSize(w, h);
      }
      if (bloomPass) {
        bloomPass.resolution.set(w, h);
      }
    };
    window.addEventListener('resize', handleResize);

    // Animation Loop with Software-WebGL Pacing
    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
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
    }

    function tick() {
      if (disposed) return;
      const delta = Math.min(0.08, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      // Update dynamic sky cloud drift & sun intensity scale
      skyMat.uniforms.uTime.value = elapsed;
      sunLight.intensity = baseSunIntensity * sunScaleRef.current;

      // Smooth camera transition & ambient cameraMotion
      if (camTransitionActive && cameraModeRef.current === 'orbit') {
        const alpha = 1 - Math.exp(-3.4 * delta);
        camera.position.lerp(desiredCamPos, alpha);
        controls.target.lerp(desiredTarget, alpha);
        if (camera.position.distanceTo(desiredCamPos) < 0.15) {
          camTransitionActive = false;
        }
      } else if (
        cameraModeRef.current === 'orbit' &&
        !cameraMotionCancelled &&
        !draggingOrbId &&
        activeCameraMotion &&
        activeCameraMotion.type !== 'none'
      ) {
        const motionSpeed = THREE.MathUtils.clamp(activeCameraMotion.speed ?? 0.5, -2.5, 2.5);
        cameraMotionElapsed += delta * Math.max(0.1, Math.abs(motionSpeed));
        if (activeCameraMotion.type === 'slow_orbit') {
          _vec3A.copy(camera.position).sub(controls.target);
          _vec3A.applyAxisAngle(_vec3Up.set(0, 1, 0), delta * motionSpeed * 0.14);
          camera.position.copy(controls.target).add(_vec3A);
        } else if (
          activeCameraMotion.type === 'tour' &&
          Array.isArray(activeCameraMotion.points) &&
          activeCameraMotion.points.length >= 2
        ) {
          const pts = activeCameraMotion.points;
          const segDuration = 6.0;
          const totalPos = (cameraMotionElapsed / segDuration) % pts.length;
          const idx0 = Math.floor(totalPos) % pts.length;
          const idx1 = (idx0 + 1) % pts.length;
          const rawW = totalPos - Math.floor(totalPos);
          const w = rawW * rawW * (3 - 2 * rawW);
          const p0 = pts[idx0];
          const p1 = pts[idx1];
          camera.position.set(
            THREE.MathUtils.lerp(p0.x, p1.x, w),
            THREE.MathUtils.lerp(p0.y, p1.y, w),
            THREE.MathUtils.lerp(p0.z, p1.z, w)
          );
          controls.target.set(
            THREE.MathUtils.lerp(p0.targetX, p1.targetX, w),
            THREE.MathUtils.lerp(p0.targetY, p1.targetY, w),
            THREE.MathUtils.lerp(p0.targetZ, p1.targetZ, w)
          );
        }
      }

      // Explore WASD walking mode
      if (cameraModeRef.current === 'explore') {
        controls.enabled = false;
        camera.getWorldDirection(_vec3Fwd);
        _vec3Fwd.y = 0;
        _vec3Fwd.normalize();
        _vec3Right.crossVectors(_vec3Fwd, camera.up).normalize();

        const moveSpeed = 12 * delta;
        if (keys.has('KeyW') || keys.has('ArrowUp')) camera.position.addScaledVector(_vec3Fwd, moveSpeed);
        if (keys.has('KeyS') || keys.has('ArrowDown')) camera.position.addScaledVector(_vec3Fwd, -moveSpeed);
        if (keys.has('KeyA') || keys.has('ArrowLeft')) camera.position.addScaledVector(_vec3Right, -moveSpeed);
        if (keys.has('KeyD') || keys.has('ArrowRight')) camera.position.addScaledVector(_vec3Right, moveSpeed);
        if (keys.has('KeyQ')) camera.rotateY(1.4 * delta);
        if (keys.has('KeyE')) camera.rotateY(-1.4 * delta);

        camera.position.x = THREE.MathUtils.clamp(camera.position.x, -55, 55);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z, -55, 55);

        const bp = blueprintRef.current;
        const groundY = bp ? sampleTerrainHeight(camera.position.x, camera.position.z, bp.terrain) : 0;
        const targetEyeY = Math.max(groundY + 2.4, (bp?.water.enabled ? bp.water.levelY + 1.8 : -99));
        camera.position.y = THREE.MathUtils.damp(camera.position.y, targetEyeY, 6, delta);
        controls.target.copy(camera.position).addScaledVector(_vec3Fwd, 6);
      } else {
        controls.enabled = !draggingOrbId;
        controls.update();
      }

      // Animate structure hooks (e.g. spinning wheels, campfires, flapping birds, pulsing cores)
      for (const hook of animatedHooks) {
        hook.update(elapsed, delta);
      }

      // Animate water waves & scrolling normal-map ripples
      if (waterMesh && blueprintRef.current?.water.style !== 'ice') {
        if (waterNormalTex) {
          waterNormalTex.offset.x = (elapsed * waterWaveSpeed * 0.032) % 1;
          waterNormalTex.offset.y = (elapsed * waterWaveSpeed * 0.022) % 1;
        }
        const wPos = waterMesh.geometry.attributes.position;
        for (let i = 0; i < wPos.count; i++) {
          const x = wPos.getX(i);
          const z = wPos.getZ(i);
          const wave =
            Math.sin(x * 0.22 + elapsed * waterWaveSpeed * 1.4) * 0.055 +
            Math.cos(z * 0.26 + elapsed * waterWaveSpeed * 1.1) * 0.045;
          wPos.setY(i, wave);
        }
        wPos.needsUpdate = true;
        waterMesh.position.y = waterBaseY;
      }

      // Animate weather particles
      if (particleSystem && particleVelocities) {
        const pPos = particleSystem.geometry.attributes.position;
        const count = pPos.count;
        const sp = particleSpeed;
        for (let i = 0; i < count; i++) {
          let px = pPos.getX(i) + particleVelocities[i * 3] * delta * sp;
          let py = pPos.getY(i) + particleVelocities[i * 3 + 1] * delta * sp;
          let pz = pPos.getZ(i) + particleVelocities[i * 3 + 2] * delta * sp;

          if (particleMode === 'fireflies') {
            px += Math.sin(elapsed * 1.7 + i) * 0.012;
            py += Math.cos(elapsed * 2.1 + i * 0.5) * 0.008;
            if (py < 0.4) py = 6;
            if (py > 10) py = 1.2;
          } else if (particleMode === 'embers' || particleMode === 'bubbles') {
            if (py > 18) {
              py = 0.4;
              px = (Math.random() - 0.5) * 70;
              pz = (Math.random() - 0.5) * 70;
            }
          } else {
            if (py < -1) {
              py = 25;
              px = (Math.random() - 0.5) * 90;
              pz = (Math.random() - 0.5) * 90;
            }
            if (px > 48) px = -48;
            if (px < -48) px = 48;
          }
          pPos.setXYZ(i, px, py, pz);
        }
        pPos.needsUpdate = true;
      }

      // Animate Spatial Sound Orbs & sync HRTF Audio Panners
      const bp = blueprintRef.current;
      for (const entry of orbVisuals.values()) {
        const { config, group, coreMesh, ringMesh, beaconMesh, angleOffset } = entry;
        const isSelected = selectedOrbIdRef.current === config.id;

        let ox = config.x;
        let oz = config.z;
        if (config.orbitSpeed > 0.02 && config.orbitRadius > 0.05 && draggingOrbId !== config.id) {
          const a = elapsed * config.orbitSpeed + angleOffset;
          ox += Math.cos(a) * config.orbitRadius;
          oz += Math.sin(a) * config.orbitRadius;
        }
        const groundY = bp ? sampleTerrainHeight(ox, oz, bp.terrain) : 0;
        const hoverBob = Math.sin(elapsed * 2.1 + angleOffset) * 0.16;
        const oy = groundY + config.yOffset + hoverBob;

        group.position.set(ox, oy, oz);
        coreMesh.rotation.y += delta * 0.85;
        ringMesh.rotation.z += delta * 0.65;
        beaconMesh.position.y = -config.yOffset - hoverBob + 0.06;

        const targetScale = isSelected ? 1.28 : 1.0;
        const curScale = THREE.MathUtils.damp(group.scale.x, targetScale, 8, delta);
        group.scale.setScalar(curScale);
        (coreMesh.material as THREE.MeshStandardMaterial).emissiveIntensity = config.muted
          ? 0.15
          : isSelected
            ? 1.5
            : 0.85;

        audioEngine.updateOrbPosition(config.id, ox, oy, oz);
      }

      // Sync Web Audio Listener with Camera Position & Orientation
      camera.getWorldDirection(_vec3Fwd);
      _vec3Up.copy(camera.up).applyQuaternion(camera.quaternion);
      _vec3B.copy(camera.position);
      audioEngine.syncListener(
        _vec3B.x,
        _vec3B.y,
        _vec3B.z,
        _vec3Fwd.x,
        _vec3Fwd.y,
        _vec3Fwd.z,
        _vec3Up.x,
        _vec3Up.y,
        _vec3Up.z
      );

      if (isSoftwareGl || !composer) {
        renderer.render(scene, camera);
      } else {
        composer.render();
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      controls.removeEventListener('start', cancelTransition);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      disposeObjectTree(scene);
      disposeRendererTextureCache(renderer);
      if (waterNormalTex) {
        waterNormalTex.dispose();
        waterNormalTex = null;
      }
      particleTexture.dispose();
      contactShadowTex.dispose();
      if (envTex) {
        envTex.dispose();
        envTex = null;
      }
      pmrem.dispose();
      composer?.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [audioEngine]);

  // Rebuild 3D world when blueprint structure composition, terrain, water, or atmosphere changes
  const worldKey = blueprint
    ? JSON.stringify([
        blueprint.title,
        blueprint.terrain,
        blueprint.water,
        blueprint.atmosphere,
        blueprint.particles,
        blueprint.scatter,
        blueprint.wildlife,
        blueprint.structures,
      ])
    : 'empty';

  useEffect(() => {
    rebuildWorldRef.current?.(blueprint);
  }, [worldKey, particleDensityScale]);

  // Smoothly glide camera without tearing down terrain when agent sends set_camera
  const camKey = blueprint?.cameraStart ? JSON.stringify(blueprint.cameraStart) : '';
  useEffect(() => {
    if (blueprint?.cameraStart) {
      flyCameraRef.current?.(blueprint.cameraStart);
    }
  }, [camKey]);

  const camMotionKey = blueprint?.cameraMotion ? JSON.stringify(blueprint.cameraMotion) : '';
  useEffect(() => {
    syncCameraMotionRef.current?.(blueprint?.cameraMotion);
  }, [camMotionKey]);

  // Sync orb visual positions/colors without tearing down terrain
  useEffect(() => {
    if (blueprint) {
      syncOrbsRef.current?.(blueprint.soundOrbs);
    }
  }, [blueprint?.soundOrbs]);

  return (
    <div className="relative w-full h-full">
      <div ref={mountRef} className="w-full h-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#080b10]/95 text-slate-200 z-20">
          <div className="text-center max-w-md px-6">
            <p className="text-base font-semibold">3D-Kontext wird wiederhergestellt</p>
            <p className="mt-2 text-sm text-slate-400">
              Der WebGL-Kontext wurde kurzzeitig unterbrochen und lädt die Bühne neu.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
