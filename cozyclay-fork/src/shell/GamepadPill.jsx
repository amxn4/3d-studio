import { useEffect, useState } from "react";

/* Gamepad status for the stage. The PS5 pad drives the selected character:
   left stick walks, right stick turns the view, so the stage is playable
   without touching the keyboard. It reports and does nothing else — the
   character move itself goes through the same scene action the gizmo uses. */
const DEAD = 0.18;

function friendly(id) {
	if (!id) return null;
	if (/dualsense|playstation|ps5/i.test(id)) return "PS5 Controller";
	if (/dualshock|ps4/i.test(id)) return "PS4 Controller";
	if (/xbox/i.test(id)) return "Xbox Controller";
	return id.replace(/\(.*?\)/g, "").trim().slice(0, 22) || "Gamepad";
}

export default function GamepadPill({ onMove, onLook }) {
	const [pad, setPad] = useState(null);

	useEffect(() => {
		let frame = 0;
		let lastName = "";
		const tick = () => {
			frame = requestAnimationFrame(tick);
			const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
			const active = pads.find((entry) => entry && entry.connected);
			const name = active ? friendly(active.id) : null;
			if (name !== lastName) {
				lastName = name;
				setPad(name);
			}
			if (!active) return;
			const axes = active.axes || [];
			const dead = (value) => (Math.abs(value) < DEAD ? 0 : value);
			const x = dead(axes[0] ?? 0);
			const z = dead(axes[1] ?? 0);
			const lookX = dead(axes[2] ?? 0);
			const lookY = dead(axes[3] ?? 0);
			if (x || z) {
				window.__padMove = { x, z, at: performance.now() };
				onMove?.({ x, z });
			}
			if (lookX || lookY) onLook?.({ x: lookX, y: lookY });
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [onMove, onLook]);

	return (
		<button
			type="button"
			className={"vp-pill gamepad-pill" + (pad ? " on" : "")}
			data-testid="gamepad-pill"
			title={pad ? `${pad} verbunden · linker Stick laufen, rechter Stick Kamera` : "PS5-Controller verbinden: USB oder Bluetooth, dann eine Taste drücken"}
			onClick={() => setPad((current) => current)}
		>
			<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
				<path d="M4.2 5.2h7.6c1.3 0 2.3 1.1 2.4 2.4l.3 3c.1 1.2-1.2 1.9-2.1 1.1l-1.3-1.2H5l-1.3 1.2c-.9.8-2.2.1-2.1-1.1l.3-3c.1-1.3 1.1-2.4 2.3-2.4z" fill="none" stroke="currentColor" strokeWidth="1.2" />
				<circle cx="5.6" cy="8" r=".8" fill="currentColor" />
				<circle cx="10.4" cy="7.4" r=".7" fill="currentColor" />
			</svg>
			<span className="vp-label">{pad || "Gamepad"}</span>
		</button>
	);
}
