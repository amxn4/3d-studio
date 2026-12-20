/* Per-object sound: the emitter half of the world audio. An object with a sound
   record is a 3D source; its position is the object's own, so moving the prop
   moves the sound. Pure data — the engine reads it, nothing here touches audio. */

export const SOUND_TIMBRES = ["texture", "fire", "water", "wind", "birds", "arp", "bell", "hum", "metal", "wood"];

const finite = (value, fallback, min, max) =>
	typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export function emptySound() {
	return null;
}

/** A sound record with every field present and in range. */
export function createSoundRecord(value, fallbackName = "Sound") {
	if (!value || typeof value !== "object") return null;
	return {
		name: typeof value.name === "string" && value.name.trim() ? value.name.slice(0, 64) : fallbackName,
		gainDb: finite(value.gainDb, -6, -48, 6),
		loop: value.loop !== false,
		distanceM: finite(value.distanceM, 8, 0.5, 60),
		timbre: SOUND_TIMBRES.includes(value.timbre) ? value.timbre : "texture",
		baseFreq: finite(value.baseFreq, 220, 40, 4000),
		enabled: value.enabled !== false,
		muted: Boolean(value.muted),
	};
}

export function soundPatch(sound, patch) {
	const base = sound ?? createSoundRecord({}, "Sound");
	if (!base) return null;
	const next = { ...base };
	if (typeof patch.name === "string") next.name = patch.name.slice(0, 64);
	if (typeof patch.gainDb === "number") next.gainDb = finite(patch.gainDb, next.gainDb, -48, 6);
	if (typeof patch.loop === "boolean") next.loop = patch.loop;
	if (typeof patch.distanceM === "number") next.distanceM = finite(patch.distanceM, next.distanceM, 0.5, 60);
	if (typeof patch.timbre === "string" && SOUND_TIMBRES.includes(patch.timbre)) next.timbre = patch.timbre;
	if (typeof patch.baseFreq === "number") next.baseFreq = finite(patch.baseFreq, next.baseFreq, 40, 4000);
	if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
	if (typeof patch.muted === "boolean") next.muted = patch.muted;
	return createSoundRecord(next, next.name);
}
