import "./feature-panels.css";

// The microphone is a listening point, so the panel only ever picks WHERE it
// sits. It owns no audio: the mode is the caller's, and the sentence below the
// segment group says what that mode means in the scene.
const MODES = [
	{ key: "character", label: "Charakter" },
	{ key: "bust", label: "Büste" },
	{ key: "off", label: "Aus" },
];

const MODE_HINTS = {
	character: "Hört dort, wo die Figur steht.",
	bust: "Hört nah an der Brust der Figur.",
	off: "Kein Hörpunkt. Die Szene bleibt stumm.",
};

const MODE_ICONS = {
	character: "M8 2.25a1.5 1.5 0 1 1 0 3 1.5 1.5 0 1 1 0-3z M5 7.25h6 M8 7.25v3.5 M6.25 13.75 8 10.75l1.75 3",
	bust: "M8 7.5a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5z M3 14c0-2.4 2.25-4.25 5-4.25S13 11.6 13 14",
	off: "M6 2.75 10.75 5.5v5L6 13.25z M10.75 5.5 13.5 4v8l-2.75-1.5 M3 2.75l10 10.5",
};

function MicGlyph({ path }) {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d={path} />
		</svg>
	);
}

export default function MicPanel({ mode, onChange, characterName = "Character 1", available }) {
	const canCharacter = available?.character !== false;
	const canBust = available?.bust !== false;
	const on = mode !== "off";
	const hint = MODE_HINTS[mode] ?? MODE_HINTS.off;

	return (
		<section className="panel fpanel">
			<div className="fpanel-head">
				<span className="fpanel-head-icon">
					<MicGlyph path={MODE_ICONS[on ? "character" : "off"]} />
				</span>
				<span className="fpanel-title">MIKROFON</span>
				<span className="fpanel-status" data-on={on ? "true" : "false"}>
					<span className="fpanel-dot" aria-hidden="true" />
					{on ? "AKTIV" : "AUS"}
				</span>
			</div>

			<p className="fpanel-hint">Das Mikrofon ist der Hörpunkt der Szene.</p>

			<div className="fpanel-body">
				<div className="fpanel-seg" role="radiogroup" aria-label="Mikrofon-Position">
					{MODES.map(({ key, label }) => {
						const disabled = (key === "character" && !canCharacter) || (key === "bust" && !canBust);
						const checked = mode === key;
						return (
							<button
								key={key}
								type="button"
								className="fpanel-seg-btn"
								role="radio"
								aria-checked={checked ? "true" : "false"}
								disabled={disabled}
								title={disabled ? "Für diese Szene nicht verfügbar." : label}
								onClick={() => onChange?.(key)}
							>
								<span className="fpanel-seg-label">{label}</span>
								{key === "character" && checked && characterName ? (
									<span className="fpanel-seg-sub" title={characterName}>{characterName}</span>
								) : null}
							</button>
						);
					})}
				</div>
				<p className="fpanel-note">{hint}</p>
			</div>
		</section>
	);
}
