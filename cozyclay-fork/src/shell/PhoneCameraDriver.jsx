import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useStudioShell } from "./studio-shell-context.js";
import { PHONE_EVENT } from "./PhoneCardSlot.jsx";

/* The phone as a free camera, the way Unreal's VCam works: the phone's pose is
   the camera's pose, in six degrees of freedom.
     - yaw / pitch / roll → where the camera looks (rotation, YXZ)
     - x / y / z          → joystick + local ARCore translation
     - walkX / walkZ      → world-space step integration (no arc swing on turn!) */
const MAX_MOVE_M = 20;
const PITCH_LIMIT = 80;
const ROLL_LIMIT = 75;
const MIN_INTERVAL_MS = 20;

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

			if (!baseRef.current) {
				const active = typeof window !== "undefined" ? window.__cozyclay?.activeCam : null;
				const readout = readoutRef.current?.() ?? {};
				const transform = readout.transform ?? {};
				let origin = {
					x: transform.x ?? 0,
					y: transform.y ?? 1.6,
					z: transform.z ?? 4,
					yaw: transform.yaw ?? 0,
					pitch: transform.pitch ?? 0,
					roll: transform.roll ?? 0,
				};
				if (active && active.position) {
					const direction = new THREE.Vector3();
					active.getWorldDirection(direction);
					origin = {
						x: active.position.x,
						y: active.position.y,
						z: active.position.z,
						yaw: (Math.atan2(-direction.x, -direction.z) * 180) / Math.PI,
						pitch: (Math.asin(clamp(direction.y, -1, 1)) * 180) / Math.PI,
						roll: ((active.rotation?.z ?? 0) * 180) / Math.PI,
					};
					setShotCameraTransform({ ...origin, rot: origin.yaw, rotX: origin.pitch, rotZ: origin.roll });
				}
				enterShotLook?.();
				baseRef.current = { ...pose };
				originRef.current = origin;
				return;
			}

			const base = baseRef.current;
			const origin = originRef.current;
			const dYaw = wrap(pose.yawDeg - (base.yawDeg || 0));
			const dPitch = clamp(wrap((pose.pitchDeg || 0) - (base.pitchDeg || 0)), -PITCH_LIMIT, PITCH_LIMIT);
			const dRoll = clamp(wrap((pose.rollDeg || 0) - (base.rollDeg || 0)), -ROLL_LIMIT, ROLL_LIMIT);

			const dx = clamp((pose.x || 0) - (base.x || 0), -MAX_MOVE_M, MAX_MOVE_M);
			const dy = clamp((pose.y || 0) - (base.y || 0), -4, 4);
			const dz = clamp((pose.z || 0) - (base.z || 0), -MAX_MOVE_M, MAX_MOVE_M);

			const dWalkX = pose.worldWalk ? clamp((pose.walkX || 0) - (base.walkX || 0), -MAX_MOVE_M, MAX_MOVE_M) : 0;
			const dWalkZ = pose.worldWalk ? clamp((pose.walkZ || 0) - (base.walkZ || 0), -MAX_MOVE_M, MAX_MOVE_M) : 0;

			const originYawRad = (origin.yaw * Math.PI) / 180;
			const oCos = Math.cos(originYawRad);
			const oSin = Math.sin(originYawRad);
			const worldWalkX = oCos * dWalkX + oSin * dWalkZ;
			const worldWalkZ = -oSin * dWalkX + oCos * dWalkZ;

			const heading = ((origin.yaw + dYaw) * Math.PI) / 180;
			const forwardX = -Math.sin(heading);
			const forwardZ = -Math.cos(heading);
			const rightX = Math.cos(heading);
			const rightZ = -Math.sin(heading);

			setShotCameraTransform({
				x: clamp(origin.x + rightX * dx + forwardX * dz + worldWalkX, -30, 30),
				y: clamp(origin.y + dy, 0.12, 20),
				z: clamp(origin.z + rightZ * dx + forwardZ * dz + worldWalkZ, -30, 30),
				rot: origin.yaw + dYaw,
				rotX: clamp(origin.pitch + dPitch, -PITCH_LIMIT, PITCH_LIMIT),
				rotZ: clamp(origin.roll + dRoll, -ROLL_LIMIT, ROLL_LIMIT),
			});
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
