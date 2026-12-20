import { useEffect, useRef, useSyncExternalStore } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { createWorldLook } from "./lookEnvironment.js";

/* One look at a time, chosen from the stage's Environment card. The store is
   module-level so the card (outside the Canvas) and this layer (inside it)
   share it without threading props through App. */
const KEY = "cozyclay.worldLook.v1";
const listeners = new Set();
let current = "none";
try { current = globalThis.localStorage?.getItem(KEY) || "none"; } catch { current = "none"; }

export function getWorldLook() { return current; }
export function setWorldLook(next) {
	const value = next === "pirate" || next === "night" ? next : "none";
	if (value === current) return;
	current = value;
	try { globalThis.localStorage?.setItem(KEY, value); } catch { /* private mode */ }
	for (const listener of listeners) listener();
}
function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }

/** Draws the selected look into the stage's own scene and renderer. */
export default function WorldLookLayer() {
	const look = useSyncExternalStore(subscribe, getWorldLook, () => "none");
	const { scene, gl, invalidate } = useThree();
	const layerRef = useRef(null);
	const previousRef = useRef(null);
	const hazeRef = useRef(null);

	useEffect(() => {
		if (look === "none") return undefined;
		const layer = createWorldLook(scene, gl, {
			sunset: look === "pirate",
			radius: 9,
		});
		layerRef.current = layer;
		if (typeof window !== "undefined") window.__worldLook = { scene, gl, layer };
		previousRef.current = { exposure: gl.toneMappingExposure, background: scene.background, fog: scene.fog };
		// CozyClay's stage haze fades into the studio grey, which reads as a band
		// at the island's horizon. The look brings its own warm haze instead.
		scene.background = null;
		hazeRef.current = new THREE.FogExp2(0xe8b48c, 0.0035);
		scene.fog = hazeRef.current;
		// The studio deck is a 500 m plane with its own material: under a look it
		// reads as a grey sheet beside the island, so it steps aside while one is on.
		const deckHidden = [];
		scene.traverse((object) => {
			if (!object.isMesh || !object.material) return;
			// The deck is the studio's own huge horizontal plane. Size is the
			// reliable tell: it is hundreds of metres across, every prop is not.
			const size = object.geometry?.parameters?.width ?? 0;
			if (object.geometry?.type === "PlaneGeometry" && size >= 100) {
				deckHidden.push({ object, visible: object.visible });
				object.visible = false;
			}
		});
		previousRef.current.deckHidden = deckHidden;
		// The studio rig and the look's sun would add up into a blown-out frame.
		// The look owns the light, so the rig steps back to a quarter while one is
		// on and comes back exactly as it was on the way out.
		const dimmed = [];
		scene.traverse((object) => {
			if (!object.isLight) return;
			let inside = false;
			for (let node = object; node; node = node.parent) if (node === layer.group) { inside = true; break; }
			if (inside) return;
			dimmed.push({ light: object, intensity: object.intensity });
			object.intensity *= 0.22;
		});
		previousRef.current.dimmed = dimmed;
		gl.toneMappingExposure = 0.92;
		invalidate();
		return () => {
			layer.dispose();
			layerRef.current = null;
			if (previousRef.current) {
				scene.background = previousRef.current.background;
				scene.fog = previousRef.current.fog;
				gl.toneMappingExposure = previousRef.current.exposure;
				for (const entry of previousRef.current.deckHidden ?? []) entry.object.visible = entry.visible;
				for (const entry of previousRef.current.dimmed ?? []) entry.light.intensity = entry.intensity;
				previousRef.current = null;
			}
			invalidate();
		};
	}, [look, scene, gl, invalidate]);

	useFrame((state) => {
		const layer = layerRef.current;
		if (!layer) return;
		layer.update(state.clock.elapsedTime);
		// StageAtmosphere writes its own fog on lighting changes, so the look
		// re-asserts its haze every frame it is on.
		scene.fog = hazeRef.current;
		gl.toneMappingExposure = 0.92;
	});

	return null;
}
