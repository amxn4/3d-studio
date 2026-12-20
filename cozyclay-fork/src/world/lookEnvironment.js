/* The World Studio look: the skill's procedural environment, mounted into the
   one stage CozyClay already draws. It owns sky, sea, island floor and the
   sunset light rig — nothing else. Props, characters, cameras and shots stay
   CozyClay's, so there is still exactly one 3D engine. */
import * as THREE from "three";

const hash = (x, z) => {
	const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
	return s - Math.floor(s);
};

function radialTexture(inner, outer, mid = "rgba(255,255,255,.3)") {
	const size = 128;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d");
	const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	gradient.addColorStop(0, inner);
	gradient.addColorStop(0.4, mid);
	gradient.addColorStop(1, outer);
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, size, size);
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	return texture;
}

function makeSandTexture() {
	const size = 256;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#dcc08a";
	ctx.fillRect(0, 0, size, size);
	for (let i = 0; i < 2200; i += 1) {
		const x = hash(i, 1) * size;
		const y = hash(i, 2) * size;
		const r = 0.5 + hash(i, 3) * 2;
		const light = hash(i, 4) > 0.5;
		ctx.fillStyle = `rgba(${light ? 255 : 90},${light ? 236 : 70},${light ? 196 : 48},${0.05 + hash(i, 5) * 0.1})`;
		ctx.beginPath();
		ctx.arc(x, y, r, 0, Math.PI * 2);
		ctx.fill();
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.repeat.set(10, 10);
	return texture;
}

/** Mount one look into `scene`. Returns { update, dispose, heightAt, radius }. */
export function createWorldLook(scene, renderer, options = {}) {
	const { radius = 9, sunset = true } = options;
	const group = new THREE.Group();
	group.name = "WORLD_LOOK";
	scene.add(group);
	const uTime = { value: 0 };
	const previous = {
		background: scene.background,
		fog: scene.fog,
		exposure: renderer?.toneMappingExposure,
	};

	/* ---------------- sky ---------------- */
	const skyMaterial = new THREE.ShaderMaterial({
		side: THREE.BackSide,
		depthTest: false,
		depthWrite: false,
		fog: false,
		uniforms: {
			uSun: { value: new THREE.Vector3(-0.55, 0.1, -0.83).normalize() },
			uWarm: { value: sunset ? 1 : 0 },
		},
		vertexShader: `varying vec3 vDir;
			void main() {
				vDir = normalize(position);
				gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
			}`,
		fragmentShader: `uniform vec3 uSun; uniform float uWarm; varying vec3 vDir;
			void main() {
				float h = clamp(vDir.y * 1.25, -1.0, 1.0);
				vec3 top = vec3(0.05, 0.07, 0.18);
				vec3 mid = mix(vec3(0.22, 0.26, 0.34), vec3(0.45, 0.20, 0.38), uWarm);
				vec3 horizon = mix(vec3(0.42, 0.46, 0.52), vec3(1.0, 0.48, 0.26), uWarm);
				vec3 col = mix(horizon, mid, smoothstep(0.0, 0.32, h));
				col = mix(col, top, smoothstep(0.22, 0.85, h));
				float s = max(dot(normalize(vDir), uSun), 0.0);
				col += vec3(1.0, 0.55, 0.22) * pow(s, 22.0) * 0.55 * uWarm;
				col += vec3(1.0, 0.82, 0.5) * pow(s, 320.0) * 2.5 * uWarm;
				gl_FragColor = vec4(col, 1.0);
			}`,
	});
	const sky = new THREE.Mesh(new THREE.SphereGeometry(95, 32, 20), skyMaterial);
	sky.renderOrder = -50;
	sky.frustumCulled = false;
	group.add(sky);

	const sunMaterial = new THREE.SpriteMaterial({
		map: radialTexture("rgba(255,230,180,1)", "rgba(255,150,80,0)"),
		transparent: true,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		toneMapped: false,
	});
	const sun = new THREE.Sprite(sunMaterial);
	sun.position.set(-44, 8.5, -66);
	sun.scale.setScalar(18);
	group.add(sun);

	const cloudTexture = radialTexture("rgba(255,190,150,.5)", "rgba(255,140,100,0)");
	const clouds = [];
	for (const [x, y, z, size] of [[-22, 13, -52, 24], [24, 18, -56, 34], [7, 11, -50, 20], [-45, 9, -44, 22]]) {
		const material = new THREE.SpriteMaterial({ map: cloudTexture, transparent: true, opacity: 0.5, depthWrite: false });
		const cloud = new THREE.Sprite(material);
		cloud.position.set(x, y, z);
		cloud.scale.set(size, size * 0.3, 1);
		group.add(cloud);
		clouds.push({ cloud, baseX: x, speed: 0.04 + hash(x, 9) * 0.07 });
	}

	/* ---------------- sea ---------------- */
	const oceanGeometry = new THREE.PlaneGeometry(3000, 3000, 96, 96);
	oceanGeometry.rotateX(-Math.PI / 2);
	const oceanMaterial = new THREE.ShaderMaterial({
		uniforms: {
			uTime,
			uDeep: { value: new THREE.Color(0x08374a) },
			uShallow: { value: new THREE.Color(0x1f7d86) },
			uSun: { value: new THREE.Color(0xffb070) },
		},
		vertexShader: `uniform float uTime; varying vec3 vWorld; varying vec3 vNormal2;
			float wave(vec2 p) {
				return sin(p.x * .22 + uTime * .85) * .13
					+ sin(p.y * .31 - uTime * .65) * .10
					+ sin((p.x + p.y) * .55 + uTime * 1.2) * .045;
			}
			void main() {
				vec3 p = position;
				p.y = wave(p.xz) - 0.04;
				float e = .35;
				float hx = wave(p.xz + vec2(e, 0.0));
				float hz = wave(p.xz + vec2(0.0, e));
				vNormal2 = normalize(vec3(p.y - hx, e, p.y - hz));
				vec4 w = modelMatrix * vec4(p, 1.0);
				vWorld = w.xyz;
				gl_Position = projectionMatrix * viewMatrix * w;
			}`,
		fragmentShader: `uniform float uTime; uniform vec3 uDeep, uShallow, uSun;
			varying vec3 vWorld; varying vec3 vNormal2;
			void main() {
				vec3 N = normalize(vNormal2), V = normalize(cameraPosition - vWorld);
				float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
				float n = 0.5 + 0.5 * sin(vWorld.x * .15 + vWorld.z * .11 + uTime * .5);
				vec3 col = mix(uDeep, uShallow, 0.25 + 0.55 * n);
				col = mix(col, vec3(0.55, 0.35, 0.4), fresnel * 0.45);
				vec3 H = normalize(normalize(vec3(-0.5, 0.25, -0.8)) + V);
				float spec = pow(max(dot(N, H), 0.0), 90.0);
				col += uSun * spec * 1.8;
				float d = length(cameraPosition - vWorld);
				col = mix(col, vec3(0.75, 0.42, 0.34), clamp(1.0 - exp(-d * 0.011), 0.0, 0.85));
				gl_FragColor = vec4(col, 1.0);
			}`,
	});
	const ocean = new THREE.Mesh(oceanGeometry, oceanMaterial);
	ocean.position.y = -0.42;
	ocean.renderOrder = -5;
	group.add(ocean);

	/* ---------------- island floor ---------------- */
	const sandGeometry = new THREE.CircleGeometry(radius, 96);
	sandGeometry.rotateX(-Math.PI / 2);
	const positions = sandGeometry.attributes.position;
	for (let i = 0; i < positions.count; i += 1) {
		const x = positions.getX(i), z = positions.getZ(i), r = Math.hypot(x, z);
		if (r > 0.01) {
			const angle = Math.atan2(z, x);
			const wobble = 1 + 0.045 * Math.sin(angle * 3 + 0.4) + 0.03 * Math.sin(angle * 7);
			positions.setX(i, x * wobble);
			positions.setZ(i, z * wobble);
		}
		positions.setY(i, 0.02 + Math.sin(r * 1.9) * 0.012 + (hash(x * 3, z * 3) - 0.5) * 0.008);
	}
	sandGeometry.computeVertexNormals();
	const sandTexture = makeSandTexture();
	const sandMaterial = new THREE.MeshStandardMaterial({ map: sandTexture, color: 0xf2d7a6, roughness: 0.96, metalness: 0 });
	const sand = new THREE.Mesh(sandGeometry, sandMaterial);
	sand.receiveShadow = true;
	sand.position.y = 0.02;
	sand.renderOrder = 1;
	group.add(sand);

	const rimGeometry = new THREE.RingGeometry(Math.max(1, radius - 1.4), radius + 0.4, 96);
	const rimMaterial = new THREE.MeshStandardMaterial({ color: 0x9a7e55, roughness: 0.7 });
	const rim = new THREE.Mesh(rimGeometry, rimMaterial);
	rim.rotation.x = -Math.PI / 2;
	rim.position.y = 0.021;
	rim.receiveShadow = true;
	group.add(rim);

	/* ---------------- light ---------------- */
	group.add(new THREE.HemisphereLight(0x9a7a9e, 0x4a3a2a, 0.55));
	const warmLight = new THREE.DirectionalLight(0xffb070, 0.9);
	warmLight.position.set(-9, 7, 8);
	group.add(warmLight);

	/* ---------------- frame + teardown ---------------- */
	function update(elapsed) {
		uTime.value = elapsed;
		sunMaterial.opacity = 0.85 + Math.sin(elapsed * 0.6) * 0.08;
		for (const entry of clouds) {
			entry.cloud.position.x = entry.baseX + ((elapsed * entry.speed * 3) % 14) - 7;
			entry.cloud.material.opacity = 0.42 + Math.sin(elapsed * 0.22 + entry.baseX) * 0.1;
		}
	}

	function dispose() {
		scene.remove(group);
		group.traverse((object) => {
			object.geometry?.dispose?.();
			const materials = Array.isArray(object.material) ? object.material : [object.material];
			for (const material of materials) {
				if (!material) continue;
				material.map?.dispose?.();
				material.dispose?.();
			}
		});
		skyMaterial.dispose();
		oceanMaterial.dispose();
		sandTexture.dispose();
		sandMaterial.dispose();
		rimGeometry.dispose();
		rimMaterial.dispose();
		sunMaterial.map?.dispose?.();
		sunMaterial.dispose();
		cloudTexture.dispose();
		scene.background = previous.background;
		scene.fog = previous.fog;
		if (renderer && previous.exposure !== undefined) renderer.toneMappingExposure = previous.exposure;
	}

	return { group, update, dispose, heightAt: () => 0.02, radius };
}

export const WORLD_LOOKS = [
	{ id: "pirate", label: "Pirateninsel", sunset: true, radius: 9 },
	{ id: "night", label: "Nacht", sunset: false, radius: 9 },
	{ id: "none", label: "Aus", sunset: true, radius: 9 },
];
