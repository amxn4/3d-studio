import { useEffect, useState } from "react";
import { useStudioShell } from "./studio-shell-context.js";
import { worldAudioCommand, WORLD_AUDIO_EVENT } from "../sound/WorldAudioHost.jsx";
import { SOUND_TIMBRES } from "../sound/sound-record.js";

/* The Sound Studio face of the shell. Same stage in the middle, same engine —
   the panels around it become the mix: what is where, how loud, and which head
   is listening. CozyClay's own scene document is the source of truth, so a
   source here is a scene object with a sound record, not a second list. */
const TIMBRE_LABELS = {
	texture: "Textur", fire: "Feuer", water: "Wasser", wind: "Wind",
	birds: "Vögel", arp: "Arpeggio", bell: "Glocke", hum: "Summen",
	metal: "Metall", wood: "Holz",
};

function useAudioState() {
	const [state, setState] = useState({ enabled: false, micMode: "character", ku100: false, sources: 0 });
	useEffect(() => {
		const onState = (event) => setState((current) => ({ ...current, ...(event.detail || {}) }));
		window.addEventListener(WORLD_AUDIO_EVENT + ":state", onState);
		return () => window.removeEventListener(WORLD_AUDIO_EVENT + ":state", onState);
	}, []);
	return state;
}

export default function SoundModePanels() {
	const { sceneObjects = [], selectedSceneObject, changeSceneObject } = useStudioShell() ?? {};
	const audio = useAudioState();
	const [master, setMaster] = useState(2.5);
	const [roomSize, setRoomSize] = useState(0.26);
	const [absorption, setAbsorption] = useState("Offen");
	const sources = sceneObjects.filter((object) => object?.sound);
	const silent = sceneObjects.filter((object) => !object?.sound);

	const patch = (object, next) => changeSceneObject?.(object.id, { sound: { ...object.sound, ...next } });
	const enable = (object) => changeSceneObject?.(object.id, {
		sound: { name: object.name, gainDb: -6, loop: true, distanceM: 8, timbre: "texture", baseFreq: 220, enabled: true },
	});

	return (
		<>
			<aside className="sound-mode-panel sound-mode-left" data-testid="sound-sources">
				<header className="sound-mode-head">
					<span>Sound Sources</span>
					<span className="sound-mode-count">{sources.length}/{sceneObjects.length}</span>
				</header>
				<div className="sound-mode-body">
					{sources.length === 0 && (
						<p className="sound-mode-empty">Noch keine Quelle. Wähle ein Objekt und mach es zur Klangquelle.</p>
					)}
					{sources.map((object) => (
						<div key={object.id} className={"sound-row" + (selectedSceneObject?.id === object.id ? " selected" : "")}>
							<button
								type="button"
								className={"sound-row-dot" + (object.sound.enabled && !object.sound.muted ? " on" : "")}
								aria-pressed={Boolean(object.sound.enabled && !object.sound.muted)}
								title="Quelle stumm / laut"
								onClick={() => patch(object, { muted: !object.sound.muted })}
							/>
							<span className="sound-row-name" title={object.name}>{object.name}</span>
							<span className="sound-row-timbre">{TIMBRE_LABELS[object.sound.timbre] ?? object.sound.timbre}</span>
							<button type="button" className="sound-row-x" title="Sound entfernen" onClick={() => changeSceneObject?.(object.id, { sound: null })}>×</button>
						</div>
					))}
					{silent.length > 0 && (
						<>
							<div className="sound-mode-sub">Ohne Sound</div>
							{silent.slice(0, 8).map((object) => (
								<div key={object.id} className="sound-row quiet">
									<span className="sound-row-name" title={object.name}>{object.name}</span>
									<button type="button" className="sound-row-add" onClick={() => enable(object)}>+</button>
								</div>
							))}
						</>
					)}
				</div>
			</aside>

			<aside className="sound-mode-panel sound-mode-right" data-testid="sound-mixer">
				<header className="sound-mode-head">
					<span>Mix</span>
					<span className={"sound-mode-live" + (audio.enabled ? " on" : "")}>{audio.enabled ? "LIVE" : "AUS"}</span>
				</header>
				<div className="sound-mode-body">
					<button
						type="button"
						className={"sound-mix-power" + (audio.enabled ? " on" : "")}
						onClick={() => { const next = !audio.enabled; worldAudioCommand("setEnabled", next); if (next) worldAudioCommand("start"); else worldAudioCommand("stop"); }}
					>
						{audio.enabled ? "Engine stoppen" : "Engine starten"}
					</button>

					<div className="sound-mix-row">
						<span>HRTF</span>
						<button
							type="button"
							className={"sound-mix-pill" + (audio.ku100 ? " on" : "")}
							aria-pressed={Boolean(audio.ku100)}
							onClick={() => worldAudioCommand("setEnabled", !audio.enabled)}
						>
							KU100
						</button>
					</div>

					<label className="sound-mix-slider">
						<span>Master</span>
						<input type="range" min="-12" max="6" step="0.5" value={master} onChange={(event) => { setMaster(Number(event.target.value)); worldAudioCommand("setGain", Number(event.target.value)); }} />
						<i>{master.toFixed(1)} dB</i>
					</label>
					<label className="sound-mix-slider">
						<span>Raum</span>
						<input type="range" min="0" max="1" step="0.02" value={roomSize} onChange={(event) => { setRoomSize(Number(event.target.value)); worldAudioCommand("setRoom", Number(event.target.value)); }} />
						<i>{Math.round(roomSize * 100)}%</i>
					</label>

					<div className="sound-mix-row">
						<span>Absorption</span>
						<select value={absorption} onChange={(event) => { setAbsorption(event.target.value); worldAudioCommand("setAbsorption", event.target.value); }}>
							<option value="Offen">Offen</option>
							<option value="Weich">Weich</option>
							<option value="Rigid">Rigid</option>
						</select>
					</div>

					<div className="sound-mix-row">
						<span>Mikrofon</span>
						<b>{audio.micMode === "bust" ? "Büste" : audio.micMode === "off" ? "Aus" : "Charakter"}</b>
					</div>

					<div className="sound-mode-sub">Quellen</div>
					<div className="sound-mix-list">
						{SoundMixRows({ sources, patch })}
					</div>
					<p className="sound-mode-hint">Jede Quelle sitzt am Objekt. Bewegst du es, wandert der Klang mit.</p>
				</div>
			</aside>
		</>
	);
}

function SoundMixRows({ sources, patch }) {
	return sources.length === 0
		? <span className="sound-mode-empty">—</span>
		: sources.map((object) => (
			<label key={object.id} className="sound-mix-slider compact">
				<span title={object.name}>{object.name}</span>
				<input
					type="range"
					min="-48"
					max="6"
					step="1"
					value={object.sound.gainDb}
					onChange={(event) => patch(object, { gainDb: Number(event.target.value) })}
				/>
				<i>{Number(object.sound.gainDb).toFixed(0)}</i>
			</label>
		));
}
