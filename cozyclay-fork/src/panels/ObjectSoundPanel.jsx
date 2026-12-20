import "./feature-panels.css";

// An object can carry one sound. The panel is the whole edit surface for it:
// a file, a level, a loop flag and the distance the sound is heard from. It
// never opens or decodes audio itself; the caller owns the file and the mixer.
const GAIN_MIN = -48;
const GAIN_MAX = 6;
const DIST_MIN = 0.5;
const DIST_MAX = 20;

function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}

function formatGain(gainDb) {
	const value = Number.isFinite(gainDb) ? gainDb : 0;
	const rounded = Math.round(value * 10) / 10;
	return `${rounded > 0 ? "+" : ""}${rounded}`;
}

function formatDistance(distanceM) {
	const value = Number.isFinite(distanceM) ? distanceM : DIST_MIN;
	return Number(value.toFixed(1)).toString();
}

function SoundGlyph() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M6.25 2.75 3 5.25H1.75v5.5H3l3.25 2.5z M9.25 6a2.75 2.75 0 0 1 0 4 M11.25 4.25a5.25 5.25 0 0 1 0 7.5" />
		</svg>
	);
}

function CloseGlyph() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
			<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
		</svg>
	);
}

export default function ObjectSoundPanel({ sound, onChange, onPickFile, onClear }) {
	const hasSound = Boolean(sound);
	const enabled = Boolean(sound?.enabled);
	const gainDb = clamp(Number.isFinite(sound?.gainDb) ? sound.gainDb : 0, GAIN_MIN, GAIN_MAX);
	const distanceM = clamp(Number.isFinite(sound?.distanceM) ? sound.distanceM : 1, DIST_MIN, DIST_MAX);
	const loop = Boolean(sound?.loop);

	return (
		<section className="panel fpanel">
			<div className="fpanel-head">
				<span className="fpanel-head-icon">
					<SoundGlyph />
				</span>
				<span className="fpanel-title">SOUND</span>
				<span className="fpanel-status" data-on={enabled ? "true" : "false"}>
					<span className="fpanel-dot" aria-hidden="true" />
					{enabled ? "AKTIV" : "AUS"}
				</span>
			</div>

			<div className="fpanel-body">
				<div className="fpanel-row">
					<span className="fpanel-row-label">Datei</span>
					<div className="fpanel-row-main">
						{sound?.name ? (
							<>
								<span className="fpanel-file-name" title={sound.name}>{sound.name}</span>
								<button type="button" className="fpanel-icon-btn" title="Sound entfernen" aria-label="Sound entfernen" onClick={() => onClear?.()}>
									<CloseGlyph />
								</button>
							</>
						) : (
							<>
								<span className="fpanel-file-name" data-empty="true">Keine Datei</span>
								<button type="button" className="fpanel-btn" onClick={() => onPickFile?.()}>
									Auswählen…
								</button>
							</>
						)}
					</div>
				</div>

				{hasSound ? (
					<>
						<div className="fpanel-row">
							<span className="fpanel-row-label">Pegel</span>
							<div className="fpanel-row-main">
								<input
									type="range"
									className="fpanel-range"
									min={GAIN_MIN}
									max={GAIN_MAX}
									step={1}
									value={gainDb}
									aria-label="Pegel in Dezibel"
									onChange={(event) => onChange?.({ gainDb: Number(event.target.value) })}
								/>
							</div>
							<span className="fpanel-row-value">{formatGain(gainDb)} dB</span>
						</div>

						<div className="fpanel-row">
							<span className="fpanel-row-label">Loop</span>
							<div className="fpanel-row-main" />
							<span className="fpanel-row-side">{loop ? "AN" : "AUS"}</span>
							<input
								type="checkbox"
								className="fpanel-check"
								checked={loop}
								aria-label="Sound in Schleife"
								onChange={(event) => onChange?.({ loop: event.target.checked })}
							/>
						</div>

						<div className="fpanel-row">
							<span className="fpanel-row-label">Abstand</span>
							<div className="fpanel-row-main">
								<input
									type="range"
									className="fpanel-range"
									min={DIST_MIN}
									max={DIST_MAX}
									step={0.5}
									value={distanceM}
									aria-label="Abstand in Metern"
									onChange={(event) => onChange?.({ distanceM: Number(event.target.value) })}
								/>
							</div>
							<span className="fpanel-row-value">{formatDistance(distanceM)} m</span>
						</div>
					</>
				) : (
					<div className="fpanel-empty">
						<span>Kein Sound. Objekt als Klangquelle verwenden.</span>
						<button type="button" className="fpanel-btn fpanel-btn-full" onClick={() => onPickFile?.()}>
							Sound hinzufügen
						</button>
					</div>
				)}
			</div>
		</section>
	);
}
