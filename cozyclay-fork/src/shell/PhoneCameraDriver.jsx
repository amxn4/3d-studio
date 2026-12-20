import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useStudioShell } from "./studio-shell-context.js";
import { PHONE_EVENT } from "./PhoneCardSlot.jsx";

/* The phone as a free camera, the way Unreal's VCam works: the phone's pose is
   the camera's pose, in six degrees of freedom.
     - yaw / pitch  → where the camera looks (rotation)
     - x / y / z    → where the camera stands (translation, room scale)
   Nothing is locked to a pivot: walking with the phone walks the camera, lifting
   it lifts the camera, and turning it turns the view. A recentre is there for
   when the phone drifted somewhere unusable. */
const MAX_MOVE_M = 12;      // how far the phone may walk the camera from its start
const MAX_YAW_DEG = 170;    // a full turn is fine; past this the base is re-seeded
const PITCH_LIMIT = 60;
const MIN_INTERVAL_MS = 30;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (value) => ((value + 540) % 360) - 180;

export default function PhoneCameraDriver() {
	const { setShotCameraTransform, cameraReadoutAt, enterShotLook, embedMode } = useStudioShell() ?? {};
	const baseRef = useRef(null);
	const originRef = useRef(null);
	const lastRef = useRef(0);
	const trackingRef = useRef(true);
	const readoutRef = useRef(cameraReadoutAt);
	readoutRef.current = cameraReadoutAt;

	useEffect(() => {
		const onTrack = (event) => {
			trackingRef.current = Boolean(event.detail);
			baseRef.current = null;
			originRef.current = null;
		};
		const onRecentre = () => {
			baseRef.current = null;
			originRef.current = null;
		};
		const handler = (event) => {
			if (embedMode || !setShotCameraTransform || !trackingRef.current) return;
			const pose = event.detail;
			if (!pose || typeof pose.yawDeg !== "number") return;
			const now = performance.now();
			if (now - lastRef.current < MIN_INTERVAL_MS) return;
			lastRef.current = now;

			// First packet (or after a recentre) is the reference: phone pose 0
			// maps to wherever the camera stands right now.
			if (!baseRef.current) {
				// First packet: the phone becomes the operator's eye. CozyClay's own
				// look-through sets the shot camera as the drawn camera, so the picture
				// follows the pose instead of the mouse orbit. The shot camera is first
				// placed exactly where the current view already is, so the switch is
				// seamless instead of jumping somewhere else.
				const active = typeof window !== "undefined" ? window.__cozyclay?.activeCam : null;
				const readout = readoutRef.current?.() ?? {};
				const transform = readout.transform ?? {};
				let origin = {
					x: transform.x ?? 0,
					y: transform.y ?? 1.6,
					z: transform.z ?? 4,
					yaw: transform.yaw ?? 0,
					pitch: transform.pitch ?? 0,
				};
				if (active && active.position) {
					const direction = new THREE.Vector3();
					active.getWorldDirection(direction);
					origin = {
						x: active.position.x,
						y: active.position.y,
						z: active.position.z,
						yaw: (Math.atan2(-direction.x, -direction.z) * 180) / Math.PI,
						pitch: (Math.asin(Math.max(-1, Math.min(1, direction.y))) * 180) / Math.PI,
					};
					setShotCameraTransform({ ...origin, rot: origin.yaw, rotX: origin.pitch });
				}
				enterShotLook?.();
				baseRef.current = { ...pose };
				originRef.current = origin;
				return;
			}

			const base = baseRef.current;
			const origin = originRef.current;
			const dYaw = wrap(pose.yawDeg - (base.yawDeg || 0));
			const dPitch = clamp((pose.pitchDeg || 0) - (base.pitchDeg || 0), -PITCH_LIMIT, PITCH_LIMIT);
			// Translation in metres: the phone reports them already in metres.
			const dx = clamp((pose.x || 0) - (base.x || 0), -MAX_MOVE_M, MAX_MOVE_M);
			const dy = clamp((pose.y || 0) - (base.y || 0), -4, 4);
			const dz = clamp((pose.z || 0) - (base.z || 0), -MAX_MOVE_M, MAX_MOVE_M);

			// Phone axes → world axes. The phone's forward is its -Z, so walking
			// toward the target moves the camera forward along its own heading.
			const heading = ((origin.yaw + dYaw) * Math.PI) / 180;
			const forwardX = -Math.sin(heading);
			const forwardZ = -Math.cos(heading);
			const rightX = Math.cos(heading);
			const rightZ = -Math.sin(heading);

			setShotCameraTransform({
				x: clamp(origin.x + rightX * dx + forwardX * dz, -30, 30),
				y: clamp(origin.y + dy, 0.12, 20),
				z: clamp(origin.z + rightZ * dx + forwardZ * dz, -30, 30),
				rot: origin.yaw + dYaw,
				rotX: clamp(origin.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT),
			});

			// Past a half turn, re-seed so the phone never hits a wall of angle.
			if (Math.abs(dYaw) > MAX_YAW_DEG) {
				baseRef.current = { ...pose };
				const readout = readoutRef.current?.() ?? {};
				const transform = readout.transform ?? {};
				originRef.current = {
					x: transform.x ?? 0, y: transform.y ?? 1.6, z: transform.z ?? 4,
					yaw: transform.yaw ?? 0, pitch: transform.pitch ?? 0,
				};
			}
		};

		window.addEventListener(PHONE_EVENT, handler);
		window.addEventListener("cozyclay:phone-track", onTrack);
		window.addEventListener("cozyclay:phone-recentre", onRecentre);
		return () => {
			window.removeEventListener(PHONE_EVENT, handler);
			window.removeEventListener("cozyclay:phone-track", onTrack);
			window.removeEventListener("cozyclay:phone-recentre", onRecentre);
		};
	}, [setShotCameraTransform, enterShotLook, embedMode]);

	return null;
}
