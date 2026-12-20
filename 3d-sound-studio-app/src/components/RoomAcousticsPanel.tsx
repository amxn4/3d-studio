import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * Room & acoustics module.
 *
 * Visual behaviour: the room starts as a flat footprint and its walls rise into
 * a full enclosure with a spring-like ease. Dimensions are in metres and drive
 * the actual geometry, so changing width/depth/height rebuilds the box visibly.
 *
 * This renders the room only. Acoustic computation is intentionally not computed
 * here — the ported 3D Sound Studio acoustics module consumes these dimensions once wired.
 */
export interface RoomDimensions {
  widthM: number;
  depthM: number;
  heightM: number;
}

interface RoomAcousticsPanelProps {
  dimensions: RoomDimensions;
  onChangeDimensions: (next: RoomDimensions) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const LIMITS = {
  widthM: { min: 3, max: 60 },
  depthM: { min: 3, max: 60 },
  heightM: { min: 2, max: 20 },
};

const PRESETS: Array<{ name: string; dimensions: RoomDimensions }> = [
  { name: 'Konzerthalle', dimensions: { widthM: 32.4, depthM: 22.1, heightM: 14.8 } },
  { name: 'Studio A', dimensions: { widthM: 8.2, depthM: 6.4, heightM: 3.2 } },
  { name: 'Kathedrale', dimensions: { widthM: 26, depthM: 48, heightM: 18 } },
  { name: 'Kammer', dimensions: { widthM: 5.4, depthM: 4.2, heightM: 2.6 } },
];

function volumeOf(d: RoomDimensions): number {
  return d.widthM * d.depthM * d.heightM;
}

/** Rough RT60 via Sabine — a display estimate, not a measured value. */
function estimateRt60(d: RoomDimensions): number {
  const volume = volumeOf(d);
  const surface = 2 * (d.widthM * d.depthM + d.widthM * d.heightM + d.depthM * d.heightM);
  const absorption = 0.22; // placeholder average; the acoustic engine replaces this
  return Math.max(0.1, (0.161 * volume) / Math.max(1, surface * absorption));
}

export function RoomAcousticsPanel({
  dimensions,
  onChangeDimensions,
  collapsed,
  onToggleCollapse,
}: RoomAcousticsPanelProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const roomRef = useRef<{ group: THREE.Group; walls: THREE.Mesh[] } | null>(null);
  const [riseKey, setRiseKey] = useState(0);
  const [showMetrics, setShowMetrics] = useState(true);

  // Build / rebuild the room geometry when dimensions change.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || collapsed) return;

    const width = mount.clientWidth;
    const height = mount.clientHeight;
    if (width < 20 || height < 20) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / Math.max(1, height), 0.1, 500);

    const { widthM, depthM, heightM } = dimensions;
    const span = Math.max(widthM, depthM, heightM);
    camera.position.set(span * 1.05, heightM * 0.9 + span * 0.55, span * 1.25);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, heightM * 0.4, 0);
    controls.enablePan = false;
    controls.minDistance = span * 0.7;
    controls.maxDistance = span * 4;
    controls.update();

    scene.add(new THREE.AmbientLight(0x88a0c0, 1.1));
    const key = new THREE.DirectionalLight(0xdceaff, 1.6);
    key.position.set(span * 0.6, heightM * 2, span * 0.5);
    scene.add(key);

    // Floor: the flat canvas the walls rise from.
    const floorGeo = new THREE.PlaneGeometry(widthM, depthM);
    const floor = new THREE.Mesh(
      floorGeo,
      new THREE.MeshBasicMaterial({ color: 0x0d1622, transparent: true, opacity: 0.92 }),
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const grid = new THREE.GridHelper(
      Math.max(widthM, depthM),
      Math.max(4, Math.round(Math.max(widthM, depthM) / 2)),
      0x2f4a63,
      0x1a2733,
    );
    grid.position.y = 0.01;
    scene.add(grid);

    // Walls start flat on the floor and rise to full height.
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0x2a5f8a,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x53c8ff, transparent: true, opacity: 0.85 });

    const makeWall = (w: number, h: number, position: THREE.Vector3, rotY: number) => {
      const geometry = new THREE.PlaneGeometry(w, h);
      geometry.translate(0, h / 2, 0); // pivot at the floor edge so it can rise
      const mesh = new THREE.Mesh(geometry, wallMat);
      mesh.position.copy(position);
      mesh.rotation.y = rotY;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMat);
      mesh.add(edges);
      return mesh;
    };

    const walls = [
      makeWall(widthM, heightM, new THREE.Vector3(0, 0, -depthM / 2), 0),
      makeWall(widthM, heightM, new THREE.Vector3(0, 0, depthM / 2), 0),
      makeWall(depthM, heightM, new THREE.Vector3(-widthM / 2, 0, 0), Math.PI / 2),
      makeWall(depthM, heightM, new THREE.Vector3(widthM / 2, 0, 0), Math.PI / 2),
    ];
    walls.forEach((wall) => scene.add(wall));

    roomRef.current = { group: scene as unknown as THREE.Group, walls };

    // Dimension labels projected to the floor edges.
    const label = (text: string, x: number, z: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'rgba(120,190,235,0.95)';
      ctx.font = '600 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(text, 128, 40);
      const texture = new THREE.CanvasTexture(canvas);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
      sprite.position.set(x, 0.05, z);
      sprite.scale.set(span * 0.24, span * 0.06, 1);
      scene.add(sprite);
    };
    label(`X ${widthM.toFixed(1)} m`, 0, depthM / 2 + span * 0.18);
    label(`Z ${depthM.toFixed(1)} m`, widthM / 2 + span * 0.2, 0);
    label(`Y ${heightM.toFixed(1)} m`, -widthM / 2 - span * 0.16, -depthM / 2);

    // Rise animation: 0 = flat footprint, 1 = full enclosure.
    const startedAt = performance.now();
    const RISE_MS = 1100;
    let frame = 0;
    let disposed = false;

    const tick = () => {
      if (disposed) return;
      const t = Math.min(1, (performance.now() - startedAt) / RISE_MS);
      // ease-out-back for a springy wall rise
      const eased = t < 1 ? 1 - Math.pow(1 - t, 3) : 1;
      walls.forEach((wall) => {
        wall.scale.y = Math.max(0.001, eased);
      });
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
      return frame;
    };
    tick();

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      if (w < 20 || h < 20) return;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh || (object as THREE.LineSegments).isLineSegments) {
          (mesh.geometry as THREE.BufferGeometry | undefined)?.dispose();
          const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material?.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      roomRef.current = null;
    };
  }, [dimensions, collapsed, riseKey]);

  const rt60 = estimateRt60(dimensions);
  const volume = volumeOf(dimensions);

  const slider = (
    key: keyof RoomDimensions,
    label: string,
    unit: string,
  ) => (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <span className="text-[9px] tracking-[0.14em] uppercase text-[#6b7d90]">{label}</span>
        <span className="font-mono-tabular text-[10px] text-[#d7e4f1]">
          {dimensions[key].toFixed(1)} {unit}
        </span>
      </div>
      <input
        type="range"
        min={LIMITS[key].min}
        max={LIMITS[key].max}
        step={0.1}
        value={dimensions[key]}
        onChange={(e) =>
          onChangeDimensions({ ...dimensions, [key]: Number(e.target.value) })
        }
        className="w-full accent-sky-400 cursor-pointer"
      />
    </div>
  );

  return (
    <section className="studio-panel flex flex-col min-h-0">
      <div className="flex-none h-[38px] flex items-center gap-2 px-3 border-b border-white/[0.065]">
        <span className="text-[10.5px] font-semibold tracking-[0.20em] uppercase text-[#7c8fa3]">
          Room &amp; Akustik
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setRiseKey((k) => k + 1)}
          title="Raum neu aufbauen (Wand-Animation erneut abspielen)"
          className="px-2 py-[3px] rounded-[5px] border border-white/[0.09] text-[8.5px] uppercase tracking-[0.08em] text-[#8ea4bd] hover:text-white hover:bg-white/[0.06] cursor-pointer"
        >
          Aufbauen
        </button>
        <button
          type="button"
          onClick={() => setShowMetrics((v) => !v)}
          title="Messwerte ein-/ausblenden"
          className="px-2 py-[3px] rounded-[5px] border border-white/[0.09] text-[8.5px] uppercase tracking-[0.08em] text-[#8ea4bd] hover:text-white hover:bg-white/[0.06] cursor-pointer"
        >
          Werte
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Ein-/Ausklappen"
          aria-label="Ein-/Ausklappen"
          className="w-[22px] h-[22px] grid place-items-center rounded-[6px] text-[#4f6072] hover:text-[#dde5ee] hover:bg-white/[0.045] cursor-pointer"
        >
          {collapsed ? '▸' : '▾'}
        </button>
      </div>

      {!collapsed && (
        <div className="flex-1 min-h-0 flex">
          {/* Left: room geometry + presets */}
          <div className="w-[196px] flex-none border-r border-white/[0.06] p-2.5 flex flex-col gap-3 overflow-y-auto">
            <div className="text-[9px] tracking-[0.16em] uppercase text-[#54687c]">
              Raumgrösse
            </div>
            {slider('widthM', 'Breite X', 'm')}
            {slider('depthM', 'Tiefe Z', 'm')}
            {slider('heightM', 'Höhe Y', 'm')}
            <div className="flex items-baseline justify-between border-t border-white/[0.06] pt-2">
              <span className="text-[9px] tracking-[0.14em] uppercase text-[#54687c]">Volumen</span>
              <span className="font-mono-tabular text-[10px] text-[#9fb2c6]">
                {Math.round(volume).toLocaleString('de-CH')} m³
              </span>
            </div>

            <div className="text-[9px] tracking-[0.16em] uppercase text-[#54687c] pt-1">
              Presets
            </div>
            <div className="flex flex-col gap-1">
              {PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => onChangeDimensions(preset.dimensions)}
                  className="text-left px-2 py-[5px] rounded-[6px] border border-white/[0.07] text-[9.5px] text-[#b8c8d8] hover:bg-white/[0.06] hover:text-white cursor-pointer"
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          {/* Center: animated 3D room */}
          <div ref={mountRef} className="flex-1 min-w-0 min-h-[220px] relative" />

          {/* Right: metrics */}
          {showMetrics && (
            <div className="w-[168px] flex-none border-l border-white/[0.06] p-2.5 flex flex-col gap-2.5 overflow-y-auto">
              <div className="text-[9px] tracking-[0.16em] uppercase text-[#54687c]">
                Akustik (Schätzung)
              </div>
              <div className="rounded-[8px] border border-white/[0.07] px-2 py-1.5">
                <div className="text-[8.5px] uppercase tracking-[0.1em] text-[#6b7d90]">RT60</div>
                <div className="font-mono-tabular text-[15px] text-[#8fd8ff]">
                  {rt60.toFixed(2)} s
                </div>
              </div>
              <div className="rounded-[8px] border border-white/[0.07] px-2 py-1.5">
                <div className="text-[8.5px] uppercase tracking-[0.1em] text-[#6b7d90]">Oberfläche</div>
                <div className="font-mono-tabular text-[11px] text-[#b8c8d8]">
                  {Math.round(
                    2 *
                      (dimensions.widthM * dimensions.depthM +
                        dimensions.widthM * dimensions.heightM +
                        dimensions.depthM * dimensions.heightM),
                  ).toLocaleString('de-CH')}{' '}
                  m²
                </div>
              </div>
              <p className="text-[8.5px] leading-relaxed text-[#54687c]">
                Schätzung über Sabine mit angenommener mittlerer Absorption. Die echte
                Berechnung kommt aus der portierten 3D Sound Studio-Akustik.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
