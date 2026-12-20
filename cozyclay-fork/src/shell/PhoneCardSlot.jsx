import { useCallback, useEffect, useRef, useState } from "react";
import { ko } from "../locale.js";
import PhoneCard from "./PhoneCard.jsx";
import QRCode from "qrcode";
import Peer from "peerjs";

/* The live half of the shot card's Phone chip: it owns the PeerJS room and the
   QR, and hands poses to the stage through the same window event the world
   audio host listens on. Nothing here touches three.js. */
export const PHONE_EVENT = "cozyclay:phone-pose";

/** A short pairing code a person can type into the phone app. 8 characters
    from an unambiguous alphabet: ~1e12 combinations, no I/O/0/1 confusion. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makePairCode(length = 8) {
	let code = "";
	for (let i = 0; i < length; i += 1) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
	return code;
}

/** Live values the phone mirrors. The shell writes them; the slot forwards
    them, so the transport bar on the phone is the real one. */
export const phoneState = {
	camera: { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 },
	transport: { frame: 0, frames: 0, fps: 24, playing: false },
};
const PEER_CONFIG = { config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:global.stun.twilio.com:3478" }], sdpSemantics: "unified-plan" } };


export default function PhoneCardSlot({ onClose }) {
	const [status, setStatus] = useState({ connected: false, message: "Verbinde…" });
	const [qr, setQr] = useState(null);
	const [peerId, setPeerId] = useState(null);
	const [tracking, setTracking] = useState(true);
	const peerRef = useRef(null);
	const connRef = useRef(null);
	const callRef = useRef(null);
	const retryRef = useRef(0);
	const [restartKey, setRestartKey] = useState(0);

	const emit = useCallback((pose) => {
		window.dispatchEvent(new CustomEvent(PHONE_EVENT, { detail: pose }));
	}, []);

	useEffect(() => {
		let disposed = false;
		let frameTimer = 0;
		let frameBusy = false;
		let stateTimer = 0;
		const startStream = () => {
			const canvas = document.querySelector(".stage canvas");
			if (!canvas) {
				setStatus({ connected: true, message: "Handy verbunden · kein Bild" });
				return;
			}
			// The viewfinder rides the data channel, which the pose stream already
			// proves works across mobile NAT. A JPEG per tick is coarse but it is
			// the difference between "connected" and "looking through the camera".
			const small = document.createElement("canvas");
			small.width = 854;
			small.height = 480;
			const ctx2d = small.getContext("2d");
			if (!ctx2d) return;
			if (stateTimer) { clearInterval(stateTimer); stateTimer = 0; }
			if (frameTimer) { clearInterval(frameTimer); frameTimer = 0; }
			// Keep the viewfinder width fixed and let height follow the stage's aspect.
			const fitFrame = (sourceW, sourceH) => {
				if (!sourceW || !sourceH) return;
				const h = Math.max(1, Math.round((small.width * sourceH) / sourceW));
				if (small.height !== h) small.height = h;
			};
			// State back to the phone: the readout and transport bar are live data,
			// not decoration, so they ride the same channel as the frames.
			stateTimer = window.setInterval(() => {
				const conn = connRef.current;
				if (!conn || !conn.open) return;
				try { conn.send({ type: "state", camera: phoneState.camera, transport: phoneState.transport }); } catch { /* ignore */ }
			}, 250);
			frameTimer = window.setInterval(() => {
				const conn = connRef.current;
				if (!conn || !conn.open || frameBusy) return;
				const channel = conn.dataChannel;
				if (channel && channel.bufferedAmount > 160000) return;
				const w = canvas.width || canvas.clientWidth;
				const h = canvas.height || canvas.clientHeight;
				if (!w || !h) return;
				frameBusy = true;
				try {
					fitFrame(w, h);
					ctx2d.drawImage(canvas, 0, 0, small.width, small.height);
					conn.send({ type: "frame", img: small.toDataURL("image/jpeg", 0.58) });
				} catch {
					/* a lost context misses one frame, the next tick retries */
				} finally {
					frameBusy = false;
				}
			}, 90);
		};
		(() => {
			const pairCode = makePairCode();
			const peer = new Peer(pairCode, PEER_CONFIG);
			peerRef.current = peer;
			peer.on("open", async (id) => {
				if (disposed) return;
				setPeerId(id);
				const url = `${location.origin}${location.pathname}?pair=${encodeURIComponent(id)}`;
				try {
					setQr(await QRCode.toDataURL(url, { margin: 1, width: 180, color: { dark: "#0b1118", light: "#dbe7f2" } }));
				} catch (error) {
					console.warn("[cozyclay] QR could not be drawn:", error?.message ?? error);
					setQr(null);
				}
				setStatus({ connected: false, message: "Warte auf Handy" });
			});
			peer.on("connection", (conn) => {
				const isPoseChannel = conn.label === "pose";
				if (!isPoseChannel) connRef.current = conn;
				conn.on("open", () => {
					if (isPoseChannel) return;
					setStatus({ connected: true, message: "Handy verbunden" });
					// Unreal's VCam model: the phone shows the live scene, the
					// scene follows the phone. The stage canvas is the viewfinder.
					startStream();
				});
				conn.on("data", (data) => {
					if (!data) return;
					if (data.type === "pose") emit(data);
					if (data.type === "command") {
						window.dispatchEvent(new CustomEvent("cozyclay:phone-command", { detail: data }));
					}
				});
				if (!isPoseChannel) {
					conn.on("close", () => setStatus({ connected: false, message: "Getrennt" }));
				}
			});
			peer.on("error", (error) => {
				const type = String(error?.type ?? "Fehler");
				setStatus({ connected: false, message: type === "network" ? "Broker getrennt · neu versuchen" : type });
				// The public broker drops idle sockets. A destroyed peer cannot be
				// revived, so a network error schedules one clean retry.
				if ((type === "network" || type === "unavailable-id") && !retryRef.current) {
					retryRef.current = window.setTimeout(() => {
						retryRef.current = 0;
						setRestartKey((key) => key + 1);
					}, 2500);
				}
			});
		})();
		return () => {
			disposed = true;
			if (retryRef.current) { clearTimeout(retryRef.current); retryRef.current = 0; }
			if (frameTimer) { clearInterval(frameTimer); frameTimer = 0; }
			if (stateTimer) { clearInterval(stateTimer); stateTimer = 0; }
			try { callRef.current?.close(); } catch { /* ignore */ }
			try { connRef.current?.close(); } catch { /* ignore */ }
			try { peerRef.current?.destroy(); } catch { /* ignore */ }
			peerRef.current = null;
			connRef.current = null;
		};
	}, [emit, restartKey]);

	function restart() {
		try { peerRef.current?.destroy(); } catch { /* ignore */ }
		setStatus({ connected: false, message: "Neu verbinden…" });
		setQr(null);
		setPeerId(null);
		setRestartKey((key) => key + 1);
	}

	return (
		<div className="dock-shot-phone-card">
			<PhoneCard
				status={status}
				qrDataUrl={qr}
				peerId={peerId}
				tracking={tracking}
				onToggleTracking={() => setTracking((value) => { window.dispatchEvent(new CustomEvent("cozyclay:phone-track", { detail: !value })); return !value; })}
				onRestart={restart}
			/>
			<a className="dock-shot-phone-apk" href="/download/phone-camera.apk" target="_blank" rel="noopener">APK fürs Handy</a>
		</div>
	);
}
