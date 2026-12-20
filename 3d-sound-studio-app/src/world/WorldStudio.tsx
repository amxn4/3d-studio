import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createPirateScene } from './pirateScene.js';
import { WorldAudio, type WorldSound, type ListenerPose } from './WorldAudio';
import CameraPairPanel from './CameraPairPanel';

const SOUND_UI = [
  { id: 'fire', name: 'Lagerfeuer', hint: 'Feuer · knistern', color: '#ff9a4d', timbre: 'fire' },
  { id: 'sea', name: 'Meer', hint: 'Wasser · Brandung', color: '#38bdf8', timbre: 'water' },
  { id: 'wind', name: 'Wind', hint: 'Wind · Böen', color: '#94a3b8', timbre: 'wind' },
  { id: 'gulls', name: 'Möwen', hint: 'Vögel · Rufe', color: '#e2e8f0', timbre: 'birds' },
  { id: 'chest', name: 'Schatztruhe', hint: 'Gold · Klang', color: '#ffcf52', timbre: 'arp' },
] as const;

const OUTLINER = [
  ['SCENE 01', 'scene'], ['Camera', 'camera'], ['Light', 'light'], ['Pirat', 'character'],
  ['Palme', 'tree'], ['Schiffswrack', 'prop'], ['Schatztruhe', 'prop'], ['Lagerfeuer', 'prop'],
  ['Meer', 'env'], ['Möwen', 'fx'], ['Büste', 'character'],
] as const;

interface PairStatus { connected: boolean; peerId?: string; message?: string; }

export default function WorldStudio() {
  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<WorldAudio | null>(null);
  const audioStartedRef = useRef(false);
  const audioSoundsRef = useRef<WorldSound[]>([]);
  const poseRef = useRef<(Record<string, any> & { receivedAt?: number }) | null>(null);
  const poseBaseRef = useRef<Record<string, any> | null>(null);
  const cameraTrackRef = useRef(false);
  const mutedRef = useRef<Record<string, boolean>>({});
  const micModeRef = useRef<'character' | 'bust'>('character');

  const [soundOn, setSoundOn] = useState(false);
  const [audioLabel, setAudioLabel] = useState('AUDIO AUS');
  const [micMode, setMicMode] = useState<'character' | 'bust'>('character');
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [gamepad, setGamepad] = useState('Kein Controller · Tastatur aktiv');
  const [cameraTrackOn, setCameraTrackOn] = useState(false);
  const [pairStatus, setPairStatus] = useState<PairStatus>({ connected: false, message: 'Nicht verbunden' });
  const [selectedOut, setSelectedOut] = useState('Pirat');
  const [bottomTab, setBottomTab] = useState<'prompt' | 'timeline'>('prompt');
  const [promptText, setPromptText] = useState('');

  useEffect(() => { micModeRef.current = micMode; }, [micMode]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);
  useEffect(() => { cameraTrackRef.current = cameraTrackOn; }, [cameraTrackOn]);

  const handlePose = useCallback((pose: Record<string, any>) => {
    const first = !poseRef.current;
    poseRef.current = { ...pose, receivedAt: performance.now() };
    if (first) poseBaseRef.current = { ...pose };
    if (!cameraTrackRef.current) {
      cameraTrackRef.current = true;
      setCameraTrackOn(true);
    }
  }, []);

  const handlePairStatus = useCallback((status: PairStatus) => {
    setPairStatus(status);
  }, []);

  const toggleSound = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audioStartedRef.current) {
      audio.stop();
      audioStartedRef.current = false;
      setSoundOn(false);
      setAudioLabel('AUDIO AUS');
      return;
    }
    try {
      const ku100 = await audio.start();
      audioStartedRef.current = true;
      setSoundOn(true);
      setAudioLabel(ku100 ? 'KU100 · HRTF AKTIV' : 'PANNER · AKTIV');
    } catch {
      setAudioLabel('AUDIO FEHLER');
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = stageHostRef.current;
    if (!canvas || !host) return undefined;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth || 800, host.clientHeight || 600, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a33);
    const camera = new THREE.PerspectiveCamera(48, (host.clientWidth || 800) / (host.clientHeight || 600), 0.1, 300);
    const world: any = createPirateScene(scene, camera);

    const audio = new WorldAudio();
    audioRef.current = audio;
    audioSoundsRef.current = [
      { id: 'fire', name: 'Lagerfeuer', color: '#ff9a4d', timbre: 'fire', baseFreq: 220, gainDb: 1, getPosition: () => ({ x: world.firePos.x, y: world.firePos.y + 0.55, z: world.firePos.z }) },
      { id: 'sea', name: 'Meer', color: '#38bdf8', timbre: 'water', baseFreq: 180, gainDb: -1, getPosition: () => ({ x: -3, y: -0.25, z: -12 }) },
      { id: 'wind', name: 'Wind', color: '#94a3b8', timbre: 'wind', baseFreq: 140, gainDb: -3, getPosition: () => ({ x: 8, y: 5, z: -8 }) },
      { id: 'gulls', name: 'Möwen', color: '#e2e8f0', timbre: 'birds', baseFreq: 900, gainDb: -2, getPosition: () => { const g = world.gulls?.[0]?.g; return g ? { x: g.position.x, y: g.position.y, z: g.position.z } : { x: 0, y: 9, z: -4 }; } },
      { id: 'chest', name: 'Schatztruhe', color: '#ffcf52', timbre: 'arp', baseFreq: 660, gainDb: -6, getPosition: () => ({ x: world.chest.position.x, y: world.chest.position.y + 0.55, z: world.chest.position.z }) },
    ];

    // The bust (our earlier 3D Sound Studio head) is kept as the alternative microphone.
    const bustPos = { x: 3.6, z: 0.2 };
    const bustY = world.heightAt(bustPos.x, bustPos.z);
    const bustGroup = new THREE.Group();
    bustGroup.position.set(bustPos.x, bustY, bustPos.z);
    bustGroup.rotation.y = 0.45;
    scene.add(bustGroup);
    new GLTFLoader().load('models/bust_a.glb', (gltf) => {
      const root = gltf.scene;
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const targetH = 1.25;
      const s = targetH / Math.max(size.y, 1e-6);
      root.scale.setScalar(s);
      root.position.set(-center.x * s, -center.y * s + targetH / 2, -center.z * s);
      root.traverse((o: any) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      bustGroup.add(root);
    });
    const bustListener: ListenerPose = { x: bustPos.x, y: bustY + 0.95, z: bustPos.z, yawDeg: 25 };

    // character state
    const ch = {
      x: world.character.baseX, z: world.character.baseZ,
      yaw: 0.22, // world yaw; 0 faces +Z
    };
    const cam = { yaw: 0.4, pitch: 0.42, dist: 7.4 };
    const keys: Record<string, boolean> = {};
    let elapsed = 0;
    let lastGamepadName = '';
    let lastTime = performance.now();
    let raf = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      keys[e.code] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => { keys[e.code] = false; };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // pointer orbit
    let drag: { x: number; y: number } | null = null;
    const onPointerDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture?.(e.pointerId); };
    const onPointerMove = (e: PointerEvent) => {
      if (!drag) return;
      cam.yaw -= (e.clientX - drag.x) * 0.006;
      cam.pitch = Math.max(0.08, Math.min(1.15, cam.pitch + (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = () => { drag = null; };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); cam.dist = Math.max(3.5, Math.min(14, cam.dist + e.deltaY * 0.01)); };
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const resize = () => {
      const w = host.clientWidth || 1, h = host.clientHeight || 1;
      camera.aspect = w / h; camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const headWorld = new THREE.Vector3();
    const target = new THREE.Vector3();
    const tmp = new THREE.Vector3();

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      // ---- input: keyboard + PS5 / standard gamepad ----
      let mx = 0, mz = 0, lookX = 0, lookY = 0, moveMag = 0;
      if (keys.KeyW) mz += 1; if (keys.KeyS) mz -= 1;
      if (keys.KeyD) mx += 1; if (keys.KeyA) mx -= 1;
      if (keys.ArrowLeft) lookX -= 1; if (keys.ArrowRight) lookX += 1;
      if (keys.ArrowUp) lookY -= 1; if (keys.ArrowDown) lookY += 1;

      let gpName = '';
      try {
        const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
        const pad = pads.find((p) => p && p.connected);
        if (pad) {
          gpName = pad.id || 'Gamepad';
          const ax = pad.axes && pad.axes.length >= 4 ? pad.axes : [0, 0, 0, 0];
          const dead = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
          const lx = dead(ax[0] || 0), ly = dead(ax[1] || 0);
          const rx = dead(ax[2] || 0), ry = dead(ax[3] || 0);
          mx += lx; mz += -ly;
          lookX += rx; lookY += ry;
        }
      } catch { /* gamepad unavailable */ }
      if (gpName !== lastGamepadName) {
        lastGamepadName = gpName;
        const friendly = gpName ? gpName.replace(/\(.*?\)/g, '').replace(/^Standard Gamepad$/i, 'Gamepad').trim() : '';
        const isPs = /dualsense|dualshock|playstation|ps5/i.test(gpName);
        setGamepad(gpName ? `${isPs ? 'PS5 Controller' : (friendly || 'Gamepad')} verbunden · linker Stick laufen` : 'Kein Controller · Tastatur aktiv');
      }

      // camera orbit with right stick / arrows
      cam.yaw -= lookX * dt * 1.9;
      cam.pitch = Math.max(0.08, Math.min(1.15, cam.pitch - lookY * dt * 1.2));

      // movement is camera-relative
      moveMag = Math.hypot(mx, mz);
      if (moveMag > 0.05) {
        const n = Math.min(1, moveMag);
        const dirX = moveMag > 1 ? mx / moveMag : mx;
        const dirZ = moveMag > 1 ? mz / moveMag : mz;
        const forwardX = -Math.sin(cam.yaw), forwardZ = -Math.cos(cam.yaw);
        const rightX = Math.cos(cam.yaw), rightZ = -Math.sin(cam.yaw);
        const wx = rightX * dirX + forwardX * dirZ;
        const wz = rightZ * dirX + forwardZ * dirZ;
        const speed = 2.4 * Math.max(0.35, n);
        ch.x += wx * speed * dt;
        ch.z += wz * speed * dt;
        const r = Math.hypot(ch.x, ch.z);
        if (r > 9.0) { ch.x *= 9.0 / r; ch.z *= 9.0 / r; } // stay on the island
        ch.yaw = Math.atan2(wx, wz);
      }

      // world animation + character placement
      world.update(elapsed, dt);
      ch.yaw = ((ch.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      const gy = world.heightAt(ch.x, ch.z) + 0.02;
      world.character.root.position.set(ch.x, gy + (moveMag > 0.1 ? Math.abs(Math.sin(elapsed * 8)) * 0.025 : 0), ch.z);
      world.character.root.rotation.y = ch.yaw;
      world.character.root.updateMatrixWorld(true);
      world.character.head.getWorldPosition(headWorld);

      // listener / microphone
      const useBust = micModeRef.current === 'bust';
      const listener: ListenerPose = useBust
        ? bustListener
        : { x: headWorld.x, y: headWorld.y, z: headWorld.z, yawDeg: (ch.yaw * 180) / Math.PI };

      // third-person camera target + orbit
      target.set(ch.x, gy + 1.25, ch.z);
      const cy = cam.yaw, cp = cam.pitch;
      camera.position.set(
        target.x + Math.sin(cy) * Math.cos(cp) * cam.dist,
        target.y + Math.sin(cp) * cam.dist,
        target.z + Math.cos(cy) * Math.cos(cp) * cam.dist,
      );
      camera.lookAt(target);

      // live camera pose from the paired phone overrides the orbit
      const p = poseRef.current;
      if (cameraTrackRef.current && p && now - (p.receivedAt || 0) < 2500) {
        const base = poseBaseRef.current || p;
        const dYaw = (p.yawDeg || 0) - (base.yawDeg || 0);
        const dPitch = (p.pitchDeg || 0) - (base.pitchDeg || 0);
        const dx = (p.x || 0) - (base.x || 0);
        const dy = (p.y || 0) - (base.y || 0);
        const dz = (p.z || 0) - (base.z || 0);
        const yaw = cam.yaw + (dYaw * Math.PI) / 180;
        const pitch = Math.max(0.02, Math.min(1.25, cam.pitch + (dPitch * Math.PI) / 180));
        camera.position.set(
          target.x + Math.sin(yaw) * Math.cos(pitch) * cam.dist + Math.cos(yaw) * dx * 0.9,
          target.y + Math.sin(pitch) * cam.dist + dy * 0.9,
          target.z + Math.cos(yaw) * Math.cos(pitch) * cam.dist - Math.sin(yaw) * dx * 0.9,
        );
        camera.lookAt(target);
      }

      // 3D audio: listener is character head or bust, per-object emitters in real metres
      if (audioStartedRef.current) {
        audio.sync(listener, audioSoundsRef.current, mutedRef.current, elapsed);
      }

      // keep the bust itself subtle so it reads as a second microphone option
      bustGroup.visible = true;
      renderer.render(scene, camera);
      // expose debug surface for QA
      (window as any).__worldStudio = {
        camera, scene, renderer, world, audio, listener: () => listener,
        character: () => ({ x: ch.x, y: gy, z: ch.z, yawDeg: (ch.yaw * 180) / Math.PI }),
        setPose: (pose: Record<string, any>) => handlePose(pose),
        keys: () => ({ ...keys }),
        elapsed: () => elapsed,
        cameraState: () => ({ ...cam }),
      };
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('wheel', onWheel);
      ro.disconnect();
      audio.dispose();
      audioRef.current = null;
      audioStartedRef.current = false;
      renderer.dispose();
      delete (window as any).__worldStudio;
    };
  }, [handlePose]);

  const toggleMute = (id: string) => setMuted((m) => ({ ...m, [id]: !m[id] }));

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-[8px] overflow-hidden select-none">
      <div className="flex-1 min-h-0 grid gap-[10px] grid-cols-[230px_minmax(0,1fr)_310px] overflow-hidden">
      {/* LEFT: Outliner (CozyClay panel, dark theme) */}
      <aside className="studio-panel min-h-0 flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-3 h-[34px] border-b border-white/[0.06]">
          <span className="text-[10px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">Outliner</span>
          <span className="text-[9px] tracking-[0.12em] uppercase text-[#51657a]">Scene 01</span>
        </div>
        <div className="px-3 pt-2 pb-1 flex items-center justify-between">
          <span className="text-[9px] tracking-[0.14em] uppercase text-[#51657a]">Szenenobjekte</span>
          <span className="text-[9px] text-[#38bdf8]">+</span>
        </div>
        <ul className="flex-1 min-h-0 overflow-y-auto px-1.5 pb-2 space-y-0.5">
          {OUTLINER.map(([label, kind]) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => setSelectedOut(label)}
                className={`w-full flex items-center gap-2 h-[28px] px-2 rounded-[5px] text-left text-[11px] border transition-colors cursor-pointer ${
                  selectedOut === label
                    ? 'bg-sky-400/[0.08] border-sky-400/30 text-[#eaf6ff]'
                    : 'border-transparent text-[#9fb2c6] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${kind === 'character' ? 'bg-sky-400' : kind === 'env' ? 'bg-cyan-500' : kind === 'prop' ? 'bg-amber-400' : 'bg-[#60758a]'}`} />
                <span className="truncate">{label}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="px-3 py-2 border-t border-white/[0.06] text-[9px] leading-relaxed text-[#51657a]">
          World Studio · CozyClay-Bühne im 3D-Sound-Studio-Theme
        </div>
      </aside>

      {/* CENTER: the persistent 3D stage */}
      <section className="relative min-h-0 min-w-0 rounded-[10px] overflow-hidden border border-white/[0.07] bg-[#070c13]">
        <div ref={stageHostRef} className="absolute inset-0">
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block cursor-grab active:cursor-grabbing" />
        </div>
        <div className="absolute top-2.5 left-3 z-10 flex items-center gap-2 pointer-events-none">
          <span className="h-[22px] px-2 inline-flex items-center rounded-[5px] bg-[#0b1118]/80 border border-white/[0.08] text-[9px] font-semibold tracking-[0.16em] uppercase text-[#cfe3f7]">Stage · World</span>
          <span className="text-[9px] tracking-[0.1em] text-[#6c8198]">PIRATENINSEL · {micMode === 'bust' ? 'BÜSTENMIKRO' : 'CHARAKTERMIKRO'}</span>
        </div>
        <div className="absolute top-2.5 right-3 z-10 flex items-center gap-2 px-2.5 h-[22px] rounded-[5px] bg-[#0b1118]/80 border border-emerald-400/20 text-[9px] tracking-[0.12em] uppercase text-emerald-300 pointer-events-none">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
          {soundOn ? audioLabel : 'SOUND AUS · rechts einschalten'}
        </div>
        <div className="absolute bottom-2.5 left-3 right-3 z-10 flex items-end justify-between gap-3 pointer-events-none">
          <span className="text-[9px] tracking-[0.08em] text-[#8ba0b5] bg-[#0b1118]/65 rounded px-2 py-1">
            WASD / linker Stick: laufen · Maus / rechter Stick: Kamera · Rad: Zoom
          </span>
          <button
            type="button"
            onClick={toggleSound}
            className={`pointer-events-auto h-[26px] px-3 rounded-[6px] border text-[9px] font-semibold tracking-[0.12em] uppercase cursor-pointer ${
              soundOn ? 'border-amber-400/50 bg-amber-400/15 text-amber-200' : 'border-sky-400/40 bg-sky-400/10 text-sky-200 hover:bg-sky-400/20'
            }`}
          >
            {soundOn ? 'Sound stoppen' : 'Sound starten'}
          </button>
        </div>
      </section>

      {/* RIGHT: World settings */}
      <aside className="min-h-0 flex flex-col gap-[10px] overflow-y-auto pr-0.5">
        <div className="studio-panel" style={{ flex: "0 0 auto", height: "auto" }}>
          <div className="px-3 h-[32px] border-b border-white/[0.06] flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">Mikrofon</span>
            <span className="text-[8px] tracking-[0.14em] text-emerald-300">● AKTIV</span>
          </div>
          <div className="p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" onClick={() => setMicMode('character')} className={`h-[26px] rounded-[5px] border text-[10px] cursor-pointer ${micMode === 'character' ? 'border-sky-400/55 bg-sky-400/15 text-sky-100' : 'border-white/[0.08] text-[#8296aa] hover:text-white'}`}>Charakterkopf</button>
              <button type="button" onClick={() => setMicMode('bust')} className={`h-[26px] rounded-[5px] border text-[10px] cursor-pointer ${micMode === 'bust' ? 'border-amber-400/55 bg-amber-400/15 text-amber-100' : 'border-white/[0.08] text-[#8296aa] hover:text-white'}`}>Büstenkopf</button>
            </div>
            <p className="text-[10px] leading-relaxed text-[#7a8ea3] m-0">
              {micMode === 'character'
                ? 'Der Pirat ist das Mikrofon. Kopfposition und Blickrichtung steuern alle 3D-Sounds.'
                : 'Die Büste auf der Insel ist das Mikrofon. Der Charakter kann frei laufen, der Klang bleibt an der Büste.'}
            </p>
          </div>
        </div>

        <div className="studio-panel" style={{ flex: "0 0 auto", height: "auto" }}>
          <div className="px-3 h-[32px] border-b border-white/[0.06] flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">3D-Sound · Objekte</span>
            <span className="text-[8px] tracking-[0.14em] text-[#51657a]">{SOUND_UI.filter((s) => !muted[s.id]).length}/{SOUND_UI.length}</span>
          </div>
          <ul className="p-1.5 space-y-0.5">
            {SOUND_UI.map((s) => (
              <li key={s.id} className="flex items-center gap-2 px-2 h-[30px] rounded-[5px] hover:bg-white/[0.03]">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color, boxShadow: `0 0 7px ${s.color}` }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[10.5px] text-[#d5e2ef] leading-tight truncate">{s.name}</span>
                  <span className="block text-[8.5px] text-[#5c7085] leading-tight">{s.hint}</span>
                </span>
                <button
                  type="button"
                  onClick={() => toggleMute(s.id)}
                  aria-pressed={!muted[s.id]}
                  className={`h-[20px] px-1.5 rounded-[4px] border text-[8px] font-semibold tracking-[0.08em] cursor-pointer ${muted[s.id] ? 'border-white/[0.08] text-[#5e7287]' : 'border-sky-400/35 text-sky-200 bg-sky-400/10'}`}
                >{muted[s.id] ? 'AUS' : 'ON'}</button>
              </li>
            ))}
          </ul>
          <div className="px-3 pb-2.5 pt-1 text-[9px] leading-relaxed text-[#51657a]">
            Jedes Objekt ist ein eigener Emitter. Bewege den Charakter: der Klang bleibt an seinem Objekt.
          </div>
        </div>

        <div className="studio-panel" style={{ flex: "0 0 auto", height: "auto" }}>
          <div className="px-3 h-[32px] border-b border-white/[0.06] flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">Steuerung</span>
            <span className="text-[8px] tracking-[0.14em] text-[#51657a]">PS5 · Tastatur</span>
          </div>
          <div className="p-3 space-y-2">
            <div className="flex items-center gap-2 text-[10px] text-[#a9bccf]">
              <span className={`w-2 h-2 rounded-full ${gamepad.startsWith('Kein') ? 'bg-[#53667a]' : 'bg-emerald-400 shadow-[0_0_7px_#34d399]'}`} />
              <span className="truncate">{gamepad}</span>
            </div>
            <p className="text-[9px] leading-relaxed text-[#5d7186] m-0">DualSense per USB/Bluetooth verbinden und eine Taste drücken. Linker Stick läuft, rechter Stick schwenkt die Kamera.</p>
          </div>
        </div>

        <div className="studio-panel p-3 space-y-2" style={{ flex: "0 0 auto", height: "auto" }}>
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-[0.18em] uppercase text-[#dde5ee]">Live-Kamera</span>
            <span className={`text-[8px] tracking-[0.14em] ${cameraTrackOn ? 'text-emerald-300' : 'text-[#51657a]'}`}>{cameraTrackOn ? '● TRACKING' : 'AUS'}</span>
          </div>
          <CameraPairPanel onPose={handlePose} onStatus={handlePairStatus} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] text-[#6c8198]">{pairStatus.connected ? 'Handy verbunden' : (pairStatus.message || 'Nicht verbunden')}</span>
            <button
              type="button"
              onClick={() => { cameraTrackRef.current = !cameraTrackRef.current; setCameraTrackOn(cameraTrackRef.current); poseBaseRef.current = poseRef.current ? { ...poseRef.current } : null; }}
              className={`h-[24px] px-2.5 rounded-[5px] border text-[9px] font-semibold tracking-[0.1em] uppercase cursor-pointer ${cameraTrackOn ? 'border-amber-400/45 bg-amber-400/10 text-amber-200' : 'border-white/[0.1] text-[#90a3b7] hover:text-white'}`}
            >{cameraTrackOn ? 'Tracking aus' : 'Tracking an'}</button>
          </div>
        </div>
      </aside>
      </div>

      {/* BOTTOM: Prompt / Timeline (same box, tabs switch in place) */}
      <div className="studio-panel min-h-0 flex flex-col overflow-hidden" style={{ flex: "0 0 84px", height: 84 }}>
        <div className="flex items-center gap-1 px-2 h-[28px] border-b border-white/[0.06] shrink-0">
          <button type="button" onClick={() => setBottomTab('prompt')} className={`h-[22px] px-2.5 rounded-[5px] text-[9px] font-semibold tracking-[0.14em] uppercase cursor-pointer ${bottomTab === 'prompt' ? 'bg-sky-400/15 border border-sky-400/35 text-sky-100' : 'border border-transparent text-[#6c8198] hover:text-white'}`}>Prompt</button>
          <button type="button" onClick={() => setBottomTab('timeline')} className={`h-[22px] px-2.5 rounded-[5px] text-[9px] font-semibold tracking-[0.14em] uppercase cursor-pointer ${bottomTab === 'timeline' ? 'bg-sky-400/15 border border-sky-400/35 text-sky-100' : 'border border-transparent text-[#6c8198] hover:text-white'}`}>Timeline</button>
          <span className="ml-auto text-[9px] tracking-[0.12em] text-[#51657a]">World Studio · Live</span>
        </div>
        {bottomTab === 'prompt' ? (
          <div className="flex-1 min-h-0 flex items-center gap-2 px-3">
            <span className="text-[11px] text-[#5a6f84]">⌘</span>
            <input
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="World Studio Prompt … z. B. „Pirateninsel bei Sonnenuntergang, drei Klangobjekte“"
              className="flex-1 min-w-0 h-[30px] bg-transparent text-[12px] text-[#dbe7f2] placeholder-[#4d6176] outline-none"
            />
            <span className="text-[8px] tracking-[0.16em] uppercase text-[#46596d] whitespace-nowrap">Enter senden · Shift+Enter neue Zeile</span>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex items-center gap-2 px-3">
            <span className="text-[9px] tracking-[0.1em] text-[#6c8198] whitespace-nowrap">Track 1 · World</span>
            <div className="relative flex-1 h-[26px] rounded-[5px] border border-sky-400/25 bg-sky-400/[0.06] overflow-hidden">
              <div className="absolute inset-y-0 left-[22%] right-[18%] bg-gradient-to-r from-sky-400/15 via-sky-300/25 to-emerald-300/15" />
              <div className="absolute top-0 bottom-0 left-[22%] w-px bg-sky-300/70" />
              <div className="absolute top-0 bottom-0 left-[47%] w-[2px] bg-amber-300/90 shadow-[0_0_8px_#fbbf24]" />
            </div>
            <span className="text-[9px] text-[#7e93a8] whitespace-nowrap">00:08.2</span>
          </div>
        )}
      </div>
    </div>
  );
}
