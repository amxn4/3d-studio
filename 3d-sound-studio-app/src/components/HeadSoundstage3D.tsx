import { Headphones, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { applyFixedClayShading, clayMaterial } from '../three/clayShading';
import type { RoomAcoustics, SpatialEmitter } from '../types/studio';

interface HeadSoundstage3DProps {
  emitters: SpatialEmitter[];
  selected: SpatialEmitter;
  acoustics: RoomAcoustics;
  onChangeHeadOrientation: (yawDeg: number, pitchDeg: number) => void;
  onToggleFreqMode: () => void;
}

const FRESNEL_VERT = `
varying vec3 vNormalView;
varying vec3 vViewPos;
varying vec3 vLocalPos;
void main() {
  vLocalPos = position;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mvPos.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
}`;

const FRESNEL_FRAG = `
precision highp float;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying vec3 vLocalPos;
uniform vec3 uColorCyan;
uniform vec3 uColorViolet;
uniform float uPulse;

void main() {
  vec3 n = normalize(vNormalView);
  vec3 v = normalize(vViewPos);
  float fres = pow(1.0 - abs(dot(n, v)), 1.9);
  float grad = clamp((vLocalPos.y + 0.5) * 0.9, 0.0, 1.0);
  vec3 col = mix(uColorViolet, uColorCyan, grad);
  float alpha = clamp(0.14 + fres * 0.82 + uPulse * 0.08, 0.08, 0.95);
  gl_FragColor = vec4(col * (0.85 + fres * 0.65), alpha);
}`;

function buildSculptedHeadGroup(): {
  headGroup: THREE.Group;
  headMat: THREE.ShaderMaterial;
} {
  const headGroup = new THREE.Group();

  const headMat = new THREE.ShaderMaterial({
    vertexShader: FRESNEL_VERT,
    fragmentShader: FRESNEL_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColorCyan: { value: new THREE.Color('#38bdf8') },
      uColorViolet: { value: new THREE.Color('#818cf8') },
      uPulse: { value: 0.0 },
    },
  });

  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    wireframe: true,
    transparent: true,
    opacity: 0.14,
  });

  // Cranium + upper face
  const craniumGeom = new THREE.SphereGeometry(0.32, 24, 20);
  craniumGeom.scale(0.84, 1.08, 0.96);
  const cranium = new THREE.Mesh(craniumGeom, headMat);
  cranium.position.set(0, 0.12, 0);
  headGroup.add(cranium);

  const craniumWire = new THREE.Mesh(craniumGeom, wireMat);
  craniumWire.position.copy(cranium.position);
  headGroup.add(craniumWire);

  // Sculpted jaw / chin
  const jawGeom = new THREE.CylinderGeometry(0.21, 0.13, 0.28, 18);
  jawGeom.scale(0.86, 1.0, 0.94);
  const jaw = new THREE.Mesh(jawGeom, headMat);
  jaw.position.set(0, -0.1, 0.03);
  headGroup.add(jaw);

  // Neck
  const neckGeom = new THREE.CylinderGeometry(0.12, 0.15, 0.26, 16);
  const neck = new THREE.Mesh(neckGeom, headMat);
  neck.position.set(0, -0.34, -0.02);
  headGroup.add(neck);

  // Subtle nose bridge facing +Z in local widget preview (so user sees face!)
  const noseGeom = new THREE.ConeGeometry(0.045, 0.14, 10);
  const nose = new THREE.Mesh(noseGeom, headMat);
  nose.rotation.x = Math.PI / 2.2;
  nose.position.set(0, 0.05, 0.29);
  headGroup.add(nose);

  // Binaural ears
  const earGeom = new THREE.TorusGeometry(0.068, 0.018, 8, 18);
  earGeom.rotateY(Math.PI / 2);
  const earL = new THREE.Mesh(earGeom, headMat);
  earL.position.set(-0.27, 0.06, -0.02);
  const earR = new THREE.Mesh(earGeom, headMat);
  earR.position.set(0.27, 0.06, -0.02);
  headGroup.add(earL, earR);

  return { headGroup, headMat };
}

export function HeadSoundstage3D({
  emitters,
  selected,
  acoustics,
  onChangeHeadOrientation,
  onToggleFreqMode,
}: HeadSoundstage3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [freqWide, setFreqWide] = useState(true);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, yaw: 0, pitch: 0 });

  const stateRef = useRef({ emitters, selectedId: selected.id, acoustics });
  stateRef.current = { emitters, selectedId: selected.id, acoustics };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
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
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      36,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      20,
    );
    camera.position.set(0.32, 0.28, 3.05);
    camera.lookAt(0, -0.02, 0);

    // Outer Soundstage geodesic rings (cyan equator + violet/cyan meridians)
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    const sphereShell = new THREE.Mesh(
      new THREE.SphereGeometry(0.96, 28, 20),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.04,
        depthWrite: false,
      }),
    );
    stageGroup.add(sphereShell);

    const eqRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.96, 0.008, 8, 64),
      new THREE.MeshBasicMaterial({
        color: 0x67e8f9,
        transparent: true,
        opacity: 0.48,
      }),
    );
    eqRing.rotation.x = Math.PI / 2;
    stageGroup.add(eqRing);

    const meridianA = new THREE.Mesh(
      new THREE.TorusGeometry(0.96, 0.007, 8, 64),
      new THREE.MeshBasicMaterial({
        color: 0xa78bfa,
        transparent: true,
        opacity: 0.42,
      }),
    );
    stageGroup.add(meridianA);

    const meridianB = new THREE.Mesh(
      new THREE.TorusGeometry(0.96, 0.006, 8, 64),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.34,
      }),
    );
    meridianB.rotation.y = Math.PI / 2;
    stageGroup.add(meridianB);

    const { headGroup, headMat } = buildSculptedHeadGroup();
    headGroup.scale.setScalar(1.04);
    scene.add(headGroup);

    // Model A from the legacy studio replaces the procedural head here in the
    // HRTF widget. The stage keeps model B; only this small head uses A.
    // Baked clay shading keeps it identical under any light, and a draw-in
    // scale keeps the widget framing stable when the file is missing.
    new GLTFLoader().load(
      '/models/bust_a.glb',
      (gltf) => {
        const model = gltf.scene;
        model.traverse((child: THREE.Object3D) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const material of materials) material?.dispose();
          // Baked clay shading: readable relief, identical under any light.
          mesh.geometry = applyFixedClayShading(mesh.geometry);
          mesh.material = clayMaterial();
        });
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        if (!Number.isFinite(size.y) || size.y <= 0) return;
        // Fit inside the 0.96 HRTF sphere so the markers stay outside the head.
        const targetHeight = 1.05;
        model.scale.setScalar(targetHeight / size.y);
        box.setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        model.position.x -= center.x;
        model.position.z -= center.z;
        model.position.y -= center.y;
        headGroup.add(model);
        // Hide the procedural head parts; the group itself still carries the
        // yaw/pitch rotation the widget drives.
        headGroup.children.forEach((child) => {
          if (child !== model) child.visible = false;
        });

        // Facing cue: without a nose or a shadow the bust reads as a blank egg,
        // so a small nose wedge and a ground shadow make the look direction
        // obvious. Both rotate with the head group.
        const nose = new THREE.Mesh(
          new THREE.ConeGeometry(0.035, 0.10, 12),
          new THREE.MeshBasicMaterial({ color: 0x6b7480, toneMapped: false }),
        );
        nose.rotation.x = Math.PI / 2;
        nose.position.set(0, 0.02, 0.30);
        headGroup.add(nose);

        const shadow = new THREE.Mesh(
          new THREE.CircleGeometry(0.30, 32),
          new THREE.MeshBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.42,
            depthWrite: false,
          }),
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.y = -0.50;
        headGroup.add(shadow);
      },
      undefined,
      () => {
        // Keep the procedural head if model A cannot be loaded.
      },
    );

    // Orbiting emitter markers mapped onto the 0.96 radius HRTF soundstage sphere
    const dotPool = new Map<string, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>();
    const syncDots = (list: SpatialEmitter[]) => {
      const wanted = new Set(list.map((e) => e.id));
      for (const [id, item] of dotPool.entries()) {
        if (!wanted.has(id)) {
          stageGroup.remove(item.mesh);
          item.mesh.geometry.dispose();
          item.mat.dispose();
          dotPool.delete(id);
        }
      }
      for (const em of list) {
        if (!dotPool.has(em.id)) {
          const mat = new THREE.MeshBasicMaterial({ color: em.color });
          const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 10), mat);
          stageGroup.add(mesh);
          dotPool.set(em.id, { mesh, mat });
        }
      }
    };

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(handleResize);
    ro.observe(container);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 90);
        }
      };
      frameId = window.setTimeout(poll, 8);
    };

    const tick = () => {
      if (disposed) return;
      const t = clock.getElapsedTime();
      const { emitters: list, selectedId, acoustics: ac } = stateRef.current;
      syncDots(list);

      const targetYaw = (-ac.headYawDeg * Math.PI) / 180;
      const targetPitch = (ac.headPitchDeg * Math.PI) / 180;
      headGroup.rotation.y += (targetYaw - headGroup.rotation.y) * 0.16;
      headGroup.rotation.x += (targetPitch - headGroup.rotation.x) * 0.16;

      headMat.uniforms.uPulse.value = 0.5 + 0.5 * Math.sin(t * 2.2);
      if (ac.hrtfModel === 'Objekt') {
        headMat.uniforms.uColorCyan.value.set('#c084fc');
      } else {
        headMat.uniforms.uColorCyan.value.set('#38bdf8');
      }

      const r = 0.96;
      list.forEach((em) => {
        const dot = dotPool.get(em.id);
        if (!dot) return;
        const az = ((em.azimuth - ac.headYawDeg) * Math.PI) / 180;
        const el = (em.elevation * Math.PI) / 180;
        const horiz = Math.cos(el) * r;
        dot.mesh.position.set(
          Math.sin(az) * horiz,
          Math.sin(el) * r,
          -Math.cos(az) * horiz,
        );
        const isSel = em.id === selectedId;
        dot.mesh.scale.setScalar(isSel ? 1.45 + Math.sin(t * 4) * 0.2 : 0.72);
        dot.mat.color.set(em.color);
      });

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
      ro.disconnect();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Derived XYZ coordinates of selected emitter relative to listener head
  const azRad = ((selected.azimuth - acoustics.headYawDeg) * Math.PI) / 180;
  const elRad = (selected.elevation * Math.PI) / 180;
  const relX = (Math.sin(azRad) * Math.cos(elRad) * selected.distance).toFixed(1);
  const relY = (Math.sin(elRad) * selected.distance).toFixed(1);
  const relZ = (-Math.cos(azRad) * Math.cos(elRad) * selected.distance).toFixed(1);

  return (
    <div className="mt-3 pt-3 border-t border-white/[0.06]">
      {/* Header matching HRTF Binaural Engine */}
      <div className="flex items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1.5 text-[9px] font-semibold tracking-[0.16em] uppercase text-[#7c8fa3]">
          <Headphones className="w-3 h-3 text-[#38bdf8]" />
          <span>HRTF Binaural Engine</span>
        </div>
        <button
          type="button"
          onClick={() => onChangeHeadOrientation(0, 0)}
          title="Kopfausrichtung zurücksetzen"
          className="w-[20px] h-[20px] grid place-items-center rounded-[5px] text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.05] cursor-pointer"
        >
          <RotateCcw className="w-2.5 h-2.5" />
        </button>
      </div>

      {/* Soundstage 3D Head Viewport */}
      <div className="rounded-[10px] border border-white/[0.075] bg-gradient-to-b from-[#0d131d] to-[#090d14] p-2 flex flex-col gap-2">
        <div className="flex items-center justify-between text-[8.5px] tracking-[0.14em] uppercase text-[#6e8196]">
          <span>Soundstage</span>
          <span className="font-mono-tabular text-[#9fb2c6]">
            Yaw {acoustics.headYawDeg >= 0 ? '+' : ''}
            {Math.round(acoustics.headYawDeg)}°
          </span>
        </div>

        <div
          ref={containerRef}
          title="Ziehen zum Drehen · Doppelklick = Front"
          onPointerDown={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            setDragging(true);
            dragStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              yaw: acoustics.headYawDeg,
              pitch: acoustics.headPitchDeg,
            };
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            const dx = e.clientX - dragStartRef.current.x;
            const dy = e.clientY - dragStartRef.current.y;
            const nextYaw = Math.max(-180, Math.min(180, Math.round(dragStartRef.current.yaw + dx * 0.9)));
            const nextPitch = Math.max(-35, Math.min(35, Math.round(dragStartRef.current.pitch + dy * 0.45)));
            onChangeHeadOrientation(nextYaw, nextPitch);
          }}
          onPointerUp={(e) => {
            if (dragging) {
              (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
              setDragging(false);
            }
          }}
          onDoubleClick={() => onChangeHeadOrientation(0, 0)}
          className="relative w-full h-[126px] rounded-[7px] bg-[#070a10] border border-white/[0.045] overflow-hidden cursor-grab active:cursor-grabbing"
        />

        {/* Compact XYZ + Freq Mode Footer */}
        <div className="grid grid-cols-3 gap-1.5 text-[8.5px]">
          {[
            { axis: 'X', val: relX },
            { axis: 'Y', val: relY },
            { axis: 'Z', val: relZ },
          ].map((item) => (
            <div
              key={item.axis}
              className="flex items-center justify-between px-1.5 py-1 rounded-[5px] bg-white/[0.03] border border-white/[0.055]"
            >
              <span className="text-[#4f6072] font-semibold">{item.axis}</span>
              <span className="font-mono-tabular text-[#cbd5e1]">{item.val}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[8.5px] tracking-[0.06em] text-[#6e8196]">Freq Mode</span>
          <button
            type="button"
            onClick={() => {
              setFreqWide((f) => !f);
              onToggleFreqMode();
            }}
            aria-label="Freq Mode umschalten"
            className="flex items-center gap-1.5 cursor-pointer"
          >
            <span className="text-[8.5px] font-mono-tabular text-[#9fb2c6]">
              {freqWide ? 'HRTF' : 'Full'}
            </span>
            <span
              className={`relative w-[26px] h-[14px] rounded-full transition-colors ${
                freqWide ? 'bg-sky-400/35 border border-sky-400/50' : 'bg-white/[0.1] border border-white/[0.12]'
              }`}
            >
              <span
                className={`absolute top-[2px] w-[8px] h-[8px] rounded-full transition-all ${
                  freqWide ? 'left-[14px] bg-[#38bdf8]' : 'left-[2px] bg-[#94a3b8]'
                }`}
              />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
