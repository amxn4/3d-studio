import {useEffect, useRef, useState} from 'react';
import type {CSSProperties, PointerEvent as ReactPointerEvent} from 'react';
import * as THREE from 'three';
import Peer from 'peerjs';
import type {DataConnection} from 'peerjs';

/**
 * Phone side of the camera link.
 *
 * Opened on the phone as `?pair=<desktop peer id>`. Connects to the desktop
 * peer through the public PeerJS broker and streams `{type:'pose'}` packets at
 * 25 Hz. Pose sources, in order of preference:
 *   1. WebXR `immersive-ar` (real 6DoF from the AR camera, relative to session start)
 *   2. DeviceOrientation/DeviceMotion (rough yaw/pitch/roll + damped translation)
 *   3. Touch field (drag = move x/z, 1/200 scale; rotate mode = yaw) – always works
 */

type ConnState = 'connecting' | 'connected' | 'disconnected' | 'error';
type PoseSource = 'gyro' | 'xr';
type TouchMode = 'move' | 'rotate';

interface PoseOut {
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

const UI = {
  bg: '#0b1118',
  panel: 'rgba(255,255,255,.04)',
  line: 'rgba(255,255,255,.08)',
  text: '#dbe7f2',
  dim: 'rgba(219,231,242,.62)',
  faint: 'rgba(219,231,242,.42)',
  accent: '#38bdf8',
  copper: '#ffb27a',
  ok: '#4ade80',
  warn: '#fbbf24',
  err: '#f87171',
};

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const clampMetres = (v: number): number => clamp(v, -2, 2);

/** Normalise an angle to (-180, 180]. */
const wrapDeg = (deg: number): number => {
  let d = (((deg + 180) % 360) + 360) % 360 - 180;
  if (d <= -180) d += 360;
  return d;
};

const getScreenAngle = (): number => {
  if (typeof window === 'undefined') return 0;
  const orientation = window.screen?.orientation as ScreenOrientation | undefined;
  if (orientation && typeof orientation.angle === 'number') return orientation.angle;
  const legacy = (window as unknown as {orientation?: number}).orientation;
  return typeof legacy === 'number' ? legacy : 0;
};

function buttonStyle(kind: 'primary' | 'ghost' | 'copper' = 'ghost'): CSSProperties {
  const base: CSSProperties = {
    borderRadius: 10,
    padding: '9px 12px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    border: '1px solid transparent',
    fontFamily: 'inherit',
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
  };
  if (kind === 'primary') {
    return {...base, background: UI.accent, color: '#06202e', borderColor: UI.accent};
  }
  if (kind === 'copper') {
    return {...base, background: 'rgba(255,178,122,.12)', color: UI.copper, borderColor: 'rgba(255,178,122,.4)'};
  }
  return {...base, background: UI.panel, color: UI.text, borderColor: UI.line};
}

export default function CameraPhone() {
  const pairId =
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('pair');

  const [connState, setConnState] = useState<ConnState>('connecting');
  const [connMsg, setConnMsg] = useState('Verbinde mit Desktop…');
  const [cameraReady, setCameraReady] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const [xrSupported, setXrSupported] = useState(false);
  const [xrSupportedChecked, setXrSupportedChecked] = useState(false);
  const [xrRunning, setXrRunning] = useState(false);
  const [xrBusy, setXrBusy] = useState(false);

  const [gyroLive, setGyroLive] = useState(false);
  const [sensorGranted, setSensorGranted] = useState(false);
  const [sensorNote, setSensorNote] = useState<string | null>(null);
  const [touchMode, setTouchMode] = useState<TouchMode>('move');
  const [readout, setReadout] = useState<PoseOut & {source: PoseSource}>({
    x: 0,
    y: 0,
    z: 0,
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    source: 'gyro',
  });

  const mountedRef = useRef(true);
  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const connOpenRef = useRef(false);

  // Gyro/device-motion pose, relative to the orientation captured at start.
  const gyroRef = useRef({
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    ref: null as {alpha: number; beta: number; gamma: number} | null,
  });
  const velRef = useRef({x: 0, y: 0, z: 0});
  const lastMotionRef = useRef(0);
  const gravityRef = useRef({x: 0, y: 0, z: 0, init: false});
  const gyroLiveRef = useRef(false);

  // Touch offsets are additive on top of the active source.
  const touchRef = useRef({x: 0, z: 0, yaw: 0});
  const pointerRef = useRef<{id: number; x: number; y: number} | null>(null);

  // WebXR pose, relative to the first XR frame after session start.
  const xrPoseRef = useRef({x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0});
  const xrActiveRef = useRef(false);
  const xrHandleRef = useRef<{session: XRSession; stop: () => void} | null>(null);

  // ---------------------------------------------------------------- lifecycle
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const handle = xrHandleRef.current;
      if (handle) {
        try {
          void handle.session.end();
        } catch {
          // ignore
        }
        handle.stop();
      }
    };
  }, []);

  // ----------------------------------------------------------- PeerJS uplink
  useEffect(() => {
    if (!pairId) {
      setConnState('error');
      setCameraReady(false);
      setConnMsg('Kein Pair-Code (?pair=…) in der URL – bitte den QR-Code auf dem Desktop scannen.');
      return;
    }

    let cancelled = false;
    let activeConn: DataConnection | null = null;

    setConnState('connecting');
    setCameraReady(false);
    setConnMsg('Verbinde mit Desktop…');

    let peer: Peer;
    try {
      // Default options: public PeerJS cloud broker, own random id.
      peer = new Peer();
    } catch {
      setConnState('error');
      setConnMsg('PeerJS konnte nicht initialisiert werden.');
      return;
    }
    peerRef.current = peer;
    let dialed = false;

    peer.on('open', () => {
      // A broker reconnect emits 'open' again – do not dial the desktop twice.
      if (cancelled || dialed) return;
      dialed = true;
      setConnMsg('Datenkanal wird aufgebaut…');
      const conn = peer.connect(pairId, {reliable: true});
      activeConn = conn;
      connRef.current = conn;

      conn.on('open', () => {
        if (cancelled) return;
        connOpenRef.current = true;
        setConnState('connected');
        setCameraReady(true);
        setConnMsg('Verbunden – Daten werden live gesendet');
      });
      conn.on('close', () => {
        if (cancelled) return;
        connOpenRef.current = false;
        connRef.current = null;
        setConnState('disconnected');
        setCameraReady(false);
        setConnMsg('Verbindung getrennt – Desktop-App offen? Dann „Neu verbinden“ tippen.');
      });
      conn.on('error', (err: unknown) => {
        if (cancelled) return;
        connOpenRef.current = false;
        setConnState('error');
        setCameraReady(false);
        const type = (err as {type?: string} | null)?.type;
        setConnMsg(type ? `Datenkanal-Fehler: ${type}` : 'Datenkanal-Fehler');
      });
    });

    peer.on('error', (err: unknown) => {
      if (cancelled) return;
      const type = (err as {type?: string} | null)?.type ?? 'unbekannt';
      setConnState('error');
      setCameraReady(false);
      setConnMsg(`PeerJS-Fehler: ${type} – Verbindung neu versuchen.`);
    });

    peer.on('disconnected', () => {
      if (cancelled || connOpenRef.current) return;
      setConnMsg('Broker getrennt – versuche Reconnect…');
      try {
        if (!peer.destroyed) peer.reconnect();
      } catch {
        // 'error' handler reports fatal failures
      }
    });

    return () => {
      cancelled = true;
      connOpenRef.current = false;
      connRef.current = null;
      try {
        activeConn?.close();
      } catch {
        // ignore
      }
      try {
        peer.destroy();
      } catch {
        // ignore
      }
      peerRef.current = null;
    };
  }, [pairId, retryKey]);

  // ----------------------------------------------------------- WebXR support
  useEffect(() => {
    let cancelled = false;
    const xr = navigator.xr;
    if (!xr || typeof xr.isSessionSupported !== 'function') {
      setXrSupported(false);
      setXrSupportedChecked(true);
      return;
    }
    xr.isSessionSupported('immersive-ar')
      .then((supported) => {
        if (cancelled) return;
        setXrSupported(Boolean(supported));
        setXrSupportedChecked(true);
      })
      .catch(() => {
        if (cancelled) return;
        setXrSupported(false);
        setXrSupportedChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ------------------------------------------------------------- sensor input
  useEffect(() => {
    const onOrientation = (event: DeviceOrientationEvent) => {
      const alpha = event.alpha;
      const beta = event.beta;
      const gamma = event.gamma;
      if (alpha == null && beta == null && gamma == null) return;

      const g = gyroRef.current;
      const a = alpha ?? 0;
      const b = beta ?? 0;
      const c = gamma ?? 0;
      // First event becomes the neutral pose so the scene camera starts steady.
      if (!g.ref) g.ref = {alpha: a, beta: b, gamma: c};

      const dA = wrapDeg(a - g.ref.alpha);
      const dB = b - g.ref.beta;
      const dG = c - g.ref.gamma;

      // Rough screen-orientation compensation (landscape swaps the axes).
      const angle = getScreenAngle();
      let yaw = dA;
      let pitch = dB;
      let roll = dG;
      if (angle === 90) {
        pitch = dG;
        roll = -dB;
      } else if (angle === 270 || angle === -90) {
        pitch = -dG;
        roll = dB;
      } else if (angle === 180) {
        pitch = -dB;
        roll = -dG;
      }

      g.yaw = wrapDeg(yaw);
      g.pitch = clamp(pitch, -90, 90);
      g.roll = wrapDeg(roll);

      if (!gyroLiveRef.current) {
        gyroLiveRef.current = true;
        setGyroLive(true);
      }
    };

    const onMotion = (event: DeviceMotionEvent) => {
      const linear = event.acceleration;
      const withGravity = event.accelerationIncludingGravity;
      let ax = 0;
      let ay = 0;
      let az = 0;

      if (linear && (linear.x != null || linear.y != null || linear.z != null)) {
        ax = linear.x ?? 0;
        ay = linear.y ?? 0;
        az = linear.z ?? 0;
      } else if (withGravity) {
        const gx = withGravity.x ?? 0;
        const gy = withGravity.y ?? 0;
        const gz = withGravity.z ?? 0;
        // Low-pass gravity estimate, then subtract it to get rough linear motion.
        const gravity = gravityRef.current;
        if (!gravity.init) {
          gravity.x = gx;
          gravity.y = gy;
          gravity.z = gz;
          gravity.init = true;
        }
        gravity.x += (gx - gravity.x) * 0.08;
        gravity.y += (gy - gravity.y) * 0.08;
        gravity.z += (gz - gravity.z) * 0.08;
        ax = gx - gravity.x;
        ay = gy - gravity.y;
        az = gz - gravity.z;
      } else {
        return;
      }

      const now = performance.now();
      const last = lastMotionRef.current;
      lastMotionRef.current = now;
      const dt = last > 0 ? clamp((now - last) / 1000, 0.005, 0.1) : 0.016;

      // Double-integration is drift-prone, so damp hard and clamp to +-2 m.
      const vel = velRef.current;
      vel.x = clamp(vel.x + ax * dt * 2.5, -1.5, 1.5);
      vel.y = clamp(vel.y + ay * dt * 2.5, -1.5, 1.5);
      vel.z = clamp(vel.z + az * dt * 2.5, -1.5, 1.5);
      const damping = Math.exp(-3 * dt);
      vel.x *= damping;
      vel.y *= damping;
      vel.z *= damping;

      const g = gyroRef.current;
      g.x = clampMetres(g.x + vel.x * dt);
      g.y = clampMetres(g.y + vel.y * dt);
      g.z = clampMetres(g.z + vel.z * dt);

      if (!gyroLiveRef.current) {
        gyroLiveRef.current = true;
        setGyroLive(true);
      }
    };

    window.addEventListener('deviceorientation', onOrientation, true);
    window.addEventListener('devicemotion', onMotion, true);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation, true);
      window.removeEventListener('devicemotion', onMotion, true);
    };
  }, []);

  // --------------------------------------------------------------- send loop
  useEffect(() => {
    let uiCounter = 0;

    const tick = () => {
      const xrActive = xrActiveRef.current;
      const active = xrActive ? xrPoseRef.current : gyroRef.current;
      const touch = touchRef.current;
      const source: PoseSource = xrActive ? 'xr' : 'gyro';
      const pose: PoseOut = {
        x: clampMetres(active.x + touch.x),
        y: clampMetres(active.y),
        z: clampMetres(active.z + touch.z),
        yawDeg: wrapDeg(active.yaw + touch.yaw),
        pitchDeg: clamp(active.pitch, -90, 90),
        rollDeg: wrapDeg(active.roll),
      };

      const conn = connRef.current;
      if (conn && connOpenRef.current && conn.open) {
        try {
          conn.send({
            type: 'pose',
            ...pose,
            source,
            t: performance.now(),
          });
        } catch {
          // A single dropped packet is fine – the next tick retries.
        }
      }

      // Refresh the UI readout ~4x/s instead of 25x/s.
      uiCounter += 1;
      if (uiCounter >= 6) {
        uiCounter = 0;
        setReadout({...pose, source});
      }
    };

    // 25 Hz – comfortably above the required 20 Hz.
    const interval = window.setInterval(tick, 40);
    return () => window.clearInterval(interval);
  }, []);

  // ----------------------------------------------------------------- handlers
  const allowSensors = async () => {
    try {
      const DOE = window.DeviceOrientationEvent as unknown as
        | {requestPermission?: () => Promise<string>}
        | undefined;
      const DME = window.DeviceMotionEvent as unknown as
        | {requestPermission?: () => Promise<string>}
        | undefined;

      // iOS 13+: permission must be requested from a user gesture.
      if (DOE && typeof DOE.requestPermission === 'function') {
        const result = await DOE.requestPermission();
        if (result !== 'granted') {
          setSensorNote('Sensorzugriff wurde abgelehnt – das Touch-Feld bleibt nutzbar.');
          return;
        }
      } else if (!('DeviceOrientationEvent' in window)) {
        setSensorNote('Dieser Browser liefert keine Orientierungsdaten – das Touch-Feld nutzen.');
      }

      if (DME && typeof DME.requestPermission === 'function') {
        try {
          const result = await DME.requestPermission();
          if (result !== 'granted') {
            setSensorNote('Bewegungssensor abgelehnt – Gyro läuft, Translation bleibt aus.');
          }
        } catch {
          // Gyro alone is still useful.
        }
      }

      gyroRef.current.ref = null;
      setSensorGranted(true);
      setSensorNote('Sensoren freigegeben – Handy langsam bewegen, Pose folgt.');
    } catch (err) {
      setSensorNote(
        `Sensoren nicht verfügbar: ${err instanceof Error ? err.message : 'unbekannt'} – das Touch-Feld nutzen.`,
      );
    }
  };

  const recenter = () => {
    const g = gyroRef.current;
    g.ref = null;
    g.x = 0;
    g.y = 0;
    g.z = 0;
    g.yaw = 0;
    g.pitch = 0;
    g.roll = 0;
    velRef.current = {x: 0, y: 0, z: 0};
    gravityRef.current = {x: 0, y: 0, z: 0, init: false};
    touchRef.current = {x: 0, z: 0, yaw: 0};
    setSensorNote(
      xrActiveRef.current
        ? 'Touch-Offset zurückgesetzt – XR-Pose bleibt relativ zum Session-Start.'
        : 'Zentriert – Nullstellung für Gyro & Touch gesetzt.',
    );
  };

  const startAR = async () => {
    if (xrBusy || xrRunning || xrHandleRef.current) return;
    const xr = navigator.xr;
    if (!xr) {
      setSensorNote('WebXR wird hier nicht unterstützt – Gyro/Touch bleibt aktiv.');
      return;
    }

    setXrBusy(true);
    setSensorNote('AR-Kamera wird gestartet…');

    let session: XRSession | null = null;
    let renderer: THREE.WebGLRenderer | null = null;

    try {
      // User gesture required; 'local' is the only required feature.
      session = await xr.requestSession('immersive-ar', {requiredFeatures: ['local']});
      const mySession = session;

      renderer = new THREE.WebGLRenderer({alpha: true, antialias: true});
      const myRenderer = renderer;
      myRenderer.xr.enabled = true;
      // Required feature is 'local' – three must request the same reference space.
      myRenderer.xr.setReferenceSpaceType('local');
      myRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      myRenderer.setSize(window.innerWidth, Math.max(1, window.innerHeight));
      myRenderer.setClearColor(0x000000, 0);
      myRenderer.domElement.style.cssText =
        'position:fixed;inset:0;width:100%;height:100%;z-index:1;pointer-events:none;background:transparent;';
      document.body.appendChild(myRenderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(
        70,
        window.innerWidth / Math.max(1, window.innerHeight),
        0.01,
        50,
      );

      // Small XR overlay object floating ~35 cm in front of the viewer.
      const overlay = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.035, 0.005, 12, 32),
        new THREE.MeshBasicMaterial({color: 0x38bdf8}),
      );
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.012, 16, 16),
        new THREE.MeshBasicMaterial({color: 0xffb27a}),
      );
      overlay.add(ring, dot);
      overlay.position.set(0, 0, -0.35);
      scene.add(overlay);

      const originPos = new THREE.Vector3();
      const originQuat = new THREE.Quaternion();
      const tmpPos = new THREE.Vector3();
      const tmpQuat = new THREE.Quaternion();
      const invOrigin = new THREE.Quaternion();
      const deltaPos = new THREE.Vector3();
      const deltaQuat = new THREE.Quaternion();
      const euler = new THREE.Euler(0, 0, 0, 'YXZ');
      let originCaptured = false;
      let disposed = false;

      function stop(): void {
        if (disposed) return;
        disposed = true;
        xrActiveRef.current = false;
        xrHandleRef.current = null;
        try {
          myRenderer.setAnimationLoop(null);
        } catch {
          // ignore
        }
        try {
          mySession.removeEventListener('end', onEnd);
        } catch {
          // ignore
        }
        try {
          myRenderer.dispose();
        } catch {
          // ignore
        }
        try {
          myRenderer.domElement.remove();
        } catch {
          // ignore
        }
        if (!mountedRef.current) return;
        setXrRunning(false);
        setXrBusy(false);
        setSensorNote('AR beendet – Gyro/Touch/Touch-Feld wieder aktiv.');
      }

      function onEnd(): void {
        stop();
      }

      mySession.addEventListener('end', onEnd);
      await myRenderer.xr.setSession(mySession);

      xrActiveRef.current = true;
      xrHandleRef.current = {session: mySession, stop};
      if (mountedRef.current) {
        setXrRunning(true);
        setXrBusy(false);
        setSensorNote('AR-Kamera aktiv – Pose relativ zum Session-Start.');
      }

      myRenderer.setAnimationLoop(() => {
        if (disposed) return;
        const time = performance.now() / 1000;
        overlay.scale.setScalar(1 + 0.08 * Math.sin(time * 2.4));
        overlay.rotation.z = time * 0.2;

        myRenderer.render(scene, camera);

        // World pose of the XR viewer camera, relative to the first frame.
        const xrCamera = myRenderer.xr.getCamera();
        xrCamera.getWorldPosition(tmpPos);
        xrCamera.getWorldQuaternion(tmpQuat);
        if (!originCaptured) {
          originPos.copy(tmpPos);
          originQuat.copy(tmpQuat);
          originCaptured = true;
        }
        invOrigin.copy(originQuat).invert();
        deltaPos.copy(tmpPos).sub(originPos).applyQuaternion(invOrigin);
        deltaQuat.copy(invOrigin).multiply(tmpQuat);
        euler.setFromQuaternion(deltaQuat, 'YXZ');

        const pose = xrPoseRef.current;
        pose.x = clampMetres(deltaPos.x);
        pose.y = clampMetres(deltaPos.y);
        pose.z = clampMetres(deltaPos.z);
        pose.yaw = wrapDeg(THREE.MathUtils.radToDeg(euler.y));
        pose.pitch = clamp(THREE.MathUtils.radToDeg(euler.x), -90, 90);
        pose.roll = wrapDeg(THREE.MathUtils.radToDeg(euler.z));
      });
    } catch (err) {
      try {
        session?.end();
      } catch {
        // ignore
      }
      try {
        renderer?.dispose();
      } catch {
        // ignore
      }
      try {
        renderer?.domElement.remove();
      } catch {
        // ignore
      }
      xrActiveRef.current = false;
      xrHandleRef.current = null;
      if (mountedRef.current) {
        setXrBusy(false);
        setXrRunning(false);
        const reason = err instanceof Error ? err.message : 'nicht verfügbar';
        setSensorNote(`AR-Kamera nicht verfügbar (${reason}) – Gyro/Touch bleibt aktiv.`);
      }
    }
  };

  const stopAR = () => {
    const handle = xrHandleRef.current;
    if (!handle) return;
    try {
      void handle.session.end();
    } catch {
      handle.stop();
    }
  };

  // ------------------------------------------------------------- touch field
  const onPadDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    pointerRef.current = {id: event.pointerId, x: event.clientX, y: event.clientY};
  };

  const onPadMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;

    const touch = touchRef.current;
    if (touchMode === 'rotate') {
      touch.yaw = wrapDeg(touch.yaw + dx * 0.35);
    } else {
      touch.x = clampMetres(touch.x + dx / 200);
      touch.z = clampMetres(touch.z + dy / 200);
    }
  };

  const onPadUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerRef.current?.id === event.pointerId) pointerRef.current = null;
  };

  // ------------------------------------------------------------------- render
  const connLabel =
    connState === 'connected'
      ? 'Verbunden'
      : connState === 'connecting'
        ? 'Verbinde…'
        : connState === 'disconnected'
          ? 'Getrennt'
          : 'Fehler';
  const connColor =
    connState === 'connected'
      ? UI.ok
      : connState === 'connecting'
        ? UI.warn
        : connState === 'disconnected'
          ? UI.warn
          : UI.err;

  const sensorLabel = xrRunning
    ? 'AR-Kamera aktiv (WebXR)'
    : gyroLive
      ? 'Gyro/Bewegung aktiv'
      : sensorGranted
        ? 'Sensoren freigegeben – warte auf Daten'
        : 'aus – „Sensoren erlauben“ tippen';
  const sensorColor = xrRunning || gyroLive ? UI.ok : sensorGranted ? UI.warn : UI.faint;

  return (
    <div style={{minHeight: '100dvh', background: UI.bg, color: UI.text}}>
      <div
        style={{
          maxWidth: 480,
          margin: '0 auto',
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          minHeight: '100dvh',
          boxSizing: 'border-box',
          fontFamily: "'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
        }}
      >
        <header style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
          <div>
            <div style={{fontSize: 10, letterSpacing: '.18em', textTransform: 'uppercase', color: UI.faint}}>
              3D Sound Studio
            </div>
            <h1 style={{margin: 0, fontSize: 19, fontWeight: 650, lineHeight: 1.25}}>Handy-Kamera</h1>
          </div>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 10px',
              borderRadius: 999,
              background: UI.panel,
              border: `1px solid ${UI.line}`,
              fontSize: 12,
              color: UI.dim,
              whiteSpace: 'nowrap',
            }}
          >
            <span style={{width: 8, height: 8, borderRadius: 999, background: connColor, boxShadow: `0 0 8px ${connColor}`}} />
            {connLabel}
          </span>
        </header>

        <p style={{margin: 0, fontSize: 13, color: UI.dim, lineHeight: 1.4}}>
          Handy bewegen → Kamera in der Szene folgt
        </p>

        <div
          style={{
            background: UI.panel,
            border: `1px solid ${UI.line}`,
            borderRadius: 14,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 12,
          }}
        >
          <div style={{display: 'flex', justifyContent: 'space-between', gap: 10}}>
            <span style={{color: UI.faint}}>Verbindung</span>
            <span style={{color: connColor, textAlign: 'right'}}>{connMsg}</span>
          </div>
          <div style={{display: 'flex', justifyContent: 'space-between', gap: 10}}>
            <span style={{color: UI.faint}}>Sensor</span>
            <span style={{color: sensorColor, textAlign: 'right'}}>{sensorLabel}</span>
          </div>
          <div style={{display: 'flex', justifyContent: 'space-between', gap: 10}}>
            <span style={{color: UI.faint}}>Kamera</span>
            <span style={{color: cameraReady ? UI.ok : UI.faint, textAlign: 'right'}}>
              {cameraReady ? 'Kamera bereit ✓' : 'nicht bereit'}
            </span>
          </div>
        </div>

        <div style={{display: 'flex', flexWrap: 'wrap', gap: 8}}>
          <button type="button" onClick={allowSensors} style={buttonStyle('primary')}>
            Sensoren erlauben
          </button>
          {xrSupported ? (
            <button
              type="button"
              onClick={xrRunning ? stopAR : startAR}
              disabled={xrBusy}
              style={{...buttonStyle('copper'), opacity: xrBusy ? 0.6 : 1}}
            >
              {xrBusy ? 'AR startet…' : xrRunning ? 'AR beenden' : 'AR-Kamera starten'}
            </button>
          ) : null}
          <button type="button" onClick={recenter} style={buttonStyle()}>
            Zentrieren
          </button>
          {connState === 'disconnected' || connState === 'error' ? (
            <button type="button" onClick={() => setRetryKey((k) => k + 1)} style={buttonStyle()}>
              Neu verbinden
            </button>
          ) : null}
        </div>

        {xrSupportedChecked && !xrSupported ? (
          <div style={{fontSize: 11, color: UI.faint, lineHeight: 1.45}}>
            AR-Kamera (WebXR) ist auf diesem Gerät nicht verfügbar – Gyro/Bewegung und das Touch-Feld funktionieren trotzdem.
          </div>
        ) : null}

        {sensorNote ? (
          <div
            style={{
              fontSize: 11,
              color: UI.dim,
              background: 'rgba(56,189,248,.06)',
              border: '1px solid rgba(56,189,248,.2)',
              borderRadius: 10,
              padding: '7px 10px',
              lineHeight: 1.45,
            }}
          >
            {sensorNote}
          </div>
        ) : null}

        <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8}}>
          <span style={{fontSize: 11, letterSpacing: '.12em', textTransform: 'uppercase', color: UI.faint}}>
            Touch-Feld
          </span>
          <div style={{display: 'flex', gap: 4, background: UI.panel, borderRadius: 9, padding: 3, border: `1px solid ${UI.line}`}}>
            <button
              type="button"
              onClick={() => setTouchMode('move')}
              style={{
                ...buttonStyle(),
                padding: '5px 10px',
                fontSize: 11,
                border: 'none',
                background: touchMode === 'move' ? 'rgba(56,189,248,.18)' : 'transparent',
                color: touchMode === 'move' ? UI.accent : UI.dim,
              }}
            >
              Bewegen
            </button>
            <button
              type="button"
              onClick={() => setTouchMode('rotate')}
              style={{
                ...buttonStyle(),
                padding: '5px 10px',
                fontSize: 11,
                border: 'none',
                background: touchMode === 'rotate' ? 'rgba(56,189,248,.18)' : 'transparent',
                color: touchMode === 'rotate' ? UI.accent : UI.dim,
              }}
            >
              Drehen
            </button>
          </div>
        </div>

        <div
          onPointerDown={onPadDown}
          onPointerMove={onPadMove}
          onPointerUp={onPadUp}
          onPointerCancel={onPadUp}
          onLostPointerCapture={onPadUp}
          style={{
            position: 'relative',
            height: '32vh',
            minHeight: 190,
            borderRadius: 16,
            border: `1px dashed ${touchMode === 'move' ? 'rgba(56,189,248,.4)' : 'rgba(255,178,122,.45)'}`,
            background:
              'radial-gradient(circle at 50% 45%, rgba(56,189,248,.08), rgba(255,255,255,.025) 65%)',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'grab',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              pointerEvents: 'none',
              textAlign: 'center',
              color: UI.dim,
              fontSize: 12,
              lineHeight: 1.6,
              padding: '0 18px',
            }}
          >
            <div style={{fontSize: 24, marginBottom: 4, color: touchMode === 'move' ? UI.accent : UI.copper}}>
              {touchMode === 'move' ? '✥' : '⟳'}
            </div>
            {touchMode === 'move'
              ? 'Ziehen bewegt x / z (1 px = 1/200 m)'
              : 'Ziehen dreht die Blickrichtung (Yaw)'}
            <div style={{fontSize: 10, marginTop: 4, color: UI.faint}}>
              Test ohne Sensoren – Offset gilt zusätzlich zu Gyro/AR
            </div>
          </div>
        </div>

        <div
          style={{
            background: UI.panel,
            border: `1px solid ${UI.line}`,
            borderRadius: 12,
            padding: '9px 11px',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: 11,
            lineHeight: 1.7,
            color: UI.dim,
          }}
        >
          <div style={{display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 2}}>
            <span style={{color: UI.faint}}>Live-Pose (25 Hz)</span>
            <span style={{color: readout.source === 'xr' ? UI.copper : UI.accent}}>
              {readout.source === 'xr' ? 'XR' : 'GYRO/TOUCH'}
            </span>
          </div>
          <div>
            x {readout.x.toFixed(2)} m · y {readout.y.toFixed(2)} m · z {readout.z.toFixed(2)} m
          </div>
          <div>
            yaw {readout.yawDeg.toFixed(1)}° · pitch {readout.pitchDeg.toFixed(1)}° · roll{' '}
            {readout.rollDeg.toFixed(1)}°
          </div>
        </div>

        <div style={{fontSize: 10, color: UI.faint, lineHeight: 1.5, textAlign: 'center', paddingBottom: 6}}>
          PeerJS P2P · kein Server nötig · Pose wird {connState === 'connected' ? 'live gesendet' : 'gesendet, sobald verbunden'}
        </div>
      </div>
    </div>
  );
}
