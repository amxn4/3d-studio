import * as THREE from 'three';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
const vnoise = (x, z) => {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

function softTexture(inner = 'rgba(255,255,255,.95)', outer = 'rgba(255,255,255,0)') {
  const s = 128, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, inner); grd.addColorStop(.35, inner.replace(/[\d.]+\)$/, '.35)')); grd.addColorStop(1, outer);
  g.fillStyle = grd; g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createPirateScene(scene, camera) {
  const root = new THREE.Group(); root.name = 'PirateIsland'; scene.add(root);
  const uTime = { value: 0 };

  /* ---------------- sky ---------------- */
  scene.background = new THREE.Color(0x1a1a33);
  scene.fog = new THREE.FogExp2(0xd98a6a, 0.011);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: new THREE.Vector3(-.55, .10, -.83).normalize() } },
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uSun; varying vec3 vD;
      void main(){
        float h = clamp(vD.y*1.25, -1.0, 1.0);
        vec3 top = vec3(0.05,0.07,0.18), mid = vec3(0.45,0.20,0.38), horizon = vec3(1.0,0.48,0.26);
        vec3 col = mix(horizon, mid, smoothstep(0.0,0.32,h));
        col = mix(col, top, smoothstep(0.22,0.85,h));
        float s = max(dot(normalize(vD), uSun), 0.0);
        col += vec3(1.0,0.55,0.22) * pow(s, 22.0) * 0.55;
        col += vec3(1.0,0.82,0.5) * pow(s, 320.0) * 2.5;
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  root.add(new THREE.Mesh(new THREE.SphereGeometry(95, 32, 20), skyMat));

  // sun sprite & clouds
  const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTexture('rgba(255,230,180,1)', 'rgba(255,150,80,0)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  sun.position.set(-26, 5.5, -45); sun.scale.setScalar(18); root.add(sun);
  const cloudTex = softTexture('rgba(255,190,150,.55)', 'rgba(255,140,100,0)');
  for (const [x, y, z, s] of [[-18, 12, -45, 26], [15, 16, -48, 34], [4, 9, -44, 20], [-36, 8, -40, 22]]) {
    const cl = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: .75, depthWrite: false }));
    cl.position.set(x, y, z); cl.scale.set(s, s * .32, 1); root.add(cl);
  }

  // stars faint
  const sg = new THREE.BufferGeometry(); const N = 380;
  const sp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { const u = hash(i, 1) * 6.283, v = Math.acos(hash(i, 2) * .9 + .05), R = 85; sp[i * 3] = Math.cos(u) * Math.sin(v) * R; sp[i * 3 + 1] = Math.cos(v) * R + 4; sp[i * 3 + 2] = Math.sin(u) * Math.sin(v) * R; }
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  root.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xcfd8ff, size: .22, transparent: true, opacity: .55, depthWrite: false, fog: false })));

  /* ---------------- lights ---------------- */
  const sunLight = new THREE.DirectionalLight(0xffb070, 3.0);
  sunLight.position.set(-9, 7, 8); sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 1; sunLight.shadow.camera.far = 40;
  sunLight.shadow.camera.left = -13; sunLight.shadow.camera.right = 13; sunLight.shadow.camera.top = 13; sunLight.shadow.camera.bottom = -13;
  sunLight.shadow.bias = -.0006; sunLight.shadow.normalBias = .03;
  root.add(sunLight, sunLight.target);
  root.add(new THREE.HemisphereLight(0x9a7a9e, 0x4a3a2a, .85));

  /* ---------------- island ---------------- */
  const islandH = (x, z) => {
    const r = Math.hypot(x, z);
    let h = -1.25 + 1.62 * Math.max(0, 1 - Math.pow(r / 10.2, 1.65));
    h += (vnoise(x * .45 + 7, z * .45 + 3) - .5) * .16 * smooth(9.5, 5.5, r);
    return h;
  };
  const SIZE = 26, SEG = 90;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, cols = new Float32Array(pos.count * 3);
  const cDry = new THREE.Color(0xe0c08a), cWet = new THREE.Color(0x8d7450), cGrass = new THREE.Color(0x6f7a4a), tmpC = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = islandH(x, z);
    pos.setY(i, h);
    const wet = smooth(-.55, -.2, h); // 0 wet, 1 dry
    tmpC.copy(cWet).lerp(cDry, wet);
    const n = vnoise(x * .8 + 4, z * .8 + 9);
    tmpC.lerp(cGrass, smooth(.12, .3, h) * smooth(.55, .95, n) * .35);
    tmpC.offsetHSL(0, 0, (n - .5) * .06);
    cols[i * 3] = tmpC.r; cols[i * 3 + 1] = tmpC.g; cols[i * 3 + 2] = tmpC.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  const sand = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .96, metalness: 0, envMapIntensity: .3 }));
  sand.receiveShadow = true; root.add(sand);

  /* ---------------- ocean ---------------- */
  const oceanGeo = new THREE.PlaneGeometry(180, 180, 90, 90); oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: { uTime, uDeep: { value: new THREE.Color(0x08374a) }, uShallow: { value: new THREE.Color(0x1f7d86) }, uSun: { value: new THREE.Color(0xffb070) } },
    vertexShader: `uniform float uTime; varying vec3 vW; varying vec3 vN;
      float wave(vec2 p){ return sin(p.x*.22+uTime*.85)*.13 + sin(p.y*.31-uTime*.65)*.10 + sin((p.x+p.y)*.55+uTime*1.2)*.045; }
      void main(){
        vec3 p = position; p.y = wave(p.xz) - 0.42;
        float e = .35;
        float hx = wave(p.xz + vec2(e,0.)), hz = wave(p.xz + vec2(0.,e));
        vN = normalize(vec3(p.y - hx, e, p.y - hz));
        vec4 w = modelMatrix * vec4(p,1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `uniform float uTime; uniform vec3 uDeep, uShallow, uSun; varying vec3 vW; varying vec3 vN;
      void main(){
        vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
        float fres = pow(1.0 - clamp(dot(N,V),0.,1.), 3.0);
        float n = .5 + .5*sin(vW.x*.15 + vW.z*.11 + uTime*.5);
        vec3 col = mix(uDeep, uShallow, .25 + .55*n);
        vec3 R = reflect(-V, N);
        col = mix(col, vec3(.55,.35,.4), fres*.45);
        vec3 H = normalize(normalize(vec3(-.5,.25,-.8)) + V);
        float spec = pow(max(dot(N,H),0.), 90.0);
        col += uSun * spec * 1.8;
        // glitzer path toward sun
        float path = smoothstep(.92, .995, 1.0 - abs(N.x*.5 + R.z*.5 + .15));
        col += uSun * pow(spec, .35) * path * .25;
        float d = length(cameraPosition - vW);
        col = mix(col, vec3(.75,.42,.34), clamp(1.0-exp(-d*.011), 0., .85));
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  const ocean = new THREE.Mesh(oceanGeo, oceanMat); ocean.position.y = 0; root.add(ocean);

  // foam ring at shoreline
  const foamMat = new THREE.MeshBasicMaterial({ map: softTexture('rgba(255,255,255,.9)', 'rgba(255,255,255,0)'), transparent: true, opacity: .5, depthWrite: false });
  const foam = new THREE.Group(); root.add(foam);
  for (let i = 0; i < 46; i++) {
    const a = i / 46 * Math.PI * 2;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: foamMat.map, transparent: true, opacity: .35 + hash(i, 4) * .25, depthWrite: false }));
    s.position.set(Math.cos(a) * (7.3 + hash(i, 7) * .8), -.42, Math.sin(a) * (7.3 + hash(i, 8) * .8));
    s.scale.set(1.4 + hash(i, 2) * 1.2, .45, 1);
    foam.add(s);
  }

  /* ---------------- props ---------------- */
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: .82, metalness: .03 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x3e2a1b, roughness: .85 });
  const woodLight = new THREE.MeshStandardMaterial({ color: 0x7a5330, roughness: .8 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: .45, metalness: .85 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xffcf52, roughness: .28, metalness: .95, emissive: 0x6a4200, emissiveIntensity: .7 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: .95, metalness: .03, flatShading: true });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3e8f4c, roughness: .72, metalness: 0, side: THREE.DoubleSide });

  const add = (mesh, x, y, z, rx = 0, ry = 0, rz = 0, parent = root) => { mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh; };

  /* shipwreck */
  const wreck = new THREE.Group(); wreck.position.set(-5.0, islandH(-5, -4) + .05, -4.1); wreck.rotation.y = -.42; root.add(wreck);
  const hull = new THREE.Group(); wreck.add(hull); hull.rotation.z = .3; hull.rotation.x = -.06;
  add(new THREE.Mesh(new THREE.BoxGeometry(4.8, .22, 1.9), woodDark), 0, .25, 0, 0, 0, 0, hull); // keel
  for (const sz of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      add(new THREE.Mesh(new THREE.BoxGeometry(4.4, .26, .12), k ? wood : woodDark), 0, .55 + k * .3, sz * (.75 + k * .16), sz * (.55 - k * .18), 0, 0, hull);
    }
    for (let i = -2; i <= 2; i++) add(new THREE.Mesh(new THREE.BoxGeometry(.16, .95, .16), woodDark), i * .95, .75, sz * .8, 0, 0, (i % 2) * .04, hull);
  }
  // broken planks
  for (const [i, x, y, z, rz] of [[0, 1.7, .9, .5, .7], [1, 2.1, 1.0, .1, -.55], [2, -1.6, .95, -.6, .9], [3, .4, 1.1, -.4, -.35]]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(1.0, .12, .28), wood), x, y, z, 0, i * .4, rz, wreck);
  }
  // mast + sail
  const mast = add(new THREE.Mesh(new THREE.CylinderGeometry(.09, .13, 4.8, 10), woodDark), 1.2, 2.7, -.2, 0, 0, -.55, wreck);
  add(new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, 2.6, 8), woodDark), 1.6, 4.3, -.2, 0, 0, 1.15, wreck);
  const sailShape = new THREE.Shape();
  sailShape.moveTo(0, 0); sailShape.lineTo(1.9, 0); sailShape.lineTo(1.6, .9); sailShape.lineTo(1.2, 1.6); sailShape.lineTo(1.0, 1.1); sailShape.lineTo(.55, 1.8); sailShape.lineTo(.2, 1.0); sailShape.lineTo(0, .5); sailShape.closePath();
  const sailMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc6, roughness: .95, side: THREE.DoubleSide });
  const sail = new THREE.Mesh(new THREE.ShapeGeometry(sailShape), sailMat); sail.position.set(1.35, 2.6, -.2); sail.rotation.y = 1.15; sail.castShadow = true; wreck.add(sail);
  // ropes
  const ropeMat = new THREE.LineBasicMaterial({ color: 0x3a2a1c });
  for (const p of [[1.55, 5.0, -.2, -1.6, .5, .8], [1.55, 5.0, -.2, 1.8, .5, .6]]) {
    const pts = [new THREE.Vector3(p[0], p[1], p[2]), new THREE.Vector3((p[0] + p[3]) / 2, (p[1] + p[4]) / 2 - .25, (p[2] + p[5]) / 2), new THREE.Vector3(p[3], p[4], p[5])];
    wreck.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ropeMat));
  }
  // barrel
  add(new THREE.Mesh(new THREE.CylinderGeometry(.3, .34, .75, 14), woodLight), 2.1, .4, 1.2, 0, 0, 0, wreck);
  for (const y of [-.22, .22]) { const h = add(new THREE.Mesh(new THREE.TorusGeometry(.325, .025, 6, 18), iron), 2.1, .4 + y, 1.2, Math.PI / 2, 0, 0, wreck); }

  /* palm tree */
  const palm = new THREE.Group(); palm.position.set(4.6, islandH(4.6, -2.6), -2.6); root.add(palm);
  const trunkPts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(.25, 1.6, .08), new THREE.Vector3(.35, 3.1, .05), new THREE.Vector3(.12, 4.5, 0), new THREE.Vector3(.45, 5.7, .1)];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 26, .18, 8, false), new THREE.MeshStandardMaterial({ color: 0x6b4a2c, roughness: .92 }));
  trunk.castShadow = true; trunk.receiveShadow = true; palm.add(trunk);
  for (let i = 0; i < 5; i++) { const t = .16 + i * .18; const p = trunkCurve.getPoint(t); const r = new THREE.Mesh(new THREE.TorusGeometry(.18, .025, 5, 12), woodDark); r.position.copy(p); r.rotation.x = Math.PI / 2; r.rotation.z = .1 * i; palm.add(r); }
  const crown = new THREE.Vector3(.45, 5.7, .1);
  // leaf ribbon geometry (folds/droops)
  function makeLeaf() {
    const L = 3.0, W = .42, seg = 14, verts = [], idx = [], uv = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg, x = t * L;
      const w = Math.sin(Math.PI * Math.pow(t, .72)) * W;
      const droop = .5 * Math.sin(Math.PI * t) - .5 * t * t;
      verts.push(x, droop, -w, x, droop, w);
      uv.push(t, 0, t, 1);
      if (i < seg) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }
  const leaves = [];
  for (let i = 0; i < 8; i++) {
    const l = new THREE.Mesh(makeLeaf(), leafMat); l.position.copy(crown); l.rotation.y = i / 8 * Math.PI * 2 + .2; l.rotation.z = .05 + (i % 2) * .1; l.castShadow = true; palm.add(l); leaves.push(l);
    const rib = new THREE.Mesh(new THREE.CylinderGeometry(.02, .012, 2.9, 5), new THREE.MeshStandardMaterial({ color: 0x2e6f3c, roughness: .8 }));
    rib.position.set(1.5, -.08, 0); rib.rotation.z = Math.PI / 2; l.add(rib.userData._rib = rib);
  }
  for (const [x, y, z] of [[.1, -.1, .16], [-.05, -.12, -.16], [.22, -.05, .0]]) add(new THREE.Mesh(new THREE.SphereGeometry(.16, 12, 10), new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: .8 })), crown.x + x, crown.y + y, crown.z + z, 0, 0, 0, palm);

  /* treasure chest */
  const chest = new THREE.Group(); chest.position.set(2.0, islandH(2.0, 2.4), 2.4); chest.rotation.y = .38; root.add(chest);
  add(new THREE.Mesh(new THREE.BoxGeometry(.95, .5, .6), wood), 0, .25, 0, 0, 0, 0, chest);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.0, .06, .66), woodDark), 0, .04, 0, 0, 0, 0, chest);
  for (const sx of [-.33, 0, .33]) add(new THREE.Mesh(new THREE.BoxGeometry(.07, .54, .64), iron), sx, .27, 0, 0, 0, 0, chest);
  // curved lid
  const lidShape = new THREE.Shape(); lidShape.absarc(0, 0, .3, 0, Math.PI, false); lidShape.lineTo(-.3, 0); lidShape.closePath();
  const lidGeo = new THREE.ExtrudeGeometry(lidShape, { depth: .95, bevelEnabled: false }); lidGeo.translate(0, 0, -.475);
  const lid = new THREE.Mesh(lidGeo, wood); lid.rotation.y = Math.PI / 2; lid.position.set(0, .52, 0); lid.rotation.x = -.9; lid.castShadow = true; chest.add(lid);
  add(new THREE.Mesh(new THREE.BoxGeometry(.14, .16, .06), gold), 0, .4, .33, 0, 0, 0, chest);
  // gold coins
  for (let i = 0; i < 9; i++) {
    const c = add(new THREE.Mesh(new THREE.CylinderGeometry(.055, .055, .018, 10), gold), -.5 + hash(i, 11) * .9, .04 + (i % 2) * .02, .38 + hash(i, 12) * .3, 0, hash(i, 13) * 3, 0, chest);
  }
  add(new THREE.Mesh(new THREE.SphereGeometry(.12, 12, 10), gold), 0, .5, .02, 0, 0, 0, chest);

  /* rocks */
  for (const [x, z, s] of [[-2.8, 3.2, 1.4], [3.3, 3.0, .95], [-6.2, -0.6, 1.6], [-1.2, -4.8, .9], [6.4, 1.0, 1.0]]) {
    const m = add(new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), rockMat), x, islandH(x, z) + .22 * s, z);
    m.scale.set(s, s * .58, s * .9); m.rotation.set(hash(x, 1) * 3, hash(z, 2) * 3, hash(x, z) * 3);
  }

  /* ---------------- fire ---------------- */
  const firePos = new THREE.Vector3(-2.2, islandH(-2.2, 2.9) + .05, 2.9);
  const fire = new THREE.Group(); fire.position.copy(firePos); root.add(fire);
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    const s = .09 + hash(i, 5) * .05;
    const st = add(new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rockMat), Math.cos(a) * .46, s * .4, Math.sin(a) * .46, hash(i, 1), hash(i, 2), 0, fire);
  }
  for (let i = 0; i < 4; i++) {
    const a = i / 4 * Math.PI * 1.5;
    const l = add(new THREE.Mesh(new THREE.CylinderGeometry(.045, .055, .62, 8), woodDark), Math.cos(a) * .1, .13, Math.sin(a) * .1, Math.PI / 2 - .3, a, 0, fire);
  }
  const flameMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        float y = vUv.y;
        float nn = n(vec2(vUv.x*6.0, y*3.5 - uTime*2.6));
        float a = pow(1.0-y, 1.25) * (.3 + nn*.95); a *= smoothstep(0.0, .14, y); a = pow(a, 1.25);
        vec3 hot = vec3(1.0,.78,.34), mid = vec3(1.0,.40,.08), cool = vec3(.55,.10,.03);
        vec3 c = mix(cool, mid, smoothstep(0.,.55,1.0-y)); c = mix(c, hot, smoothstep(.55,1.0,1.0-y)*.9);
        gl_FragColor = vec4(c*1.2, a*.85);
      }`
  });
  const flames = [];
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Mesh(new THREE.ConeGeometry(.17 - i * .03, .85 - i * .12, 12, 8, true), flameMat);
    f.position.y = .32 + i * .04; fire.add(f); flames.push(f);
  }
  const emberBed = add(new THREE.Mesh(new THREE.CircleGeometry(.3, 18), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a18).multiplyScalar(.9), toneMapped: false })), 0, .05, 0, -Math.PI / 2, 0, 0, fire);
  const fireLight = new THREE.PointLight(0xff8a3a, 22, 12, 2); fireLight.position.set(0, .8, 0); fireLight.castShadow = true; fireLight.shadow.mapSize.set(512, 512); fire.add(fireLight);
  // sparks
  const SP = 70, sg2 = new THREE.BufferGeometry(); const spp = new Float32Array(SP * 3), spv = new Float32Array(SP * 2);
  for (let i = 0; i < SP; i++) { spv[i * 2] = hash(i, 21); spv[i * 2 + 1] = .6 + hash(i, 22); spp[i * 3 + 1] = -10; }
  sg2.setAttribute('position', new THREE.BufferAttribute(spp, 3));
  const sparks = new THREE.Points(sg2, new THREE.PointsMaterial({ color: 0xffb45a, size: .045, transparent: true, opacity: .95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); fire.add(sparks);
  // smoke sprites
  const smokeTex = softTexture('rgba(170,160,160,.28)', 'rgba(140,130,130,0)');
  const smoke = [];
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0, depthWrite: false }));
    s.position.copy(firePos).add(new THREE.Vector3(0, .9, 0)); s.scale.setScalar(1.2 + i * .35); root.add(s); smoke.push({ s, off: i / 5 });
  }

  /* ---------------- pirate ---------------- */
  const pirate = new THREE.Group();
  const px = -0.9, pz = 2.6;
  pirate.position.set(px, islandH(px, pz) + .02, pz); pirate.rotation.y = .22; root.add(pirate);

  const skin = new THREE.MeshStandardMaterial({ color: 0xb98058, roughness: .72 });
  const coat = new THREE.MeshStandardMaterial({ color: 0x3a2a22, roughness: .86 });
  const coat2 = new THREE.MeshStandardMaterial({ color: 0x4b3527, roughness: .86 });
  const shirt = new THREE.MeshStandardMaterial({ color: 0xe9ddc2, roughness: .85 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x2a221b, roughness: .9 });
  const boot = new THREE.MeshStandardMaterial({ color: 0x1d150f, roughness: .7 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0e0c0b, roughness: .7 });
  const beardMat = new THREE.MeshStandardMaterial({ color: 0x2b1f16, roughness: .95 });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0x161210, roughness: .8 });
  const P = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = pirate) => add(new THREE.Mesh(geo, mat), x, y, z, rx, ry, rz, parent);
  // boots + legs
  for (const sx of [-1, 1]) {
    P(new THREE.CapsuleGeometry(.085, .34, 4, 8), boot, sx * .14, .22, 0, 0, 0, sx * .03);
    P(new THREE.BoxGeometry(.2, .1, .34), boot, sx * .14, .05, .07);
    P(new THREE.CapsuleGeometry(.08, .42, 4, 8), pants, sx * .14, .66, 0);
  }
  // coat skirt + torso
  P(new THREE.CylinderGeometry(.3, .46, .72, 14, 1, true), coat, 0, .78, 0);
  P(new THREE.CapsuleGeometry(.24, .36, 6, 12), coat2, 0, 1.16, 0).scale.set(1.1, 1, .8);
  P(new THREE.BoxGeometry(.22, .5, .06), shirt, 0, 1.14, .21);
  for (let i = 0; i < 4; i++) P(new THREE.SphereGeometry(.025, 8, 6), gold, 0, 1.0 + i * .11, .245);
  // belt + buckle
  P(new THREE.CylinderGeometry(.305, .305, .1, 16, 1, true), black, 0, .88, 0);
  P(new THREE.BoxGeometry(.14, .13, .05), gold, 0, .88, .3).rotation.z = .785;
  // sash
  P(new THREE.TorusGeometry(.29, .035, 6, 18, Math.PI * 1.2), new THREE.MeshStandardMaterial({ color: 0x8c2f2f, roughness: .9 }), 0, .86, 0, Math.PI / 2, 0, .6);
  // arms: left (hook) hanging, right raised holding spyglass
  const armL = new THREE.Group(); armL.position.set(-.31, 1.32, 0); pirate.add(armL);
  add(new THREE.Mesh(new THREE.CapsuleGeometry(.08, .36, 4, 8), coat2), -.05, -.2, 0, 0, 0, .12, armL);
  add(new THREE.Mesh(new THREE.CapsuleGeometry(.07, .3, 4, 8), coat2), -.1, -.48, .02, 0, 0, .05, armL);
  add(new THREE.Mesh(new THREE.TorusGeometry(.075, .022, 6, 14, Math.PI * 1.3), iron), -.12, -.68, .05, 0, 0, 1.2, armL);
  const armR = new THREE.Group(); armR.position.set(.31, 1.32, 0); pirate.add(armR);
  add(new THREE.Mesh(new THREE.CapsuleGeometry(.08, .34, 4, 8), coat2), .06, -.18, .06, .5, 0, -.1, armR);
  add(new THREE.Mesh(new THREE.CapsuleGeometry(.07, .28, 4, 8), shirt), .12, -.34, .3, 1.15, 0, -.1, armR);
  const spy = add(new THREE.Mesh(new THREE.CylinderGeometry(.028, .04, .32, 12), gold), .14, -.36, .48, 1.4, 0, 0, armR);
  add(new THREE.Mesh(new THREE.SphereGeometry(.055, 10, 8), skin), .13, -.36, .38, 0, 0, 0, armR);
  // head
  const head = new THREE.Group(); head.position.set(0, 1.64, .02); pirate.add(head);
  add(new THREE.Mesh(new THREE.SphereGeometry(.16, 22, 16), skin), 0, 0, 0, 0, 0, 0, head);
  add(new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 8), skin), 0, -.01, .155, 0, 0, 0, head); // nose
  // beard
  for (const [x, y, z, s] of [[0, -.12, .12, .1], [-.08, -.1, .1, .075], [.08, -.1, .1, .075], [0, -.2, .1, .08], [-.05, -.19, .1, .055], [.05, -.19, .1, .055], [0, -.27, .08, .05]]) {
    add(new THREE.Mesh(new THREE.SphereGeometry(s, 10, 8), beardMat), x, y, z, 0, 0, 0, head).scale.set(1, 1.1, .8);
  }
  // moustache
  for (const sx of [-1, 1]) add(new THREE.Mesh(new THREE.CapsuleGeometry(.022, .07, 3, 6), beardMat), sx * .055, -.075, .142, 0, 0, sx * 1.2, head);
  // eyes: one eye + eyepatch
  add(new THREE.Mesh(new THREE.SphereGeometry(.018, 8, 6), black), .065, .025, .148, 0, 0, 0, head);
  add(new THREE.Mesh(new THREE.CircleGeometry(.062, 14), black), -.065, .025, .149, 0, 0, 0, head);
  add(new THREE.Mesh(new THREE.TorusGeometry(.159, .012, 5, 20, Math.PI), black), 0, .028, 0, 0, 0, .05, head).scale.set(1, .7, 1);
  // hat (tricorn): wide brim curved up at front, crown
  const brim = add(new THREE.Mesh(new THREE.CylinderGeometry(.34, .38, .045, 22), hatMat), 0, .15, 0, 0, 0, 0, head);
  brim.scale.set(1.2, 1, 1);
  add(new THREE.Mesh(new THREE.ConeGeometry(.22, .22, 16), hatMat), 0, .27, 0, 0, 0, 0, head);
  add(new THREE.Mesh(new THREE.TorusGeometry(.2, .028, 6, 18), gold), 0, .175, 0, Math.PI / 2, 0, 0, head).scale.set(1.15, 1, 1);
  // parrot on right shoulder
  const parrot = new THREE.Group(); parrot.position.set(.32, 1.48, .02); pirate.add(parrot);
  add(new THREE.Mesh(new THREE.SphereGeometry(.07, 12, 10), new THREE.MeshStandardMaterial({ color: 0xd23a2a, roughness: .5 })), 0, 0, 0, 0, 0, 0, parrot).scale.set(.8, 1.2, .85);
  add(new THREE.Mesh(new THREE.SphereGeometry(.045, 10, 8), new THREE.MeshStandardMaterial({ color: 0xd23a2a, roughness: .5 })), 0, .09, .02, 0, 0, 0, parrot);
  add(new THREE.Mesh(new THREE.ConeGeometry(.02, .05, 8), gold), 0, .08, .08, Math.PI / 2, 0, 0, parrot);
  const pWingL = add(new THREE.Mesh(new THREE.SphereGeometry(.045, 8, 6), new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: .5 })), -.07, 0, -.01, 0, 0, .5, parrot); pWingL.scale.set(.3, .8, 1.3);
  const pWingR = add(new THREE.Mesh(new THREE.SphereGeometry(.045, 8, 6), new THREE.MeshStandardMaterial({ color: 0x2e8b57, roughness: .5 })), .07, 0, -.01, 0, 0, -.5, parrot); pWingR.scale.set(.3, .8, 1.3);
  // cutlass at belt
  add(new THREE.Mesh(new THREE.CylinderGeometry(.018, .025, .9, 8), iron), -.36, .72, .1, 0, 0, .35, pirate);
  add(new THREE.Mesh(new THREE.TorusGeometry(.07, .016, 5, 12, Math.PI), gold), -.42, .96, .1, 0, 0, 0, pirate);

  /* ---------------- seagulls ---------------- */
  const gulls = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(.04, .22, 6), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: .8 })); body.rotation.x = Math.PI / 2; g.add(body);
    const wings = [];
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(.5, .012, .16), new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: .8 }));
      w.position.x = sx * .25; wings.push(w); g.add(w);
    }
    g.position.set(0, 9, 0); root.add(g); gulls.push({ g, wings, phase: i * 2.5, r: 8 + i * 3, y: 8 + i * 1.5 });
  }

  /* ---------------- animation ---------------- */
  function update(time, dt) {
    uTime.value = time;
    // fire
    for (const [i, f] of flames.entries()) { f.scale.y = 1 + Math.sin(time * 9 + i * 2) * .16; f.rotation.y = time * .5; }
    fireLight.intensity = 20 + Math.sin(time * 13.1) * 4 + Math.sin(time * 7.3) * 3;
    for (let i = 0; i < SP; i++) {
      const life = ((time * .42 + spv[i * 2]) % 1);
      spp[i * 3] = Math.sin(spv[i * 2 + 1] * 40 + life * 3) * .18 * life + .2 * life;
      spp[i * 3 + 1] = .3 + life * 2.0;
      spp[i * 3 + 2] = Math.cos(spv[i * 2 + 1] * 40 + life * 3) * .18 * life - .1 * life;
    }
    sg2.attributes.position.needsUpdate = true;
    for (const s of smoke) {
      const p = (time * .09 + s.off) % 1;
      s.s.position.set(firePos.x + Math.sin(p * 5 + s.off * 9) * .5 + p * 1.2, firePos.y + .8 + p * 4.5, firePos.z - p * .8);
      s.s.material.opacity = Math.sin(Math.min(1, p * 1.2) * Math.PI) * .32;
      s.s.scale.setScalar(1.0 + p * 3.0);
    }
    // palm sway
    for (const [i, l] of leaves.entries()) { l.rotation.z = .05 + (i % 2) * .1 + Math.sin(time * 1.1 + i) * .045; l.rotation.x = Math.sin(time * .9 + i * 1.3) * .025; }
    // sail flutter
    sail.rotation.y = 1.15 + Math.sin(time * 1.4) * .04;
    // pirate idle/wave
    pirate.position.y = islandH(px, pz) + .02 + Math.sin(time * 1.2) * .012;
    pirate.rotation.y = .22 + Math.sin(time * .35) * .06;
    head.rotation.y = Math.sin(time * .45) * .3;
    head.rotation.x = Math.sin(time * .7) * .04;
    armR.rotation.z = Math.sin(time * .7) * .04;
    armR.rotation.x = -0.15 + Math.sin(time * 1.1) * .05;
    armL.rotation.x = Math.sin(time * .9) * .04;
    parrot.rotation.z = Math.sin(time * 2.2) * .1;
    const flap = Math.sin(time * 9) * .5; pWingL.rotation.z = .5 + flap * .4; pWingR.rotation.z = -.5 - flap * .4;
    // gull flight
    for (const gu of gulls) {
      const a = time * .22 + gu.phase;
      gu.g.position.set(Math.cos(a) * gu.r, gu.y + Math.sin(a * 1.7) * .6, Math.sin(a) * gu.r - 2);
      gu.g.rotation.y = -a + Math.PI / 2;
      const w = Math.sin(time * 8 + gu.phase) * .5;
      gu.wings[0].rotation.z = .25 + w; gu.wings[1].rotation.z = -.25 - w;
    }
    // foam pulse
    foam.children.forEach((s, i) => { s.material.opacity = .25 + .15 * Math.sin(time * 1.2 + i * .4); });
    // ocean is animated in shader; nothing to set
    if (camera) { /* no camera motion */ }
  }

  update(0, 0.016);
  return {
    group: root,
    update,
    sources: () => [],
    character: { root: pirate, head, baseX: px, baseZ: pz },
    heightAt: islandH,
    firePos,
    chest,
    gulls
  };
}
