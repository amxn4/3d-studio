/**
 * Procedural 512x512 studio-lit character portrait generator (zero external URLs / zero 404s).
 * Produces crisp circular-ready avatar portraits with studio rim lighting matching each character's accent color.
 */

const avatarCache = new Map<string, string>();

interface PortraitSpec {
  skinBase: string;
  skinShadow: string;
  hairColor: string;
  hairHighlight: string;
  shirtColor: string;
  hairStyle: 'long' | 'short' | 'fade' | 'bob';
  glasses?: boolean;
}

const SPECS: PortraitSpec[] = [
  {
    // Sarah — warm studio vocals portrait
    skinBase: '#ecc0a4',
    skinShadow: '#c78c6d',
    hairColor: '#2d1b18',
    hairHighlight: '#5a3832',
    shirtColor: '#281d30',
    hairStyle: 'long',
  },
  {
    // Alex — modern producer / synth portrait
    skinBase: '#e4b79b',
    skinShadow: '#bc8467',
    hairColor: '#231f20',
    hairHighlight: '#4a4345',
    shirtColor: '#1b2838',
    hairStyle: 'short',
  },
  {
    // Liam — deep voice / narrator portrait
    skinBase: '#9d6b4f',
    skinShadow: '#6d442f',
    hairColor: '#161417',
    hairHighlight: '#35313a',
    shirtColor: '#1d2432',
    hairStyle: 'fade',
  },
  {
    // Elena — spatial sound designer portrait
    skinBase: '#f0cbb1',
    skinShadow: '#ca987b',
    hairColor: '#48281d',
    hairHighlight: '#7a4635',
    shirtColor: '#172a2c',
    hairStyle: 'bob',
    glasses: true,
  },
];

export function generateCharacterPortraitUrl(
  seed: number,
  accentColor: string,
  customKey?: string,
): string {
  const cacheKey = `${customKey ?? seed}-${accentColor}`;
  const cached = avatarCache.get(cacheKey);
  if (cached) return cached;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const spec = SPECS[Math.abs(seed) % SPECS.length];
  const cx = size / 2;
  const cy = size / 2;

  // Deep studio backdrop with subtle rim-light halo in character accent color
  const bg = ctx.createRadialGradient(cx, cy * 0.85, 24, cx, cy, size * 0.56);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(0.65, '#0f1622');
  bg.addColorStop(1, '#080c12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Colored studio backlight behind head
  ctx.save();
  ctx.globalAlpha = 0.34;
  const rimGlow = ctx.createRadialGradient(cx + 38, cy - 30, 10, cx, cy, 240);
  rimGlow.addColorStop(0, accentColor);
  rimGlow.addColorStop(0.65, accentColor);
  rimGlow.addColorStop(1, 'transparent');
  ctx.fillStyle = rimGlow;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Back hair layer for long / bob styles
  if (spec.hairStyle === 'long' || spec.hairStyle === 'bob') {
    ctx.fillStyle = spec.hairColor;
    ctx.beginPath();
    if (spec.hairStyle === 'long') {
      ctx.ellipse(cx, 275, 118, 175, 0, 0, Math.PI * 2);
    } else {
      ctx.ellipse(cx, 232, 114, 128, 0, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // Shoulders & studio collar
  const shirtGrad = ctx.createLinearGradient(cx, 330, cx, 512);
  shirtGrad.addColorStop(0, spec.shirtColor);
  shirtGrad.addColorStop(1, '#0a0e14');
  ctx.fillStyle = shirtGrad;
  ctx.beginPath();
  ctx.moveTo(68, 512);
  ctx.quadraticCurveTo(96, 360, 198, 344);
  ctx.lineTo(314, 344);
  ctx.quadraticCurveTo(416, 360, 444, 512);
  ctx.closePath();
  ctx.fill();

  // Neck shadow & volume
  const neckGrad = ctx.createLinearGradient(cx, 290, cx, 385);
  neckGrad.addColorStop(0, spec.skinShadow);
  neckGrad.addColorStop(1, spec.skinBase);
  ctx.fillStyle = neckGrad;
  ctx.beginPath();
  ctx.roundRect(cx - 38, 290, 76, 86, 32);
  ctx.fill();

  // Ears
  ctx.fillStyle = spec.skinShadow;
  ctx.beginPath();
  ctx.ellipse(cx - 88, 236, 16, 28, -0.1, 0, Math.PI * 2);
  ctx.ellipse(cx + 88, 236, 16, 28, 0.1, 0, Math.PI * 2);
  ctx.fill();

  // Head / Face contour with soft 3D key-light shading
  const faceGrad = ctx.createRadialGradient(cx - 24, 200, 18, cx, 232, 128);
  faceGrad.addColorStop(0, spec.skinBase);
  faceGrad.addColorStop(0.72, spec.skinBase);
  faceGrad.addColorStop(1, spec.skinShadow);
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.moveTo(cx - 84, 205);
  ctx.bezierCurveTo(cx - 88, 120, cx + 88, 120, cx + 84, 205);
  ctx.bezierCurveTo(cx + 84, 288, cx + 44, 328, cx, 330);
  ctx.bezierCurveTo(cx - 44, 328, cx - 84, 288, cx - 84, 205);
  ctx.closePath();
  ctx.fill();

  // Cheek subtle warmth
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = '#e06b6b';
  ctx.beginPath();
  ctx.ellipse(cx - 44, 252, 22, 13, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + 44, 252, 22, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Eyebrows
  ctx.strokeStyle = spec.hairColor;
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 56, 200);
  ctx.quadraticCurveTo(cx - 36, 191, cx - 16, 198);
  ctx.moveTo(cx + 16, 198);
  ctx.quadraticCurveTo(cx + 36, 191, cx + 56, 200);
  ctx.stroke();

  // Eyes
  [-1, 1].forEach((dir) => {
    const ex = cx + dir * 34;
    const ey = 222;
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(ex, ey, 14, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#263242';
    ctx.beginPath();
    ctx.arc(ex, ey, 6.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#090d14';
    ctx.beginPath();
    ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Specular eye catchlight
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 2.3, ey - 2.2, 2, 0, Math.PI * 2);
    ctx.fill();
  });

  // Optional studio glasses
  if (spec.glasses) {
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.roundRect(cx - 58, 208, 46, 28, 8);
    ctx.roundRect(cx + 12, 208, 46, 28, 8);
    ctx.moveTo(cx - 12, 220);
    ctx.lineTo(cx + 12, 220);
    ctx.stroke();
  }

  // Soft nose bridge & tip shadow
  ctx.strokeStyle = spec.skinShadow;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(cx + 1, 218);
  ctx.quadraticCurveTo(cx + 6, 248, cx - 2, 258);
  ctx.quadraticCurveTo(cx + 6, 263, cx + 10, 258);
  ctx.stroke();

  // Warm relaxed studio smile
  ctx.strokeStyle = '#9c524b';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(cx - 24, 284);
  ctx.quadraticCurveTo(cx, 297, cx + 24, 284);
  ctx.stroke();

  // Front hair cap & highlights
  const hairGrad = ctx.createLinearGradient(cx - 60, 95, cx + 70, 210);
  hairGrad.addColorStop(0, spec.hairHighlight);
  hairGrad.addColorStop(1, spec.hairColor);
  ctx.fillStyle = hairGrad;

  if (spec.hairStyle === 'long' || spec.hairStyle === 'bob') {
    ctx.beginPath();
    ctx.moveTo(cx - 94, 220);
    ctx.bezierCurveTo(cx - 102, 112, cx + 102, 112, cx + 94, 220);
    ctx.quadraticCurveTo(cx + 66, 154, cx + 10, 146);
    ctx.quadraticCurveTo(cx - 58, 158, cx - 94, 220);
    ctx.closePath();
    ctx.fill();
  } else if (spec.hairStyle === 'short') {
    ctx.beginPath();
    ctx.moveTo(cx - 86, 196);
    ctx.bezierCurveTo(cx - 92, 102, cx + 92, 98, cx + 86, 196);
    ctx.quadraticCurveTo(cx + 42, 146, cx - 10, 152);
    ctx.quadraticCurveTo(cx - 54, 156, cx - 86, 196);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.ellipse(cx, 152, 82, 44, 0, Math.PI, Math.PI * 2);
    ctx.fill();
  }

  // Subtle studio rim highlight along face & shoulders
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.48, -Math.PI * 0.35, Math.PI * 0.35);
  ctx.stroke();
  ctx.restore();

  const url = canvas.toDataURL('image/png');
  avatarCache.set(cacheKey, url);
  return url;
}
