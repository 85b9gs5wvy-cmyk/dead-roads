// DHProps.js – v2.5f Step 4: the few staged Dead Harvest prop builders the game uses at runtime (staging/dead-harvest/
// props-buildings.js is staging-only and never shipped). Same part lists – sawhorse (_addSawhorse) and the service pole
// (story POLES, l.57586) – merged into ONE geometry per material, then drawn as ONE InstancedMesh per material for every
// placement in the county (packInstances / cullInstanced: same distance rule as the town props). Colours are Dead
// Harvest's linear hex values (see MANIFEST.md).
import * as THREE from 'three';
import { packInstances } from './Culling.js';

const LIN = (hex) => new THREE.Color().setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, THREE.LinearSRGBColorSpace);
export const DH_PROP_MATS = {
  hazard: { hex: 0xd8b02a, rough: 0.7, metal: 0 }, wood: { hex: 0x5a3e28, rough: 0.7, metal: 0 },
  pole: { hex: 0x5b4630, rough: 1, metal: 0 }, porcelain: { hex: 0xd8d4c8, rough: 0.5, metal: 0 }, steel: { hex: 0x6e7378, rough: 0.6, metal: 0.4 },
};
/** staged builders (verbatim part lists): ['box', w, h, d, x, y, z, rx, ry, rz] / ['cyl', rT, rB, h, seg, x, y, z, rx, ry, rz] */
export function sawhorseParts() {
  const legs = [];
  for (const sx of [-0.68, 0.68]) for (const sz of [-0.18, 0.18]) legs.push(['box', 0.07, 0.82, 0.07, sx, 0.4, sz, sz > 0 ? -0.22 : 0.22, 0, 0]);
  return { hazard: [['box', 1.65, 0.26, 0.09, 0, 0.74, 0]], wood: legs };
}
export function servicePoleParts() {
  return {
    pole: [['cyl', 0.15, 0.2, 9.6, 10, 0, 4.8, 0], ['box', 2.6, 0.14, 0.14, 0, 9.0, 0]],
    porcelain: [-0.9, 0, 0.9].map((x) => ['cyl', 0.05, 0.07, 0.24, 8, x, 9.18, 0]),
    steel: [['cyl', 0.34, 0.34, 0.9, 14, 0.5, 8.0, 0], ['cyl', 0.08, 0.08, 0.5, 8, 0.5, 8.62, 0], ['box', 0.2, 0.62, 0.46, 0.27, 1.7, 0], ['box', 0.03, 0.58, 0.44, 0.39, 1.7, -0.01]],
  };
}
function partGeo(p) {
  let g, x, y, z, rx = 0, ry = 0, rz = 0;
  if (p[0] === 'box') { g = new THREE.BoxGeometry(p[1], p[2], p[3]); [x, y, z, rx = 0, ry = 0, rz = 0] = p.slice(4); }
  else { g = new THREE.CylinderGeometry(p[1], p[2], p[3], p[4]); [x, y, z, rx = 0, ry = 0, rz = 0] = p.slice(5); }
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
  return g.index ? g.toNonIndexed() : g;
}
function merge(geos) {
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3); let o = 0;
  for (const g of geos) { P.set(g.attributes.position.array, o); N.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  out.computeBoundingSphere(); return out;
}
const _mats = {};
function mat(key) { const M = DH_PROP_MATS[key]; return (_mats[key] ??= Object.assign(new THREE.MeshStandardMaterial({ roughness: M.rough, metalness: M.metal, name: `DH_${key}` }), { color: LIN(M.hex) })); }

/**
 * One InstancedMesh per material for every placement of a builder: placements [{ x, y, z, ry }].
 * Returns { group, meshes } – each mesh carries a cull pack (cullInstanced).
 */
export function instanceProps(parts, placements, name, { castShadow = false } = {}) {
  const group = new THREE.Group(); group.name = `${name}_NoCol`; const meshes = [];
  if (!placements.length) return { group, meshes };
  for (const [key, list] of Object.entries(parts)) {
    const im = new THREE.InstancedMesh(merge(list.map(partGeo)), mat(key), placements.length);
    placements.forEach((p, i) => im.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.ry ?? 0), new THREE.Vector3(1, 1, 1))));
    im.instanceMatrix.needsUpdate = true; im.castShadow = castShadow; im.receiveShadow = true; im.name = `${name}_${key}_NoCol`;
    packInstances(im); group.add(im); meshes.push(im);
  }
  return { group, meshes };
}
