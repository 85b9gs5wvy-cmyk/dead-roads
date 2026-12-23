// CityScatter.js – v2.7.2: the collapsed-city layer of a Random world's new city (Classic worlds never build it).
// WorldGen.planScatter decides everything from the seed (what, where, which way, how big, how tilted); this file only draws
// it: ONE InstancedMesh per kind × material, shared materials, distance-culled per instance (Culling.cullInstanced), and on
// Low / Ultra Low every other foliage / clutter item is skipped.
//   reused models   rusted_car, pickup_truck, police_car, stylized_sedan1 / car2 / microbus4, dumpster, street_barricade,
//                   sofa_90deg_brown, chair_1, supply_crate (baked with Districts.bakeModel)
//   new low-poly    trees (living / dead / fallen), bushes, grass and weeds (crossed quads), rubble, barrels, tyres, trash
//                   bags, shopping carts, luggage, camp kit (bedroll, cooler, tarp, fire pit), blood stains – all built here
//                   from boxes / cylinders / icosahedra, no textures
// Burned-out cars are the same instances tinted near-black (instanceColor). Cars, dumpsters, barricades and the larger
// trees get box colliders (tag 'cityscatter'); foliage, clutter and stains are walk-through.
import * as THREE from 'three';
import { bakeModel } from './Districts.js';
import { packInstances, cullInstanced } from './Culling.js';

export const CAR_MODELS = ['rusted_car', 'pickup_truck', 'stylized_sedan1', 'stylized_car2', 'stylized_microbus4', 'police_car'];
const MODEL_KINDS = { dumpster: 'dumpster', barricade: 'street_barricade', sofa: 'sofa_90deg_brown', chair: 'chair_1', crate: 'supply_crate' };
const CULL = { grass: 70, weed: 60, blood: 60, rubble: 90, trash: 90, tire: 90, luggage: 80, cart: 100, barrel: 100, crate: 100, chair: 90, sofa: 110, bedroll: 90, cooler: 80, tarp: 120, campfire: 110, bush: 150 };
const FOLIAGE = new Set(['grass', 'weed', 'bush', 'rubble', 'trash', 'tire', 'luggage', 'barrel']);   // v2.7.4: trees left out – they carry colliders, so thinning them made cover differ by quality

let M = null;
const mats = () => (M ??= {
  bark: new THREE.MeshStandardMaterial({ color: 0x4a3b2c, roughness: 1 }), dead: new THREE.MeshStandardMaterial({ color: 0x6b6258, roughness: 1 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x3f5a2a, roughness: 0.95, flatShading: true }), leaf2: new THREE.MeshStandardMaterial({ color: 0x4d6230, roughness: 0.95, flatShading: true }),
  grass: new THREE.MeshStandardMaterial({ color: 0x6d7a3a, roughness: 1, side: THREE.DoubleSide }), weed: new THREE.MeshStandardMaterial({ color: 0x5b6b2e, roughness: 1, side: THREE.DoubleSide }),
  stone: new THREE.MeshStandardMaterial({ color: 0x77716a, roughness: 1, flatShading: true }), rust: new THREE.MeshStandardMaterial({ color: 0x7a3f22, roughness: 0.8, metalness: 0.3 }),
  black: new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.9 }), metal: new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.5, metalness: 0.6 }),
  fabric: new THREE.MeshStandardMaterial({ color: 0x4f5a3c, roughness: 1 }), tarp: new THREE.MeshStandardMaterial({ color: 0x3d5a7a, roughness: 0.9, side: THREE.DoubleSide }),
  cooler: new THREE.MeshStandardMaterial({ color: 0x2f5e8c, roughness: 0.6 }), white: new THREE.MeshStandardMaterial({ color: 0xd8d8d0, roughness: 0.7 }),
  luggage: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), char: new THREE.MeshStandardMaterial({ color: 0x1c1814, roughness: 1 }),
  blood: new THREE.MeshStandardMaterial({ color: 0x3a0606, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }),
});
/** a part list → [{ geo, mat }] merged per material */
function parts(list) {
  const by = new Map();
  for (const [mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0] of list) {
    const g = geo.clone(); g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
    (by.get(mat) ?? by.set(mat, []).get(mat)).push(g);
  }
  return [...by].map(([mat, gs]) => ({ geo: gs.length === 1 ? gs[0] : merge(gs), mat }));
}
function merge(gs) {   // non-indexed position + normal merge (enough for these flat-shaded props)
  const ni = gs.map((g) => (g.index ? g.toNonIndexed() : g)), n = ni.reduce((a, g) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const g of ni) { if (!g.attributes.normal) g.computeVertexNormals(); pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); return out;
}
function builders() {
  const m = mats(), B = (w, h, d) => new THREE.BoxGeometry(w, h, d), C = (a, b, h, s = 6) => new THREE.CylinderGeometry(a, b, h, s), I = (r) => new THREE.IcosahedronGeometry(r, 0);
  const quad = (w, h) => new THREE.PlaneGeometry(w, h);
  return {
    tree: parts([[m.bark, C(0.13, 0.2, 3.2), 0, 1.6, 0], [m.leaf, I(1.7), 0, 3.9, 0], [m.leaf2, I(1.25), 0.5, 5.0, 0.3]]),
    deadtree: parts([[m.dead, C(0.1, 0.17, 3.8), 0, 1.9, 0], [m.dead, C(0.04, 0.07, 1.6), 0.45, 3.2, 0, 0, 0, -0.9], [m.dead, C(0.04, 0.06, 1.3), -0.4, 2.8, 0.2, 0.3, 0, 0.8], [m.dead, C(0.03, 0.05, 1.1), 0, 3.6, -0.4, -0.8, 0, 0]]),
    fallen: parts([[m.bark, C(0.18, 0.26, 7), 0, 0.26, 0, 0, 0, Math.PI / 2], [m.leaf, I(1.3), 3.9, 0.9, 0], [m.dead, C(0.05, 0.08, 1.2), -2, 0.6, 0.4, 0.7, 0, 0]]),
    bush: parts([[m.leaf2, I(0.8), 0, 0.45, 0], [m.leaf, I(0.55), 0.45, 0.4, 0.2]]),
    grass: parts([[m.grass, quad(1.3, 0.75), 0, 0.37, 0], [m.grass, quad(1.3, 0.75), 0, 0.37, 0, 0, Math.PI / 2, 0]]),
    weed: parts([[m.weed, quad(0.7, 0.5), 0, 0.25, 0], [m.weed, quad(0.7, 0.5), 0, 0.25, 0, 0, Math.PI / 2, 0]]),
    rubble: parts([[m.stone, B(0.7, 0.35, 0.5), 0, 0.17, 0, 0, 0.4, 0.1], [m.stone, B(0.45, 0.3, 0.4), 0.5, 0.15, 0.3], [m.stone, B(0.35, 0.25, 0.3), -0.4, 0.12, -0.2, 0.2, 0.9, 0]]),
    barrel: parts([[m.rust, C(0.3, 0.3, 0.9, 10), 0, 0.45, 0]]),
    tire: parts([[m.black, new THREE.TorusGeometry(0.32, 0.12, 6, 10), 0, 0.12, 0, Math.PI / 2, 0, 0]]),
    trash: parts([[m.black, I(0.36), 0, 0.26, 0], [m.black, I(0.28), 0.45, 0.2, 0.15]]),
    cart: parts([[m.metal, B(0.9, 0.5, 0.55), 0, 0.85, 0], [m.metal, B(0.06, 0.6, 0.06), -0.45, 0.4, 0.22], [m.metal, B(0.06, 0.6, 0.06), -0.45, 0.4, -0.22], [m.metal, B(0.06, 0.6, 0.06), 0.4, 0.4, 0.22], [m.metal, B(0.06, 0.6, 0.06), 0.4, 0.4, -0.22], [m.black, B(0.12, 0.12, 0.12), -0.45, 0.06, 0.22], [m.black, B(0.12, 0.12, 0.12), 0.4, 0.06, -0.22]]),
    luggage: parts([[m.luggage, B(0.55, 0.36, 0.22), 0, 0.18, 0], [m.black, B(0.2, 0.04, 0.04), 0, 0.4, 0]]),
    bedroll: parts([[m.fabric, B(1.9, 0.12, 0.7), 0, 0.06, 0], [m.fabric, C(0.18, 0.18, 0.7, 8), -0.85, 0.18, 0, Math.PI / 2, 0, 0]]),
    cooler: parts([[m.cooler, B(0.62, 0.38, 0.4), 0, 0.19, 0], [m.white, B(0.64, 0.06, 0.42), 0, 0.41, 0]]),
    tarp: parts([[m.tarp, B(3, 0.03, 2.4), 0, 1.05, 0, 0.32, 0, 0], [m.bark, C(0.04, 0.04, 1.7), -1.4, 0.85, 1.05], [m.bark, C(0.04, 0.04, 1.7), 1.4, 0.85, 1.05]]),
    campfire: parts([[m.char, C(0.65, 0.65, 0.04, 12), 0, 0.02, 0], ...[0, 1, 2, 3, 4, 5, 6].map((i) => [m.stone, B(0.26, 0.2, 0.22), Math.cos(i * 0.9) * 0.75, 0.1, Math.sin(i * 0.9) * 0.75, 0, i * 0.9, 0]), [m.bark, C(0.06, 0.06, 0.9), 0, 0.12, 0, 0, 0.5, Math.PI / 2], [m.bark, C(0.06, 0.06, 0.9), 0, 0.15, 0, 0, -0.6, Math.PI / 2]]),
    blood: parts([[m.blood, new THREE.CircleGeometry(0.9, 10), 0, 0.035, 0, -Math.PI / 2, 0, 0], [m.blood, new THREE.CircleGeometry(0.4, 8), 0.9, 0.036, 0.3, -Math.PI / 2, 0, 0]]),
  };
}
const LUGGAGE = [[0.55, 0.32, 0.22], [0.2, 0.28, 0.45], [0.6, 0.5, 0.3], [0.3, 0.3, 0.32]];

export class CityScatter {
  /** @param {object} o { scene, loader, heightAt, controller, quality, plan (WorldGen plan) } */
  constructor(o) { Object.assign(this, o); this.meshes = []; this.group = new THREE.Group(); this.group.name = 'CityScatter_NoCol'; this.counts = {}; }

  async build() {
    const low = this.quality?.post === false;                  // Low / Ultra Low: every other foliage / clutter item
    // v2.7.3: Ultra Low (the phone default) keeps a third of the grass / weeds (the most numerous kinds) and culls the
    // small stuff 25 % sooner; cars and trees are never thinned or culled closer
    const ultra = low && (this.quality?.grass ?? Infinity) <= 1800; this.cullK = low ? 0.75 : 1;
    const items = this.plan.scatter.filter((o, i) => !(low && FOLIAGE.has(o.k) && (ultra && (o.k === 'grass' || o.k === 'weed') ? i % 3 : i % 2)));
    const by = new Map(); for (const o of items) (by.get(o.k) ?? by.set(o.k, []).get(o.k)).push(o);
    const B = builders();
    const load = async (n) => { try { return bakeModel((await this.loader.load(`./models/${n}.glb`)).scene); } catch (e) { console.warn(`CityScatter: ${n} missing – skipped`, e); return null; } };
    const cols = new THREE.Group(); cols.name = 'CityScatterCols';
    const colMat = new THREE.MeshBasicMaterial(); colMat.visible = false;
    const addCol = (x, y, z, w, h, d, ry) => { const c = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), colMat); c.position.set(x, y + h / 2, z); c.rotation.y = ry; c.visible = false; cols.add(c); };
    // cars: one set per model; a burned-out one is the same instance tinted near-black
    const cars = by.get('car') ?? [];
    for (let mi = 0; mi < CAR_MODELS.length; mi++) {
      const list = cars.filter((o) => o.v % 100 === mi); if (!list.length) continue;
      const pr = await load(CAR_MODELS[mi]); if (!pr) continue;
      const bb = { min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } };
      for (const p of pr) { p.geo.computeBoundingBox(); const b = p.geo.boundingBox; for (const k of ['x', 'y', 'z']) { bb.min[k] = Math.min(bb.min[k], b.min[k]); bb.max[k] = Math.max(bb.max[k], b.max[k]); } }
      const longX = bb.max.x - bb.min.x > bb.max.z - bb.min.z, turn = longX ? Math.PI / 2 : 0;   // the plan's yaw is along the car's length
      const L = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z), W = Math.min(bb.max.x - bb.min.x, bb.max.z - bb.min.z), H = bb.max.y - bb.min.y;
      this.#instance(`car_${CAR_MODELS[mi]}`, pr, list.map((o) => ({ ...o, ry: o.ry + turn })), (o, i, im) => { if (o.v >= 100) im.setColorAt(i, new THREE.Color(0.18, 0.16, 0.15)); }, Infinity);
      for (const o of list) addCol(o.x, this.heightAt(o.x, o.z), o.z, longX ? L : W, H, longX ? W : L, o.ry + turn);
    }
    // reused props
    for (const [k, model] of Object.entries(MODEL_KINDS)) {
      const list = by.get(k); if (!list?.length) continue;
      const pr = await load(model); if (!pr) continue;
      this.#instance(k, pr, list, null, CULL[k] ?? 120);
      if (k === 'dumpster' || k === 'barricade') for (const o of list) addCol(o.x, this.heightAt(o.x, o.z), o.z, k === 'dumpster' ? 1.9 : 2.2, k === 'dumpster' ? 1.3 : 1.0, k === 'dumpster' ? 1.2 : 0.4, o.ry);
    }
    // low-poly kit
    for (const [k, pr] of Object.entries(B)) {
      const list = by.get(k); if (!list?.length) continue;
      this.#instance(k, pr, list, k === 'luggage' ? (o, i, im) => im.setColorAt(i, new THREE.Color().setHSL((o.x * 7.31 + o.z * 3.17) % 1, 0.35, 0.3)) : null, CULL[k] ?? Infinity);
      if (k === 'tree' || k === 'fallen') for (const o of list) if (o.s >= 1 || k === 'fallen') addCol(o.x, this.heightAt(o.x, o.z), o.z, k === 'fallen' ? 7 * o.s : 0.4, k === 'fallen' ? 0.5 : 3, 0.4, o.ry);
    }
    this.scene.add(this.group); cols.updateMatrixWorld(true);
    this.controller?.addColliders?.(cols, 'cityscatter'); this.cols = cols;
    return this;
  }

  /** one InstancedMesh per part; tilt t leans / topples the item about its own x axis, s scales it */
  #instance(kind, prts, list, tint, far) {
    const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const { geo, mat } of prts) {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((o, i) => {
        const y = this.heightAt(o.x, o.z) + (o.t > 1 ? 0.25 : 0);
        e.set(o.t, o.ry, 0, 'YXZ'); q.setFromEuler(e); v.set(o.x, y, o.z); sc.set(o.s, o.s, o.s);
        im.setMatrixAt(i, new THREE.Matrix4().compose(v, q, sc)); tint?.(o, i, im);
      });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.name = `CityScatter_${kind}_NoCol`; im.castShadow = false; im.receiveShadow = true; im.userData.far = far;
      packInstances(im); this.group.add(im); this.meshes.push(im);
    }
    this.counts[kind] = (this.counts[kind] ?? 0) + list.length;
  }

  /** per-instance distance cull: grass / stains close, clutter mid, trees and cars out to the view distance */
  cull(px, pz, view) { for (const im of this.meshes) { const f = im.userData.far; cullInstanced(im, px, pz, Math.min(view, f === Infinity ? f : f * (this.cullK ?? 1))); } }
}
