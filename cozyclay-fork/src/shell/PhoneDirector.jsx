import { useEffect } from "react";
import { useStudioShell } from "./studio-shell-context.js";
import { phoneState } from "./PhoneCardSlot.jsx";

/* The directing half of the virtual camera: transport, lens and capture the
   phone asks for, applied to the real studio. It also keeps phoneState fresh so
   the phone's readout and transport bar show the session instead of zeros. */
export default function PhoneDirector() {
	const shell = useStudioShell() ?? {};
	const {
		setTlPlaying, tlPlaying, tlFrame, setTlFrame, tlFrameCount, tlFps,
		stepFrame, runStudioAction, cameraReadoutAt,
	} = shell;

	useEffect(() => {
		const readout = () => {
			try {
				const value = cameraReadoutAt?.();
				const transform = value?.transform ?? {};
				return {
					x: Number(transform.x ?? 0),
					y: Number(transform.y ?? 0),
					z: Number(transform.z ?? 0),
					rotX: Number(transform.pitch ?? 0),
					rotY: Number(transform.yaw ?? 0),
					rotZ: Number(transform.roll ?? 0),
				};
			} catch {
				return phoneState.camera;
			}
		};
		const timer = window.setInterval(() => {
			phoneState.camera = readout();
			phoneState.transport = {
				frame: Number(tlFrame ?? 0),
				frames: Number(tlFrameCount ?? 0),
				fps: Number(tlFps ?? 24),
				playing: Boolean(tlPlaying),
			};
		}, 200);
		return () => clearInterval(timer);
	}, [cameraReadoutAt, tlFrame, tlFrameCount, tlFps, tlPlaying]);

	useEffect(() => {
		const handler = (event) => {
			const { action, value } = event.detail ?? {};
			const frames = Number(tlFrameCount ?? 0);
			switch (action) {
				case "togglePlay":
					setTlPlaying?.(!tlPlaying);
					break;
				case "toStart":
					setTlFrame?.(0);
					break;
				case "toEnd":
					setTlFrame?.(frames);
					break;
				case "stepBack":
					setTlFrame?.(Math.max(0, Number(tlFrame ?? 0) - 1));
					break;
				case "stepForward":
					setTlFrame?.(Math.min(frames, Number(tlFrame ?? 0) + 1));
					break;
				case "seek":
					setTlFrame?.(Math.max(0, Math.min(frames, Number(value) || 0)));
					break;
				case "lens":
					runStudioAction?.("shot.setLens", { fovDeg: Number(value) || 40 });
					break;
				case "capture":
					// Photo: one frame of the shot camera to the operator's device.
					window.dispatchEvent(new CustomEvent("cozyclay:phone-photo"));
					runStudioAction?.("shot.captureFrame", {});
					break;
				case "record": {
					const on = Boolean(event.detail?.value);
					setTlPlaying?.(on);
					window.dispatchEvent(new CustomEvent("cozyclay:phone-record", { detail: on }));
					break;
				}
				case "mode":
					window.dispatchEvent(new CustomEvent("cozyclay:phone-mode", { detail: event.detail?.value }));
					break;
				case "tool":
					window.dispatchEvent(new CustomEvent("cozyclay:phone-tool", { detail: event.detail?.value }));
					break;
				default:
					void stepFrame;
			}
		};
		window.addEventListener("cozyclay:phone-command", handler);
		return () => window.removeEventListener("cozyclay:phone-command", handler);
	}, [setTlPlaying, tlPlaying, tlFrame, tlFrameCount, setTlFrame, runStudioAction, stepFrame]);

	return null;
}
