import { useCallback, useEffect, useRef, useState } from "react";
import Peer from "peerjs";
import jsQR from "jsqr";
import "./phoneHud.css";

/* The camera HUD, built to the supplied design: top telemetry bar, centre
   framing guides, tool rail, MOVE/LOOK discs, iPhone-style zoom wheel, and a
   transport bar with photo and record. Tracking uses gimbal-lock-free
   right-handed quaternions (ENU → Three.js YXZ + screen.orientation.angle),
   shortest-arc SLERP smoothing, world-space step integration, in-HUD QR
   pairing (always reachable), and Pause/Resume. */
const PAIR_KEY = "cozyclay.phonePair.v1";
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const SQRT1_2 = Math.SQRT1_2;
const Q_ENU_TO_THREE = [-SQRT1_2, 0, 0, SQRT1_2];

const normalizePair = (value) => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const clampNum = (value, min, max) => Math.min(max, Math.max(min, value));

const quatNormalize = (q) => {
	const len = Math.hypot(q[0], q[1], q[2], q[3]);
	if (!len || !Number.isFinite(len)) return [0, 0, 0, 1];
	return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
};
const quatConj = ([x, y, z, w]) => [-x, -y, -z, w];
const quatMul = (a, b) => {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	return [
		aw * bx + ax * bw + ay * bz - az * by,
		aw * by - ax * bz + ay * bw + az * bx,
		aw * bz + ax * by - ay * bx + az * bw,
		aw * bw - ax * bx - ay * by - az * bz,
	];
};
const quatRotate = ([x, y, z, w], [vx, vy, vz]) => {
	const tx = 2 * (y * vz - z * vy);
	const ty = 2 * (z * vx - x * vz);
	const tz = 2 * (x * vy - y * vx);
	return [
		vx + w * tx + (y * tz - z * ty),
		vy + w * ty + (z * tx - x * tz),
		vz + w * tz + (x * ty - y * tx),
	];
};
const quatFromAxisAngle = (ax, ay, az, rad) => {
	const half = rad * 0.5;
	const s = Math.sin(half);
	return [ax * s, ay * s, az * s, Math.cos(half)];
};
const quatAngleDeg = (a, b) => {
	const dot = clampNum(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]), 0, 1);
	return 2 * Math.acos(dot) * RAD;
};
const quatSlerp = (a, b, t) => {
	let [bx, by, bz, bw] = b;
	let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
	if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
	if (dot > 0.9995) {
		return quatNormalize([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
	}
	const theta0 = Math.acos(dot);
	const theta = theta0 * t;
	const sinTheta0 = Math.sin(theta0);
	const s0 = Math.cos(theta) - (dot * Math.sin(theta)) / sinTheta0;
	const s1 = Math.sin(theta) / sinTheta0;
	return [s0 * a[0] + s1 * bx, s0 * a[1] + s1 * by, s0 * a[2] + s1 * bz, s0 * a[3] + s1 * bw];
};

const getScreenAngleDeg = () => {
	const ang = globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
	return Number.isFinite(Number(ang)) ? Number(ang) : 0;
};

const quatFromDeviceOrientation = (alphaDeg, betaDeg, gammaDeg, screenAngleDeg) => {
	const qZ = quatFromAxisAngle(0, 0, 1, alphaDeg * DEG);
	const qX = quatFromAxisAngle(1, 0, 0, betaDeg * DEG);
	const qY = quatFromAxisAngle(0, 1, 0, gammaDeg * DEG);
	const qDevice = quatMul(quatMul(qZ, qX), qY);
	const qScreen = quatFromAxisAngle(0, 0, 1, -screenAngleDeg * DEG);
	return quatNormalize(quatMul(Q_ENU_TO_THREE, quatMul(qDevice, qScreen)));
};

const quatFromAndroidRotationVector = (qx, qy, qz, qw, screenAngleDeg) => {
	const qDevice = quatNormalize([qx, qy, qz, qw]);
	const qScreen = quatFromAxisAngle(0, 0, 1, -screenAngleDeg * DEG);
	return quatNormalize(quatMul(Q_ENU_TO_THREE, quatMul(qDevice, qScreen)));
};

const quatToYXZDeg = ([x, y, z, w]) => {
	const m13 = 2 * (x * z + w * y);
	const m23 = 2 * (y * z - w * x);
	const m33 = 1 - 2 * (x * x + y * y);
	const m21 = 2 * (x * y + w * z);
	const m22 = 1 - 2 * (x * x + z * z);
	const pitch = Math.asin(-clampNum(m23, -1, 1));
	const yaw = Math.abs(m23) < 0.999999 ? Math.atan2(m13, m33) : Math.atan2(-2 * (x * z - w * y), 1 - 2 * (y * y + z * z));
	const roll = Math.abs(m23) < 0.999999 ? Math.atan2(m21, m22) : 0;
	return { yawDeg: yaw * RAD, pitchDeg: pitch * RAD, rollDeg: roll * RAD };
};

const PEER_CONFIG = {
	config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:global.stun.twilio.com:3478" }] },
};

const FOCAL_STOPS = [24, 35, 50, 85, 120, 200];
const TICKS_PER_SEGMENT = 4;
const ROW_HEIGHT = 10;

const TOOLS = [
	{ id: "orbit", title: "Orbit", d: "M12 3v18M4 12a8 3.6 0 1 0 16 0a8 3.6 0 1 0-16 0M9 5l3-2 3 2" },
	{ id: "move", title: "Move", d: "M5 9 2 12l3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" },
	{ id: "distance", title: "Distance", d: "M4 6v12M20 6v12M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3" },
	{ id: "focus", title: "Focus", d: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6" },
	{ id: "light", title: "Lighting", d: "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" },
	{ id: "grid", title: "Toggle Grid", d: "M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18" },
	{ id: "layers", title: "Layers", d: "M12 3 2 8l10 5 10-5-10-5M2 12l10 5 10-5M2 16l10 5 10-5" },
];

const MODES = ["Orbit", "Free Look", "Pan", "Walkthrough"];

const timecode = (frames, fps) => {
	const total = Math.max(0, Math.round(frames));
	const f = total % Math.max(1, Math.round(fps));
	const s = Math.floor(total / Math.max(1, Math.round(fps)));
	return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
};

const WHEEL_ROWS = (() => {
	const rows = [];
	for (let i = 0; i < FOCAL_STOPS.length; i += 1) {
		rows.push({ mm: FOCAL_STOPS[i], major: true });
		if (i < FOCAL_STOPS.length - 1) {
			for (let s = 1; s < TICKS_PER_SEGMENT; s += 1) {
				const t = s / TICKS_PER_SEGMENT;
				rows.push({ mm: Math.round(FOCAL_STOPS[i] + (FOCAL_STOPS[i + 1] - FOCAL_STOPS[i]) * t), major: false });
			}
		}
	}
	return rows;
})();

function setupJoystick(element, onChange) {
	if (!element) return () => {};
	const knob = element.querySelector(".joy-knob");
	const maxRadius = 28;
	let activePointerId = null;

	const update = (clientX, clientY) => {
		const rect = element.getBoundingClientRect();
		const cx = rect.left + rect.width / 2;
		const cy = rect.top + rect.height / 2;
		let dx = clientX - cx;
		let dy = clientY - cy;
		const dist = Math.hypot(dx, dy);
		if (dist > maxRadius) { dx = (dx / dist) * maxRadius; dy = (dy / dist) * maxRadius; }
		if (knob) knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
		onChange(Number((dx / maxRadius).toFixed(3)), Number((-dy / maxRadius).toFixed(3)));
	};
	const reset = () => {
		activePointerId = null;
		if (knob) knob.style.transform = "translate(-50%, -50%)";
		onChange(0, 0);
	};
	const down = (event) => {
		if (activePointerId !== null) return;
		activePointerId = event.pointerId;
		element.setPointerCapture?.(event.pointerId);
		update(event.clientX, event.clientY);
	};
	const move = (event) => { if (event.pointerId === activePointerId) update(event.clientX, event.clientY); };
	const up = (event) => { if (event.pointerId === activePointerId) reset(); };

	element.addEventListener("pointerdown", down);
	element.addEventListener("pointermove", move);
	element.addEventListener("pointerup", up);
	element.addEventListener("pointercancel", up);
	return () => {
		element.removeEventListener("pointerdown", down);
		element.removeEventListener("pointermove", move);
		element.removeEventListener("pointerup", up);
		element.removeEventListener("pointercancel", up);
	};
}

export default function PhonePage({ pairId = "" }) {
	let storedPair = "";
	try { storedPair = normalizePair(globalThis.localStorage?.getItem(PAIR_KEY)); } catch { storedPair = ""; }
	const initialPair = normalizePair(pairId) || storedPair;

	const [connected, setConnected] = useState(false);
	const [status, setStatus] = useState(initialPair ? "Verbinde…" : "Nicht verbunden");
	const [pairCode, setPairCode] = useState(initialPair);
	const [pairDraft, setPairDraft] = useState(initialPair);
	const [pairOpen, setPairOpen] = useState(!initialPair);
	const [pairAttempt, setPairAttempt] = useState(0);
	const [live, setLive] = useState(false);
	const [paused, setPaused] = useState(false);
	const [telemetry, setTelemetry] = useState({ x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 });
	const [transport, setTransport] = useState({ frame: 0, frames: 0, fps: 24, playing: false });
	const [mode, setMode] = useState(MODES[0]);
	const [tool, setTool] = useState("orbit");
	const [wheelIndex, setWheelIndex] = useState(2 * TICKS_PER_SEGMENT);
	const [recording, setRecording] = useState(false);
	const [gridOn, setGridOn] = useState(true);
	const [flash, setFlash] = useState(false);
	const [sensorsOn, setSensorsOn] = useState(false);
	const [scanning, setScanning] = useState(false);
	const [stabOn, setStabOn] = useState(true);
	const [walkOn, setWalkOn] = useState(false);
	const [stepLength, setStepLength] = useState(0.65);
	const [calibOpen, setCalibOpen] = useState(false);
	const [arcoreActive, setArcoreActive] = useState(false);
	const [invert, setInvert] = useState({ yaw: false, pitch: false, roll: false });

	const peerRef = useRef(null);
	const connRef = useRef(null);
	const poseConnRef = useRef(null);
	const frameRef = useRef(null);
	const liveRef = useRef(false);
	const pausedRef = useRef(false);
	const rawQuatRef = useRef(null);
	const baseQuatRef = useRef(null);
	const smoothQuatRef = useRef(null);
	const lastTickRef = useRef(0);
	const eulerFallbackBaseRef = useRef(null);
	const poseRef = useRef({ x: 0, y: 0, z: 0, yawDeg: 0, pitchDeg: 0, rollDeg: 0 });
	const moveRef = useRef({ x: 0, y: 0 });
	const lookRef = useRef({ x: 0, y: 0 });
	const shellRef = useRef(null);
	const trackRef = useRef(null);
	const wheelIndexRef = useRef(wheelIndex);
	const videoRef = useRef(null);
	const scanStreamRef = useRef(null);
	const scanStopRef = useRef(false);
	const stabRef = useRef(true);
	const walkRef = useRef(false);
	const stepLengthRef = useRef(0.65);
	const invertRef = useRef(invert);
	const arcoreRef = useRef(false);
	const arcoreBaseRef = useRef(null);
	const stepQueueRef = useRef(0);
	const walkWorldRef = useRef({ x: 0, z: 0 });
	const stepArmedRef = useRef(true);
	const stepLastAtRef = useRef(0);

	useEffect(() => {
		document.documentElement.dataset.phoneHud = "1";
		return () => { delete document.documentElement.dataset.phoneHud; };
	}, []);

	const connectWithCode = (raw) => {
		const code = normalizePair(raw);
		if (code.length < 6) { setStatus("Pair-Code zu kurz"); return false; }
		setPairDraft(code);
		try { globalThis.localStorage?.setItem(PAIR_KEY, code); } catch { /* private mode */ }
		setConnected(false);
		setStatus("Verbinde…");
		setPairCode(code);
		setPairOpen(false);
		setPairAttempt((attempt) => attempt + 1);
		return true;
	};

	const disconnect = () => {
		try { poseConnRef.current?.close(); } catch { /* ignore */ }
		try { connRef.current?.close(); } catch { /* ignore */ }
		try { peerRef.current?.destroy(); } catch { /* ignore */ }
		poseConnRef.current = null;
		connRef.current = null;
		peerRef.current = null;
		setPairCode("");
		setConnected(false);
		setLive(false);
		liveRef.current = false;
		setStatus("Getrennt");
		try { globalThis.localStorage?.removeItem(PAIR_KEY); } catch { /* ignore */ }
		setPairOpen(true);
	};

	const stopScan = () => {
		scanStopRef.current = true;
		const stream = scanStreamRef.current;
		if (stream) stream.getTracks().forEach((track) => { try { track.stop(); } catch { /* ignore */ } });
		scanStreamRef.current = null;
		setScanning(false);
	};

	const startScan = async () => {
		try {
			if (!globalThis.navigator?.mediaDevices?.getUserMedia) { setStatus("Keine Kamera verfügbar"); return; }
			const stream = await globalThis.navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
			scanStopRef.current = false;
			scanStreamRef.current = stream;
			setScanning(true);
			setStatus("QR-Code scannen…");
		} catch { setStatus("Kamera-Zugriff verweigert"); }
	};

	useEffect(() => () => { scanStreamRef.current?.getTracks?.().forEach((track) => { try { track.stop(); } catch { /* ignore */ } }); }, []);
	useEffect(() => { stabRef.current = stabOn; }, [stabOn]);
	useEffect(() => { walkRef.current = walkOn; }, [walkOn]);
	useEffect(() => { stepLengthRef.current = stepLength; }, [stepLength]);
	useEffect(() => { pausedRef.current = paused; }, [paused]);
	useEffect(() => { invertRef.current = invert; }, [invert]);

	const feedStepMotion = (ax, ay, az) => {
		if (pausedRef.current || !walkRef.current) return;
		const verticalMag = Math.abs(ay);
		const now = performance.now();
		if (verticalMag > 2.4 && stepArmedRef.current && now - stepLastAtRef.current > 450) {
			stepArmedRef.current = false;
			stepLastAtRef.current = now;
			stepQueueRef.current += stepLengthRef.current;
		}
		if (verticalMag < 0.9) stepArmedRef.current = true;
	};

	const stepOnce = () => { stepQueueRef.current += stepLengthRef.current; };

	const recenter = () => {
		baseQuatRef.current = rawQuatRef.current ? [...rawQuatRef.current] : null;
		smoothQuatRef.current = rawQuatRef.current ? [...rawQuatRef.current] : null;
		eulerFallbackBaseRef.current = null;
		arcoreBaseRef.current = null;
		stepQueueRef.current = 0;
		walkWorldRef.current = { x: 0, z: 0 };
		poseRef.current = { x: 0, y: 0, z: 0, yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
		window.dispatchEvent(new CustomEvent("cozyclay:phone-recentre"));
	};

	useEffect(() => { wheelIndexRef.current = wheelIndex; }, [wheelIndex]);

	useEffect(() => {
		if (!pairCode) { setConnected(false); setStatus("Nicht verbunden"); return undefined; }
		const peer = new Peer(PEER_CONFIG);
		peerRef.current = peer;
		let cancelled = false;
		peer.on("open", () => {
			if (cancelled) return;
			const conn = peer.connect(pairCode, { reliable: true, label: "control" });
			connRef.current = conn;
			conn.on("open", () => {
				setConnected(true);
				setPairOpen(false);
				setStatus("Verbunden");
				try {
					const poseConn = peer.connect(pairCode, { reliable: false, label: "pose" });
					poseConnRef.current = poseConn;
					poseConn.on("close", () => { if (poseConnRef.current === poseConn) poseConnRef.current = null; });
				} catch { /* fallback to control channel */ }
			});
			conn.on("close", () => {
				setConnected(false);
				setStatus("Getrennt");
				liveRef.current = false;
				setLive(false);
				setPairOpen(true);
				const img = frameRef.current;
				if (img) img.removeAttribute("src");
			});
			conn.on("data", (data) => {
				if (!data) return;
				if (data.type === "frame" && typeof data.img === "string") {
					const img = frameRef.current;
					if (img) img.src = data.img;
					if (!liveRef.current) { liveRef.current = true; setLive(true); }
				}
				if (data.type === "state") {
					if (data.camera) setTelemetry(data.camera);
					if (data.transport) setTransport(data.transport);
				}
				if (data.type === "rec") setRecording(Boolean(data.on));
			});
		});
		peer.on("error", (error) => {
			const type = error?.type ?? "unbekannt";
			setConnected(false);
			setPairOpen(true);
			setStatus(type === "peer-unavailable" ? "Code nicht gefunden" : type === "network" ? "Netzwerkfehler" : `Fehler: ${type}`);
		});
		return () => {
			cancelled = true;
			try { poseConnRef.current?.close(); } catch { /* ignore */ }
			try { connRef.current?.close(); } catch { /* ignore */ }
			try { peer.destroy(); } catch { /* ignore */ }
			poseConnRef.current = null;
			connRef.current = null;
			peerRef.current = null;
		};
	}, [pairCode, pairAttempt]);

	useEffect(() => {
		const timer = window.setInterval(() => {
			const controlConn = connRef.current;
			const poseConn = poseConnRef.current;
			const sender = poseConn && poseConn.open ? poseConn : controlConn;
			if (!sender || !sender.open || pausedRef.current) return;

			const now = performance.now();
			const dt = lastTickRef.current ? Math.min(0.1, (now - lastTickRef.current) / 1000) : 0.033;
			lastTickRef.current = now;

			const pose = poseRef.current;
			const move = moveRef.current;
			const look = lookRef.current;
			const arcore = arcoreRef.current;
			const inv = invertRef.current;

			let yawDeg = pose.yawDeg;
			let pitchDeg = pose.pitchDeg;
			let rollDeg = pose.rollDeg;

			if (!arcore && rawQuatRef.current) {
				const rawQ = rawQuatRef.current;
				if (!baseQuatRef.current) baseQuatRef.current = [...rawQ];
				if (!smoothQuatRef.current) smoothQuatRef.current = [...rawQ];
				const angDiff = quatAngleDeg(smoothQuatRef.current, rawQ);
				if (!stabRef.current) {
					smoothQuatRef.current = quatSlerp(smoothQuatRef.current, rawQ, 1 - Math.exp(-dt * 32));
				} else if (angDiff >= 0.35) {
					smoothQuatRef.current = quatSlerp(smoothQuatRef.current, rawQ, 1 - Math.exp(-dt * 6.5));
				}
				const qRel = quatMul(quatConj(baseQuatRef.current), smoothQuatRef.current);
				const euler = quatToYXZDeg(qRel);
				yawDeg = euler.yawDeg;
				pitchDeg = euler.pitchDeg;
				rollDeg = stabRef.current ? euler.rollDeg * 0.25 : euler.rollDeg;
			}

			yawDeg = (inv.yaw ? -yawDeg : yawDeg) - look.x * 30;
			pitchDeg = clampNum((inv.pitch ? -pitchDeg : pitchDeg) + look.y * 24, -80, 80);
			rollDeg = clampNum(inv.roll ? -rollDeg : rollDeg, -75, 75);

			if (!arcore) {
				const pending = stepQueueRef.current;
				if (pending > 0.0001) {
					const consume = Math.min(pending, 1.4 * dt);
					stepQueueRef.current -= consume;
					const heading = yawDeg * DEG;
					walkWorldRef.current.x += -Math.sin(heading) * consume;
					walkWorldRef.current.z += -Math.cos(heading) * consume;
				}
			}

			try {
				sender.send({
					type: "pose",
					x: pose.x + (arcore ? 0 : move.x * 2),
					y: pose.y,
					z: pose.z + (arcore ? 0 : move.y * 2),
					walkX: arcore ? 0 : walkWorldRef.current.x,
					walkZ: arcore ? 0 : walkWorldRef.current.z,
					worldWalk: !arcore,
					yawDeg,
					pitchDeg,
					rollDeg,
					source: arcore ? "arcore" : "phone",
					mode,
					t: now,
				});
			} catch { /* ignore transient channel closure */ }
		}, 25);
		return () => clearInterval(timer);
	}, [mode]);

	useEffect(() => {
		window.__phone = {
			get pose() { return { ...poseRef.current }; },
			get move() { return { ...moveRef.current }; },
			get look() { return { ...lookRef.current }; },
			get stepQueue() { return stepQueueRef.current; },
			get walkOffset() { return Math.hypot(walkWorldRef.current.x, walkWorldRef.current.z); },
			get walkWorld() { return { ...walkWorldRef.current }; },
			get stabOn() { return stabRef.current; },
			get walkOn() { return walkRef.current; },
			get paused() { return pausedRef.current; },
			get arcore() { return arcoreRef.current; },
		};
		return () => { delete window.__phone; };
	}, []);

	useEffect(() => {
		if (typeof window === "undefined" || !window.AndroidSensors) return undefined;
		window.__nativeRotationVector = (qx, qy, qz, qw) => {
			if (arcoreRef.current) return;
			const q = quatFromAndroidRotationVector(qx, qy, qz, qw, getScreenAngleDeg());
			rawQuatRef.current = q;
			if (!baseQuatRef.current) baseQuatRef.current = [...q];
			if (!smoothQuatRef.current) smoothQuatRef.current = [...q];
			setSensorsOn(true);
		};
		window.__nativeOrientation = (alpha, beta, gamma) => {
			if (arcoreRef.current || rawQuatRef.current) return;
			const wrap = (v) => ((v + 540) % 360) - 180;
			if (!eulerFallbackBaseRef.current) eulerFallbackBaseRef.current = { alpha, beta, gamma };
			const base = eulerFallbackBaseRef.current;
			poseRef.current.yawDeg = wrap(alpha - base.alpha);
			poseRef.current.pitchDeg = clampNum(beta - base.beta, -80, 80);
			poseRef.current.rollDeg = wrap(gamma - base.gamma);
			setSensorsOn(true);
		};
		window.__nativeMotion = (ax, ay, az) => { if (!arcoreRef.current) feedStepMotion(ax, ay, az); };
		window.__nativeArPose = (px, py, pz, qx, qy, qz, qw) => {
			const q = quatNormalize([qx, qy, qz, qw]);
			arcoreRef.current = true;
			setArcoreActive(true);
			setSensorsOn(true);
			if (!arcoreBaseRef.current) {
				arcoreBaseRef.current = { p: [px, py, pz], q };
				poseRef.current = { x: 0, y: 0, z: 0, yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
				return;
			}
			const base = arcoreBaseRef.current;
			const qInv = quatConj(base.q);
			const rel = quatMul(qInv, q);
			const euler = quatToYXZDeg(rel);
			const world = [px - base.p[0], py - base.p[1], pz - base.p[2]];
			const db = quatRotate(qInv, world);
			const r0 = db[0], f0 = -db[2];
			const yr = euler.yawDeg * DEG, cs = Math.cos(yr), sn = Math.sin(yr);
			poseRef.current = {
				x: r0 * cs + f0 * sn,
				y: db[1],
				z: -r0 * sn + f0 * cs,
				yawDeg: euler.yawDeg,
				pitchDeg: euler.pitchDeg,
				rollDeg: euler.rollDeg,
			};
		};
		try { window.AndroidSensors.start(); } catch { /* optional */ }
		setSensorsOn(true);
		return () => {
			delete window.__nativeRotationVector;
			delete window.__nativeOrientation;
			delete window.__nativeMotion;
			delete window.__nativeArPose;
			try { window.AndroidSensors.stop?.(); } catch { /* optional */ }
		};
	}, []);

	const enableSensors = useCallback(async () => {
		if (typeof window !== "undefined" && window.AndroidSensors) {
			try { window.AndroidSensors.start?.(); } catch { /* optional */ }
			setSensorsOn(true);
			return;
		}
		try {
			if (typeof DeviceOrientationEvent !== "undefined" && DeviceOrientationEvent.requestPermission) {
				const answer = await DeviceOrientationEvent.requestPermission();
				if (answer !== "granted") return;
			}
			const onOrientation = (event) => {
				if (arcoreRef.current) return;
				const { alpha = 0, beta = 0, gamma = 0 } = event;
				const q = quatFromDeviceOrientation(alpha || 0, beta || 0, gamma || 0, getScreenAngleDeg());
				rawQuatRef.current = q;
				if (!baseQuatRef.current) baseQuatRef.current = [...q];
				if (!smoothQuatRef.current) smoothQuatRef.current = [...q];
			};
			window.addEventListener("deviceorientation", onOrientation);
			let gx = 0, gy = 0, gz = 0, gravityReady = false;
			const onMotion = (event) => {
				if (arcoreRef.current) return;
				const lin = event.acceleration;
				if (lin && Number.isFinite(lin.x) && Number.isFinite(lin.y) && Number.isFinite(lin.z)) {
					feedStepMotion(lin.x, lin.y, lin.z);
					return;
				}
				const acc = event.accelerationIncludingGravity;
				if (!acc) return;
				if (!gravityReady) { gx = acc.x || 0; gy = acc.y || 0; gz = acc.z || 0; gravityReady = true; }
				gx = gx * 0.9 + (acc.x || 0) * 0.1;
				gy = gy * 0.9 + (acc.y || 0) * 0.1;
				gz = gz * 0.9 + (acc.z || 0) * 0.1;
				feedStepMotion((acc.x || 0) - gx, (acc.y || 0) - gy, (acc.z || 0) - gz);
			};
			window.addEventListener("devicemotion", onMotion);
			setSensorsOn(true);
		} catch { /* sensors are optional */ }
	}, []);

	useEffect(() => {
		const auto = (event) => {
			const tag = event?.target?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA") return;
			void enableSensors();
			try {
				if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
					void document.documentElement.requestFullscreen().catch(() => {});
				}
				void globalThis.screen?.orientation?.lock?.("landscape")?.catch?.(() => {});
			} catch { /* optional */ }
		};
		document.addEventListener("pointerdown", auto, { once: true });
		return () => document.removeEventListener("pointerdown", auto);
	}, [enableSensors]);

	useEffect(() => {
		const stopMove = setupJoystick(document.getElementById("joyMove"), (x, y) => { moveRef.current = { x, y }; });
		const stopLook = setupJoystick(document.getElementById("joyLook"), (x, y) => { lookRef.current = { x, y }; });
		return () => { stopMove(); stopLook(); };
	}, []);

	useEffect(() => {
		const shell = shellRef.current;
		if (!shell) return undefined;
		let dragging = false, startY = 0, startIndex = 0;
		const down = (event) => { dragging = true; startY = event.clientY; startIndex = wheelIndexRef.current; shell.setPointerCapture?.(event.pointerId); };
		const move = (event) => { if (!dragging) return; setWheelIndex(Math.max(0, Math.min(WHEEL_ROWS.length - 1, startIndex + Math.round((startY - event.clientY) / ROW_HEIGHT)))); };
		const up = () => { dragging = false; };
		shell.addEventListener("pointerdown", down);
		shell.addEventListener("pointermove", move);
		shell.addEventListener("pointerup", up);
		shell.addEventListener("pointercancel", up);
		return () => {
			shell.removeEventListener("pointerdown", down);
			shell.removeEventListener("pointermove", move);
			shell.removeEventListener("pointerup", up);
			shell.removeEventListener("pointercancel", up);
		};
	}, []);

	useEffect(() => {
		const id = window.setTimeout(() => {
			const shell = shellRef.current, track = trackRef.current;
			if (!shell || !track) return;
			track.style.transform = `translateY(${shell.clientHeight / 2 - (wheelIndexRef.current * ROW_HEIGHT + ROW_HEIGHT / 2)}px)`;
		}, 120);
		return () => clearTimeout(id);
	}, [live]);

	const fovOf = (mm) => Math.round((2 * Math.atan(36 / (2 * mm)) * 180) / Math.PI);
	const setZoomMm = (next) => {
		const clamped = Math.max(0, Math.min(WHEEL_ROWS.length - 1, next));
		setWheelIndex(clamped);
		command("lens", fovOf(WHEEL_ROWS[clamped].mm));
	};
	const focalMm = WHEEL_ROWS[Math.max(0, Math.min(WHEEL_ROWS.length - 1, wheelIndex))].mm;
	const fovDeg = fovOf(focalMm);

	useEffect(() => {
		const shell = shellRef.current, track = trackRef.current;
		if (!shell || !track) return;
		track.style.transform = `translateY(${shell.clientHeight / 2 - (wheelIndex * ROW_HEIGHT + ROW_HEIGHT / 2)}px)`;
	}, [wheelIndex, live]);

	const command = (action, value) => {
		const conn = connRef.current;
		if (conn && conn.open) conn.send({ type: "command", action, value });
	};
	const capture = () => { setFlash(true); window.setTimeout(() => setFlash(false), 180); command("capture"); };
	const toggleRecord = () => { const next = !recording; setRecording(next); command("record", next); };
	const connectPair = () => connectWithCode(pairDraft);

	useEffect(() => {
		if (!scanning) return undefined;
		const video = videoRef.current, stream = scanStreamRef.current;
		if (!video || !stream) return undefined;
		video.srcObject = stream;
		video.setAttribute("playsinline", "");
		void video.play?.().catch(() => {});
		const canvas = document.createElement("canvas");
		const context = canvas.getContext("2d", { willReadFrequently: true });
		let raf = 0, last = 0;
		const tick = (now) => {
			raf = requestAnimationFrame(tick);
			if (scanStopRef.current || now - last < 100) return;
			last = now;
			if (!context || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
			const w = 480, h = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * w));
			if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
			try {
				context.drawImage(video, 0, 0, w, h);
				const decoded = jsQR(context.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" });
				if (!decoded?.data) return;
				let code = decoded.data.trim();
				try { const url = new URL(code); code = url.searchParams.get("pair") || code; } catch { /* raw */ }
				code = normalizePair(code);
				stopScan();
				if (code.length >= 6) connectWithCode(code);
				else setStatus("QR-Code ohne Pair-ID");
			} catch { /* retry next frame */ }
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [scanning]);

	const progress = transport.frames ? (transport.frame / transport.frames) * 100 : 0;

	return (
		<>
			<img ref={frameRef} id="engine-canvas" alt="" style={{ objectFit: "cover", display: live ? "block" : "none" }} />
			{!live && connected && (
				<div style={{ position: "fixed", inset: 0, zIndex: 1, display: "grid", placeItems: "center", color: "#4d6076", font: "12px/1.4 -apple-system, system-ui, sans-serif", background: "#060607" }}>
					Warte auf das Bild der Szene…
				</div>
			)}
			<div className={`shutter-flash${flash ? " flash" : ""}`} id="shutterFlash" />
			<div className="rotate-hint">
				<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M4 9a8 8 0 0 1 13-3M18 4v3h-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
				<b>Handy quer halten</b>
				<span>Die Kamera-Steuerung ist im Querformat.</span>
			</div>

			<div className="hud">
				<header className="top-bar">
					<div className="top-left">
						<button className="btn-back" id="btnBack" onClick={() => history.back()}>
							<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
							Back
						</button>
						<div className="divider-v" />
						<span className="cam-title">Camera 01: {mode} View</span>
						<div className="telemetry">
							<span><span className="lbl">X:</span>{telemetry.x.toFixed(2)} m</span>
							<span><span className="lbl">Y:</span>{telemetry.y.toFixed(2)} m</span>
							<span><span className="lbl">Z:</span>{telemetry.z.toFixed(2)} m</span>
							<span>
								<span className="lbl">Rotation:</span>
								<span className="lbl">X</span> {telemetry.rotX?.toFixed?.(1) ?? "0.0"}°&nbsp;&nbsp;
								<span className="lbl">Y</span> {telemetry.rotY?.toFixed?.(1) ?? "0.0"}°&nbsp;&nbsp;
								<span className="lbl">Z</span> {telemetry.rotZ?.toFixed?.(1) ?? "0.0"}°
							</span>
						</div>
					</div>
					<div className="top-right">
						<div className="lens-badge">{focalMm} mm</div>
						<button type="button" className={"mode-chip" + (paused ? " paused" : "")} onClick={() => setPaused((v) => !v)} title="Kamera-Tracking pausieren / fortsetzen">
							{paused ? "WEITER" : "PAUSE"}
						</button>
						<button type="button" className={"mode-chip" + (stabOn ? " on" : "")} onClick={() => setStabOn((v) => !v)} title="Stab: Gimbal-Dämpfung an/aus">STAB</button>
						<button type="button" className={"mode-chip" + (walkOn ? " on" : "")} onClick={() => setWalkOn((v) => !v)} title="Walk: Schritterkennung an/aus">WALK</button>
						<button type="button" className={"mode-chip" + (pairOpen ? " on" : "")} onClick={() => setPairOpen((v) => !v)} title="QR-Code scannen / Pair-Code">
							{connected ? "PAIR" : "PAIREN"}
						</button>
						<button type="button" className={"mode-chip" + (calibOpen ? " on" : "")} onClick={() => setCalibOpen((v) => !v)} title="Kalibrierung">⚙</button>
						{arcoreActive && <span className="mode-chip on" title="ARCore 6DoF aktiv">AR</span>}
						<button type="button" className={"sensor-btn" + (sensorsOn ? " on" : "")} onClick={enableSensors} title="Sensoren erlauben">{sensorsOn ? "Sensor an" : "Sensoren"}</button>
						<div className="rec-status" data-on={recording ? "true" : "false"} data-paused={paused ? "true" : "false"}>
							<span className="rec-dot" />
							<span>{recording ? "REC" : "LIVE"} • {paused ? "Pausiert" : connected ? "Preview" : "Standby"}</span>
						</div>
					</div>
				</header>

				{calibOpen && (
					<div className="calib-menu" role="dialog" aria-label="Kalibrierung">
						<div className="calib-title">Kalibrierung</div>
						<div className="calib-row"><span>Stab <em>Gimbal-Dämpfung</em></span><button type="button" className={"calib-toggle" + (stabOn ? " on" : "")} onClick={() => setStabOn((v) => !v)}>{stabOn ? "AN" : "AUS"}</button></div>
						<div className="calib-row"><span>Walk <em>Schritterkennung</em></span><button type="button" className={"calib-toggle" + (walkOn ? " on" : "")} onClick={() => setWalkOn((v) => !v)}>{walkOn ? "AN" : "AUS"}</button></div>
						<label className="calib-row calib-range">
							<span>Schrittlänge</span>
							<input type="range" min="0.3" max="1.2" step="0.05" value={stepLength} onChange={(e) => setStepLength(Number(e.target.value))} />
							<b>{stepLength.toFixed(2)} m</b>
						</label>
						<div className="calib-invert-grid">
							<button type="button" className={"calib-invert-btn" + (invert.yaw ? " on" : "")} onClick={() => setInvert((v) => ({ ...v, yaw: !v.yaw }))}>Inv Yaw</button>
							<button type="button" className={"calib-invert-btn" + (invert.pitch ? " on" : "")} onClick={() => setInvert((v) => ({ ...v, pitch: !v.pitch }))}>Inv Pitch</button>
							<button type="button" className={"calib-invert-btn" + (invert.roll ? " on" : "")} onClick={() => setInvert((v) => ({ ...v, roll: !v.roll }))}>Inv Roll</button>
						</div>
						<button type="button" className="calib-action" onClick={stepOnce}>+1 Schritt testen</button>
						<button type="button" className="calib-action" onClick={recenter}>Kamera neu zentrieren (0°)</button>
						<div className="calib-state">{arcoreActive ? "Tracking: ARCore 6DoF" : "Tracking: Quaternion" + (walkOn ? " + Schritte" : "")}</div>
					</div>
				)}

				<main className="viewport-area">
					<div className="grid-overlay" id="gridOverlay" style={{ display: gridOn ? "block" : "none" }}>
						<div className="grid-line-v grid-v1" /><div className="grid-line-v grid-v2" />
						<div className="grid-line-h grid-h1" /><div className="grid-line-h grid-h2" />
						<div className="crosshair" style={{ left: "33.333%", top: "33.333%" }} />
						<div className="crosshair" style={{ left: "66.666%", top: "33.333%" }} />
						<div className="crosshair" style={{ left: "33.333%", top: "66.666%" }} />
						<div className="crosshair" style={{ left: "66.666%", top: "66.666%" }} />
						<div className="crosshair center" style={{ left: "50%", top: "50%" }} />
					</div>
					<div className="frame-brackets"><div className="bracket tl" /><div className="bracket tr" /><div className="bracket bl" /><div className="bracket br" /></div>
					<aside className="left-toolbar" id="leftToolbar">
						{TOOLS.map((entry) => (
							<button key={entry.id} className={"tool-btn" + (tool === entry.id ? " active" : "")} data-tool={entry.id} title={entry.title} onClick={() => { setTool(entry.id); if (entry.id === "grid") setGridOn((v) => !v); command("tool", entry.id); }}>
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={entry.d} /></svg>
							</button>
						))}
					</aside>
					<div className="joystick joystick-move" id="joyMove">
						<span className="joy-dir up"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="18 15 12 9 6 15" /></svg></span>
						<span className="joy-dir down"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg></span>
						<span className="joy-dir left"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 18 9 12 15 6" /></svg></span>
						<span className="joy-dir right"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg></span>
						<div className="joy-knob">MOVE</div>
					</div>
					<div className="joystick joystick-look" id="joyLook">
						<span className="joy-dir up"><svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><polygon points="5,2 9,8 1,8" /></svg></span>
						<span className="joy-dir down"><svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><polygon points="5,8 9,2 1,2" /></svg></span>
						<span className="joy-dir left"><svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><polygon points="2,5 8,1 8,9" /></svg></span>
						<span className="joy-dir right"><svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><polygon points="8,5 2,1 2,9" /></svg></span>
						<div className="joy-knob">LOOK</div>
					</div>
					<aside className="zoom-panel">
						<div className="zoom-title">Zoom</div>
						<button className="zoom-step-btn" id="zoomIn" onClick={() => setZoomMm(Math.min(WHEEL_ROWS.length - 1, wheelIndex + TICKS_PER_SEGMENT))}>+</button>
						<div className="zoom-wheel-shell" id="zoomWheel" ref={shellRef}>
							<div className="zoom-center-marker"><div className="zoom-center-tab"><div className="zoom-center-needle" /></div></div>
							<div className="zoom-wheel-mask">
								<div className="zoom-wheel-track" id="zoomWheelTrack" ref={trackRef}>
									{WHEEL_ROWS.map((row, idx) => (
										<div key={`${row.mm}-${idx}`} className={"wheel-tick-row" + (row.major ? " major" : "")} data-idx={idx}>
											<span className="wheel-tick" />
											{row.major && <span className="wheel-label">{row.mm}mm</span>}
										</div>
									))}
								</div>
							</div>
						</div>
						<button className="zoom-step-btn" id="zoomOut" onClick={() => setZoomMm(Math.max(0, wheelIndex - TICKS_PER_SEGMENT))}>−</button>
						<div className="fov-label" id="fovLabel">FOV {fovDeg}°</div>
					</aside>
				</main>

				<footer className="bottom-bar">
					<div className="timeline-section">
						<div className="timecode"><span>{timecode(transport.frame, transport.fps)}</span><span className="total"> / {timecode(transport.frames, transport.fps)}</span></div>
						<div className="timeline-track" id="timelineTrack">
							<div className="timeline-rail">
								<div className="timeline-progress" style={{ width: `${progress}%` }} />
								<div className="keyframe" style={{ left: "22%" }} /><div className="keyframe" style={{ left: "38%" }} /><div className="keyframe" style={{ left: "74%" }} />
								<div className="playhead-bar" style={{ left: `${progress}%` }} />
							</div>
						</div>
					</div>
					<div className="transport-controls">
						<button className="transport-btn" title="Skip Back" onClick={() => command("toStart")}><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="11 19 2 12 11 5 11 19" /><polygon points="22 19 13 12 22 5 22 19" /></svg></button>
						<button className="transport-btn" title="Step Back" onClick={() => command("stepBack")}><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="11 19 2 12 11 5 11 19" /><polygon points="22 19 13 12 22 5 22 19" /></svg></button>
						<button className="transport-btn" title="Play / Pause" onClick={() => command("togglePlay")}>
							{transport.playing
								? <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
								: <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20" /></svg>}
						</button>
						<button className="transport-btn" title="Forward" onClick={() => command("stepForward")}><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 19 22 12 13 5 13 19" /><polygon points="2 19 11 12 2 5 2 19" /></svg></button>
						<button className="photo-btn" title="Take Photo" onClick={capture} />
						<button className={"record-btn" + (recording ? " recording" : "")} title="Record Video" onClick={toggleRecord} />
					</div>
					<div className="mode-switcher" id="modeSwitcher">
						{MODES.map((entry) => (
							<button key={entry} className={"mode-btn" + (mode === entry ? " active" : "")} data-mode={entry} onClick={() => { setMode(entry); command("mode", entry); }}>{entry}</button>
						))}
					</div>
				</footer>
			</div>

			{(pairOpen || !connected) && !scanning && (
				<div className="cam-pair" role="dialog" aria-label="Mit dem Desktop paaren">
					{connected && <button type="button" className="cam-pair-close" onClick={() => setPairOpen(false)} aria-label="Schließen">×</button>}
					<div className="cam-pair-title">Mit dem Desktop paaren</div>
					<p className="cam-pair-hint">QR-Code am Desktop scannen oder 8-stelligen Pair-Code eingeben.</p>
					<div className="cam-pair-row">
						<input className="cam-pair-input" value={pairDraft} maxLength={8} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="z.B. A1B2C3D4" aria-label="Pair-Code" onChange={(e) => setPairDraft(normalizePair(e.target.value))} onKeyDown={(e) => { if (e.key === "Enter") connectPair(); }} />
						<button type="button" className="cam-pair-btn" onClick={connectPair}>Verbinden</button>
					</div>
					<button type="button" className="cam-pair-qr" onClick={startScan}>
						<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v6h-6v-2h4z" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
						QR-Code scannen
					</button>
					{connected && <button type="button" className="cam-pair-disconnect" onClick={disconnect}>Trennen ({pairCode})</button>}
					<div className="cam-pair-status">{status}</div>
				</div>
			)}

			{scanning && (
				<div className="cam-scan" role="dialog" aria-label="QR-Code scannen">
					<video ref={videoRef} className="cam-scan-video" muted playsInline autoPlay />
					<div className="cam-scan-frame" aria-hidden="true"><i /><i /><i /><i /></div>
					<div className="cam-scan-hint">QR-Code auf dem Desktop anvisieren</div>
					<button type="button" className="cam-scan-cancel" onClick={stopScan}>Abbrechen</button>
				</div>
			)}
		</>
	);
}
