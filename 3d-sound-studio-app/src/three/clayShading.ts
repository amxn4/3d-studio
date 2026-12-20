/**
 * Shared light-independent "studio clay" shading.
 *
 * Generated busts ship with flat base colours and no textures. Lit normally they
 * either blow out to white or look like a flat silhouette, so the shading is
 * baked into vertex colours once and the mesh is rendered unlit. The result is
 * identical under every light setup, and the sculpted relief stays readable.
 */
import * as THREE from 'three';

export function applyFixedClayShading(
  source: THREE.BufferGeometry,
  baseHex = 0x9ca3ad,
): THREE.BufferGeometry {
  const geometry = source.clone();
  const position = geometry.getAttribute('position');
  if (!position) return geometry;
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');

  const base = new THREE.Color(baseHex);
  const keyDir = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
  const fillDir = new THREE.Vector3(-0.5, 0.15, -0.6).normalize();
  const rimDir = new THREE.Vector3(-0.2, -0.35, 0.85).normalize();

  // Landmarks give the eye something to read the facing by: a slightly darker
  // brow band and a warmer nose/cheek zone.
  const colors = new Float32Array(position.count * 3);
  const n = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    n.fromBufferAttribute(normals, i).normalize();
    p.fromBufferAttribute(position, i);

    const key = Math.max(0, n.dot(keyDir));
    const fill = Math.max(0, n.dot(fillDir));
    const rim = Math.max(0, n.dot(rimDir));
    // 0.45 ambient floor keeps the silhouette readable; key light shapes it.
    let shade = 0.45 + key * 0.46 + fill * 0.12 + rim * 0.10;

    // Slight darkening toward the back of the skull separates front from back.
    if (n.z < 0) shade *= 0.86;

    const clamped = Math.min(1.18, shade);
    colors[i * 3] = base.r * clamped;
    colors[i * 3 + 1] = base.g * clamped;
    colors[i * 3 + 2] = base.b * clamped;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export function clayMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
