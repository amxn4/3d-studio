/* Mounts the world audio hook once, at the shell root, and exposes it through a
   tiny event bus so unrelated panels (inspector, shot card, toolbar) can drive
   the same engine without prop-drilling through App. */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useStudioShell } from "../shell/studio-shell-context.js";
import useWorldAudio from "./useWorldAudio.js";

export const WORLD_AUDIO_EVENT = "cozyclay:world-audio";

function listenerPose(sceneObjects, characters, micMode, bustRef, activeChar) {
	if (micMode === "off") return null;
	if (micMode === "bust") return bustRef.current;
	const char = activeChar ?? characters?.[0];
	if (!char) return null;
	const yawDeg = typeof char.rot === "number" ? char.rot : 0;
	return {
		x: char.position?.x ?? char.x ?? 0,
		y: (char.position?.y ?? char.y ?? 0) + 1.58,
		z: char.position?.z ?? char.z ?? 0,
		yawDeg,
	};
}

export default function WorldAudioHost() {
	const { sceneObjects = [], characters = [], activeChar } = useStudioShell() ?? {};
	const [enabled, setEnabled] = useState(false);
	const [micMode, setMicMode] = useState("character");
	const bustRef = useRef({ x: 0, y: 1.45, z: 0, yawDeg: 0 });
	const stateRef = useRef({ enabled: false, micMode: "character" });

	useEffect(() => { stateRef.current = { enabled, micMode }; }, [enabled, micMode]);

	const sources = useMemo(() => sceneObjects
		.filter((object) => object?.sound?.enabled)
		.map((object) => ({
			id: object.id,
			name: object.sound?.name || object.name || object.id,
			color: object.color || "#38bdf8",
			timbre: object.sound?.timbre || "texture",
			baseFreq: object.sound?.baseFreq || 220,
			gainDb: object.sound?.gainDb ?? -6,
			position: { x: object.x ?? 0, y: (object.y ?? 0) + 0.5, z: object.z ?? 0 },
		})), [sceneObjects]);

	const muted = useMemo(() => Object.fromEntries(sceneObjects.map((object) => [object.id, Boolean(object.sound?.muted)])), [sceneObjects]);
	const listener = useMemo(() => listenerPose(sceneObjects, characters, micMode, bustRef, activeChar), [sceneObjects, characters, micMode, activeChar]);

	const audio = useWorldAudio({ enabled, listener, sources, muted });

	useEffect(() => {
		const onEvent = (event) => {
			const detail = event.detail || {};
			if (detail.action === "setEnabled") setEnabled(Boolean(detail.value));
			if (detail.action === "setMic") setMicMode(detail.value);
			if (detail.action === "setBust") bustRef.current = detail.value;
			if (detail.action === "start") void audio.start?.();
			if (detail.action === "stop") audio.stop?.();
		};
		window.addEventListener(WORLD_AUDIO_EVENT, onEvent);
		return () => window.removeEventListener(WORLD_AUDIO_EVENT, onEvent);
	}, [audio]);

	useEffect(() => {
		if (typeof window !== "undefined") {
			window.__clayAudio = {
				enabled, micMode, ready: audio.ready, ku100: audio.ku100, error: audio.error,
				sources: sources.length, start: audio.start, stop: audio.stop,
			};
		}
		window.dispatchEvent(new CustomEvent(WORLD_AUDIO_EVENT + ":state", {
			detail: { enabled, micMode, ready: audio.ready, ku100: audio.ku100, error: audio.error, sources: sources.length },
		}));
	}, [enabled, micMode, audio.ready, audio.ku100, audio.error, sources.length]);

	return null;
}

export function worldAudioCommand(action, value) {
	window.dispatchEvent(new CustomEvent(WORLD_AUDIO_EVENT, { detail: { action, value } }));
}
