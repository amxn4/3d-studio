import { useEffect, useState, useSyncExternalStore } from "react";
import { useStudioShell } from "./studio-shell-context.js";
import { getWorldLook, setWorldLook } from "../world/WorldLookLayer.jsx";
import { worldAudioCommand, WORLD_AUDIO_EVENT } from "../sound/WorldAudioHost.jsx";

/* The Environment card over the stage: which look the set uses, and whether the
   measured KU100 head is the one rendering the mix. It floats above the stage
   instead of taking a panel, because it belongs to the picture, not the scene
   document — the same place a viewport reads its shading from. */
const LOOKS = [
	{ id: "pirate", label: "Pirateninsel" },
	{ id: "night", label: "Nacht" },
	{ id: "none", label: "Aus" },
];

function subscribe(listener) {
	window.addEventListener(WORLD_AUDIO_EVENT + ":state", listener);
	return () => window.removeEventListener(WORLD_AUDIO_EVENT + ":state", listener);
}

export default function StageLookCard() {
	const { embedMode, lookThroughShot } = useStudioShell() ?? {};
	const look = useSyncExternalStore(
		(callback) => { window.addEventListener("cozyclay:world-look", callback); return () => window.removeEventListener("cozyclay:world-look", callback); },
		getWorldLook,
		() => "none",
	);
	const [audio, setAudio] = useState({ enabled: false, ku100: false, ready: false });
	useEffect(() => subscribe((event) => setAudio(event.detail || { enabled: false })), []);
	if (embedMode || lookThroughShot) return null;

	const choose = (id) => {
		setWorldLook(id);
		window.dispatchEvent(new CustomEvent("cozyclay:world-look"));
	};
	const ku100 = audio.enabled && audio.ku100;

	return (
		<div className="stage-look-card" data-testid="stage-look-card">
			<div className="stage-look-head">
				<span className="stage-look-title">Environment / Stage</span>
				<button
					type="button"
					className={"stage-look-ku100" + (ku100 ? " on" : "")}
					aria-pressed={ku100}
					title="KU100 / HRTF: die gemessene Kopfübertragung als Renderer"
					onClick={() => {
						const next = !audio.enabled;
						worldAudioCommand(next ? "start" : "stop");
						worldAudioCommand("setEnabled", next);
					}}
				>
					<span className="stage-look-ku100-dot" aria-hidden="true" />
					KU100 / HRTF
				</button>
			</div>
			<div className="stage-look-row">
				<span className="stage-look-label">Look</span>
				<div className="stage-look-chips" role="radiogroup" aria-label="Look">
					{LOOKS.map((entry) => (
						<button
							key={entry.id}
							type="button"
							role="radio"
							aria-checked={look === entry.id}
							className={look === entry.id ? "active" : ""}
							onClick={() => choose(entry.id)}
						>
							{entry.label}
						</button>
					))}
				</div>
			</div>
		</div>
	);
}
