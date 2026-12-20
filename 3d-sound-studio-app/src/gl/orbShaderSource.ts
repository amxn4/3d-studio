/**
 * Shared GLSL shaders for 3D Sound Studio's Bloop Orb visual identity (cloudy backlit watercolor sphere).
 * Used identically by both the 2D WebGL2 OrbCanvas manager and the Three.js 3D Stage billboards.
 */

export const BLOOP_VERT_WEBGL2 = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const BLOOP_FRAG_BODY = `
mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float hash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot(0.42) * p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

vec4 computeOrbBloop(
  vec2 uv,
  float uTime,
  float uLevel,
  float uAvg,
  float uState,
  vec3 uColMain,
  vec3 uColLow,
  vec3 uColMid,
  vec3 uColHigh,
  float uWater,
  float uScale
) {
  vec2 p = (uv - 0.5) * 2.0;
  p *= uScale;

  // Subtle organic breathing radius based on audio level & state
  float speedMul = uState > 2.5 ? 2.4 : uState > 1.5 ? 1.55 : uState > 0.5 ? 1.15 : 0.75;
  float t = uTime * speedMul;
  float pulse = 1.0 + uLevel * 0.045 * sin(t * 3.1) + uAvg * 0.025;
  float edgeR = 0.88 * pulse;
  float r = length(p);

  // Crisp anti-aliased spherical silhouette
  float mask = smoothstep(edgeR + 0.012, edgeR - 0.012, r);
  if (mask <= 0.001) return vec4(0.0);

  // Normalized sphere coordinates & fake 3D z-normal for volumetric cloud depth
  vec2 sp = p / max(edgeR, 0.001);
  float r2 = dot(sp, sp);
  float nz = sqrt(max(0.0, 1.0 - r2));

  // Domain-warped drifting watercolor clouds inside the sphere
  vec2 flow = vec2(t * 0.16, -t * 0.11);
  if (uState > 1.5 && uState < 2.5) {
    sp = rot(t * 0.22) * sp;
  }
  vec2 q = sp * 1.45 + flow;
  float warpA = fbm(q + vec2(0.0, t * 0.12));
  float warpB = fbm(q + warpA * (1.25 + uWater * 0.65) + vec2(3.4, -2.1) - flow * 0.5);
  float cloud = fbm(q * 1.2 + warpB * (1.1 + uLevel * 0.45));

  // Atmospheric gradient: rich deep base -> mid -> upper sunlit cloud glow
  float vertical = clamp(sp.y * 0.5 + 0.5, 0.0, 1.0);
  float upperBias = clamp(sp.y * 0.55 + sp.x * 0.25 + 0.48, 0.0, 1.0);

  vec3 baseGrad = mix(uColLow, uColMain, smoothstep(0.0, 0.55, vertical));
  baseGrad = mix(baseGrad, uColMid, smoothstep(0.32, 0.82, upperBias + (warpA - 0.5) * 0.28));

  // Billowing sunlit cloud highlights (creamy white-tinted upper cloud bank matching Bloop Orb)
  float cloudDensity = smoothstep(0.32, 0.84, cloud * 0.78 + upperBias * 0.46 + uLevel * 0.12);
  vec3 sunlitWhite = mix(uColHigh, vec3(0.99, 0.99, 0.96), 0.72);
  vec3 col = mix(baseGrad, uColHigh, clamp(cloudDensity * 0.85, 0.0, 1.0));
  float crest = smoothstep(0.56, 0.96, cloud * 0.65 + upperBias * 0.58 + uLevel * 0.14);
  col = mix(col, sunlitWhite, crest * (0.72 + uWater * 0.22));

  // Soft watercolor edge pigment variation
  if (uWater > 0.001) {
    float pigment = fbm(sp * 3.6 - flow * 1.4);
    col = mix(col, uColMid * 1.15, (1.0 - nz) * pigment * uWater * 0.35);
  }

  // Subtle spherical rim & glass sheen
  float fresnel = pow(1.0 - nz, 2.4);
  col += fresnel * uColHigh * (0.24 + uLevel * 0.22);

  // Subtle inner bottom depth so sphere stays volumetric
  float bottomShade = smoothstep(0.3, -0.95, sp.y) * (1.0 - cloudDensity) * 0.22;
  col *= 1.0 - bottomShade;

  // Audio-reactive luminous bloom in speak/listen states
  if (uState > 0.5) {
    float glowBoost = (0.06 + 0.18 * uLevel) * (0.6 + 0.4 * sin(t * 4.5));
    col += uColHigh * glowBoost * (0.4 + 0.6 * nz);
  }

  return vec4(clamp(col, 0.0, 1.0) * mask, mask);
}
`;

export const BLOOP_FRAG_WEBGL2 = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform float uTime;
uniform float uLevel;
uniform float uAvg;
uniform float uState;
uniform vec3  uColMain;
uniform vec3  uColLow;
uniform vec3  uColMid;
uniform vec3  uColHigh;
uniform float uWater;
uniform float uScale;

${BLOOP_FRAG_BODY}

void main() {
  fragColor = computeOrbBloop(
    vUv, uTime, uLevel, uAvg, uState,
    uColMain, uColLow, uColMid, uColHigh, uWater, uScale
  );
}`;

export const BLOOP_THREE_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export const BLOOP_THREE_FRAG = `
precision highp float;
varying vec2 vUv;

uniform float uTime;
uniform float uLevel;
uniform float uAvg;
uniform float uState;
uniform vec3  uColMain;
uniform vec3  uColLow;
uniform vec3  uColMid;
uniform vec3  uColHigh;
uniform float uWater;
uniform float uScale;
uniform float uOpacity;

${BLOOP_FRAG_BODY}

void main() {
  vec4 c = computeOrbBloop(
    vUv, uTime, uLevel, uAvg, uState,
    uColMain, uColLow, uColMid, uColHigh, uWater, uScale
  );
  if (c.a * uOpacity < 0.005) discard;
  gl_FragColor = vec4(c.rgb, c.a * uOpacity);
}`;

export function deriveOrbPalette(hex: string): {
  main: [number, number, number];
  low: [number, number, number];
  mid: [number, number, number];
  high: [number, number, number];
} {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16) || 0x38bdf8;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return {
    main: [r * 0.92, Math.min(1, g * 0.95), Math.min(1, b * 1.02)],
    low: [r * 0.25, g * 0.34, Math.min(1, b * 0.78 + 0.12)],
    mid: [Math.min(1, r * 0.75 + 0.06), Math.min(1, g * 0.88 + 0.08), Math.min(1, b * 1.0 + 0.06)],
    high: [Math.min(1, r * 0.65 + 0.45), Math.min(1, g * 0.78 + 0.42), Math.min(1, b * 0.75 + 0.45)],
  };
}
