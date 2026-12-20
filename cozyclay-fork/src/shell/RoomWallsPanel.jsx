import { useState } from "react";
import "../panels/feature-panels.css";

// The room is one box the scene sits in: three dimensions, one absorption
// class, and a read-only RT60 the analysis reports. Replaying the wall
// animation is a caller action — this panel only asks for it.
const SIZE_MIN = 2;
const SIZE_MAX = 40;
const SIZE_STEP = 0.5;

const ABSORPTION_OPTIONS = [
	{ value: "open", label: "Offen" },
	{ value: "soft", label: "Weich" },
	{ value: "rigid", label: "Rigid" },
];

const AXES = [
	{ key: "widthM", label: "Breite", aria: "Breite in Metern" },
	{ key: "depthM", label: "Tiefe", aria: "Tiefe in Metern" },
	{ key: "heightM", label: "Höhe", aria: "Höhe in Metern" },
];

// The scene may store the class as the English key or as the label already on
// screen; both resolve to one option so the select never renders blank.
function absorbKey(value) {
	const raw = String(value ?? "").trim().toLowerCase();
	const match = ABSORPTION_OPTIONS.find((option) => option.value === raw || option.label.toLowerCase() === raw);
	return match ? match.value : ABSORPTION_OPTIONS[0].value;
}

// A number field has to accept an empty box while the user retypes, but a
// controlled value would snap it straight back. The draft is held locally and
// only committed when it is a real number; clearing the field keeps the draft
// empty so the next digit starts fresh.
function SizeField({ axisKey, label, aria, value, onChange }) {
	// One state object keeps the draft next to the value it was typed against,
	// so a change from elsewhere (load, undo) drops the stale draft during
	// render instead of in an effect.
	const [edit, setEdit] = useState({ draft: null, base: value });
	if (edit.base !== value) setEdit({ draft: null, base: value });
	const draft = edit.draft;
	const shown = draft ?? (Number.isFinite(value) ? String(value) : "");

	return (
		<div className="fpanel-room-row">
			<span className="fpanel-row-label">{label}</span>
			<input
				type="number"
				className="fpanel-input"
				inputMode="decimal"
				min={SIZE_MIN}
				max={SIZE_MAX}
				step={SIZE_STEP}
				value={shown}
				aria-label={aria}
				onChange={(event) => {
					const raw = event.target.value;
					setEdit({ draft: raw, base: value });
					if (raw === "") return;
					const next = Number(raw);
					if (Number.isFinite(next)) onChange?.({ [axisKey]: next });
				}}
				onBlur={() => setEdit({ draft: null, base: value })}
			/>
			<span className="fpanel-unit">m</span>
		</div>
	);
}

function RoomGlyph() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M2 5.5 8 2.5l6 3v8l-6-3-6 3z M2 5.5l6 3 6-3 M8 8.5v5" />
		</svg>
	);
}

function WallsGlyph() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M8 13.25V3.5 M5 6.25 8 3.25l3 3 M3.25 13.25h9.5" />
		</svg>
	);
}

export default function RoomWallsPanel({ room, onChange, onReplayWalls, analysis }) {
	const absorption = absorbKey(room?.absorption);
	const rt60 = Number.isFinite(analysis?.rt60) ? analysis.rt60 : null;

	return (
		<section className="panel fpanel">
			<div className="fpanel-head">
				<span className="fpanel-head-icon">
					<RoomGlyph />
				</span>
				<span className="fpanel-title">RAUM</span>
			</div>

			<div className="fpanel-room">
				{AXES.map(({ key, label, aria }) => (
					<SizeField key={key} axisKey={key} label={label} aria={aria} value={room?.[key]} onChange={onChange} />
				))}

				<div className="fpanel-room-row">
					<span className="fpanel-row-label">Absorption</span>
					<select
						className="fpanel-select"
						value={absorption}
						aria-label="Absorption der Wände"
						onChange={(event) => onChange?.({ absorption: event.target.value })}
					>
						{ABSORPTION_OPTIONS.map(({ value, label }) => (
							<option key={value} value={value}>{label}</option>
						))}
					</select>
					<span className="fpanel-unit" aria-hidden="true" />
				</div>

				<div className="fpanel-room-rt">
					<span>RT60</span>
					<span className="fpanel-row-value">
						{rt60 === null ? "—" : Number(rt60.toFixed(2))}
						<span className="fpanel-row-value-unit"> s</span>
					</span>
				</div>

				<button type="button" className="fpanel-btn fpanel-btn-full" onClick={() => onReplayWalls?.()}>
					<span className="fpanel-btn-icon">
						<WallsGlyph />
					</span>
					Wand-Animation
				</button>
			</div>

			<p className="fpanel-note">Wände steigen beim Öffnen der Szene auf.</p>
		</section>
	);
}
