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
import { STREET } from './WorldGen.js';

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
    tree: parts([[m.bark, C(0.13, 0.2, 3.2), 0, 1.6, 0], [m.leaf, I(1.7), 0, 3.9, 0], [m.leaf2, I(1.25), 0.5, 5.0, 0.3]]),   // v2.7.2 shape (tests count 'tree')
    // v2.9.7: three better-built shapes, picked by the plan's variant: a round broadleaf, a pine and a tall narrow poplar
    tree0: parts([[m.bark, C(0.14, 0.22, 3.4, 7), 0, 1.7, 0], [m.leaf, new THREE.IcosahedronGeometry(1.75, 1), 0, 4.1, 0], [m.leaf2, new THREE.IcosahedronGeometry(1.3, 1), 0.85, 4.7, 0.4], [m.leaf2, new THREE.IcosahedronGeometry(1.2, 1), -0.8, 4.5, -0.45], [m.leaf, new THREE.IcosahedronGeometry(1.1, 1), 0.1, 5.4, -0.2]]),
    tree1: parts([[m.bark, C(0.12, 0.2, 2.2, 7), 0, 1.1, 0], [m.leaf, new THREE.ConeGeometry(1.9, 2.6, 9), 0, 2.9, 0], [m.leaf2, new THREE.ConeGeometry(1.5, 2.3, 9), 0, 4.2, 0], [m.leaf, new THREE.ConeGeometry(1.05, 2.0, 9), 0, 5.4, 0], [m.leaf2, new THREE.ConeGeometry(0.6, 1.5, 8), 0, 6.4, 0]]),
    tree2: parts([[m.bark, C(0.1, 0.17, 3.6, 7), 0, 1.8, 0], [m.leaf2, new THREE.IcosahedronGeometry(1.0, 1), 0, 3.6, 0, 0, 0, 0], [m.leaf, new THREE.IcosahedronGeometry(0.95, 1), 0.1, 4.8, 0.05], [m.leaf2, new THREE.IcosahedronGeometry(0.75, 1), -0.05, 5.9, 0]]),
    deadtree: parts([[m.dead, C(0.1, 0.17, 3.8), 0, 1.9, 0], [m.dead, C(0.04, 0.07, 1.6), 0.45, 3.2, 0, 0, 0, -0.9], [m.dead, C(0.04, 0.06, 1.3), -0.4, 2.8, 0.2, 0.3, 0, 0.8], [m.dead, C(0.03, 0.05, 1.1), 0, 3.6, -0.4, -0.8, 0, 0]]),
    fallen: parts([[m.bark, C(0.18, 0.26, 7), 0, 0.26, 0, 0, 0, Math.PI / 2], [m.leaf, I(1.3), 3.9, 0.9, 0], [m.dead, C(0.05, 0.08, 1.2), -2, 0.6, 0.4, 0.7, 0, 0]]),
    bush: parts([[m.leaf2, I(0.8), 0, 0.45, 0], [m.leaf, I(0.55), 0.45, 0.4, 0.2]]),
    // v3.0.4 story set-pieces: an army tent, a sandbag run, a body bag
    tent: parts([[m.tent ??= new THREE.MeshStandardMaterial({ color: 0x4f5a3a, roughness: 0.95 }), new THREE.ConeGeometry(2.4, 2.3, 4), 0, 1.15, 0], [m.tent, B(3.3, 0.06, 3.3), 0, 0.03, 0]]),
    sandbag: parts([[m.sand ??= new THREE.MeshStandardMaterial({ color: 0x8c7a56, roughness: 1 }), B(2.3, 0.38, 0.62), 0, 0.19, 0], [m.sand, B(2.1, 0.36, 0.58), 0.08, 0.56, 0], [m.sand, B(1.8, 0.32, 0.54), -0.05, 0.9, 0]]),
    bodybag: parts([[m.bag ??= new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.55 }), C(0.26, 0.24, 1.85, 8), 0, 0.2, 0, 0, 0, Math.PI / 2], [m.bag, I(0.24), 0.95, 0.22, 0]]),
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
    // low-poly kit (v2.9.7: living trees drawn as one of three shapes by their plan variant – all counted as 'tree')
    for (const v of [0, 1, 2]) { const list = (by.get('tree') ?? []).filter((o) => (o.v ?? 0) % 3 === v); if (list.length) this.#instance('tree', B[`tree${v}`], list, null, CULL.tree ?? Infinity); }
    for (const [k, pr] of Object.entries(B)) {
      if (/^tree/.test(k)) { if (k === 'tree') for (const o of by.get('tree') ?? []) if (o.s >= 1) addCol(o.x, this.heightAt(o.x, o.z), o.z, 0.4, 3, 0.4, o.ry); continue; }
      const list = by.get(k); if (!list?.length) continue;
      this.#instance(k, pr, list, k === 'luggage' ? (o, i, im) => im.setColorAt(i, new THREE.Color().setHSL((o.x * 7.31 + o.z * 3.17) % 1, 0.35, 0.3)) : null, CULL[k] ?? Infinity);
      if (k === 'tree' || k === 'fallen') for (const o of list) if (o.s >= 1 || k === 'fallen') addCol(o.x, this.heightAt(o.x, o.z), o.z, k === 'fallen' ? 7 * o.s : 0.4, k === 'fallen' ? 0.5 : 3, 0.4, o.ry);
    }
    this.#paving();   // v2.9.7
    this.#paint();    // v3.0.4
    this.scene.add(this.group); cols.updateMatrixWorld(true);
    this.controller?.addColliders?.(cols, 'cityscatter'); this.cols = cols;
    return this;
  }

  /** one InstancedMesh per part; tilt t leans / topples the item about its own x axis, s scales it */
  #instance(kind, prts, list, tint, far) {
    const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    // v2.9.7: sit every item ON the ground: the lowest corner of the whole item's box (after its tilt and scale) touches the
    // lowest ground under its footprint – tipped props no longer float or sink, and nothing hovers on a slope
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const { geo } of prts) { geo.computeBoundingBox(); const bb = geo.boundingBox; ['x', 'y', 'z'].forEach((k, j) => { mn[j] = Math.min(mn[j], bb.min[k]); mx[j] = Math.max(mx[j], bb.max[k]); }); }
    const corners = []; for (const X of [mn[0], mx[0]]) for (const Y of [mn[1], mx[1]]) for (const Z of [mn[2], mx[2]]) corners.push([X, Y, Z]);
    const turn = (c, o) => {   // scale, then the 'YXZ' tilt (x) and yaw (y) the instance gets
      const x = c[0] * o.s, y = c[1] * o.s * (o.h ?? 1), z = c[2] * o.s, ct = Math.cos(o.t), st = Math.sin(o.t), cy = Math.cos(o.ry), sy = Math.sin(o.ry);
      const y1 = y * ct - z * st, z1 = y * st + z * ct; return [x * cy + z1 * sy, y1, -x * sy + z1 * cy];
    };
    const flat = /^(grass|weed|blood)$/.test(kind);
    const seat = list.map((o) => {
      if (flat) return this.heightAt(o.x, o.z);
      let low = Infinity, ground = Infinity; for (const c of corners) { const w = turn(c, o); low = Math.min(low, w[1]); ground = Math.min(ground, this.heightAt(o.x + w[0], o.z + w[2])); }
      const g0 = this.heightAt(o.x, o.z); ground = Math.max(ground, g0 - 0.6);   // a steep bank: sink a little, never far
      return ground - low - (kind === 'tree' || kind === 'deadtree' ? 0.08 : 0.02);
    });
    for (const { geo, mat } of prts) {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((o, i) => {
        const y = seat[i];
        e.set(o.t, o.ry, 0, 'YXZ'); q.setFromEuler(e); v.set(o.x, y, o.z); sc.set(o.s, o.s * (o.h ?? 1), o.s);
        im.setMatrixAt(i, new THREE.Matrix4().compose(v, q, sc)); tint?.(o, i, im);
      });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.name = `CityScatter_${kind}_NoCol`; im.castShadow = false; im.receiveShadow = true; im.userData.far = far;
      packInstances(im); this.group.add(im); this.meshes.push(im);
    }
    this.counts[kind] = (this.counts[kind] ?? 0) + list.length;
  }

  /** v3.0.4: messages sprayed on the streets (plan.story.paint) – every message is one row of a shared canvas texture,
   *  every quad lies flat on the road reading along it – ONE mesh, one draw call, whatever the count */
  #paint() {
    const list = this.plan.story?.paint ?? []; if (!list.length || typeof document === 'undefined') return;
    const rowH = 96, W = 1024, cv = document.createElement('canvas'); cv.width = W; cv.height = rowH * list.length;
    const g = cv.getContext?.('2d'); if (!g) return;
    g.clearRect(0, 0, W, cv.height); g.textAlign = 'center'; g.textBaseline = 'middle';
    list.forEach((m, i) => {
      g.font = `900 ${Math.min(78, Math.floor(1700 / Math.max(8, m.text.length)))}px Impact, "Arial Black", sans-serif`;
      g.fillStyle = m.col ?? '#e8e2d0'; g.globalAlpha = 0.9; g.fillText(m.text, W / 2, i * rowH + rowH / 2);
      g.globalAlpha = 0.35; for (let k = 0; k < 40; k++) g.fillRect(W / 2 + (Math.random() - 0.5) * 900, i * rowH + rowH / 2 + 26 + Math.random() * 14, 2, 4 + Math.random() * 14);   // drips
    });
    g.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const pos = [], uv = [], n = list.length;
    list.forEach((m, i) => {
      const w = m.w ?? 6, h = w * rowH / W * 1.6, c = Math.cos(m.ry), sn = Math.sin(m.ry);
      // reading along the road: the text's x axis is the road direction (ry), its y axis points across it
      const corner = (u, v) => { const x = m.x + sn * u + c * v, z = m.z + c * u - sn * v; return [x, this.heightAt(x, z) + 0.07, z]; };
      const P = [corner(-w / 2, -h / 2), corner(w / 2, -h / 2), corner(w / 2, h / 2), corner(-w / 2, h / 2)];
      const v0 = 1 - (i + 1) / n, v1 = 1 - i / n, T = [[0, v0], [1, v0], [1, v1], [0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...P[k]); uv.push(...T[k]); }
    });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals?.();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide }));
    mesh.name = 'StreetPaint_NoCol'; mesh.renderOrder = 2; mesh.receiveShadow = true; this.group.add(mesh); this.paint = mesh; this.counts.paint = n;
  }

  /** v2.9.7: sidewalks along both sides of every city street, a walkway from each building's door to its sidewalk, the
   *  small parking lots (with stalls and a driveway) and the painted kerb bays – ONE mesh (vertex colours), one draw call */
  #paving() {
    const plan = this.plan, P = plan.paving ?? { bays: [], lots: [] }, RS = STREET.half + STREET.shoulder;
    const streets = plan.roads.filter((r) => r.city || r.id === 'nc_link');
    const segD = (a, b, x, z) => { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); };
    const roadD = (x, z, skip) => { let d = Infinity; for (const r of plan.roads) { if (r === skip) continue; for (let i = 1; i < r.pts.length; i++) d = Math.min(d, segD(r.pts[i - 1], r.pts[i], x, z)); } return d; };
    const inside = (x, z) => (plan.rects ?? []).some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) || (plan.station && x > plan.station.rect.x0 && x < plan.station.rect.x1 && z > plan.station.rect.z0 && z < plan.station.rect.z1);
    const pos = [], col = [], CON = [0.56, 0.55, 0.52], WALK = [0.5, 0.48, 0.45], ASP = [0.16, 0.16, 0.17], PAINT = [0.78, 0.76, 0.68];
    const quad = (pts, c, lift) => {   // pts: 4 [x, z] corners in order
      const y = pts.map(([x, z]) => this.heightAt(x, z) + lift);
      for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(pts[k][0], y[k], pts[k][1]); col.push(...c); }
    };
    const strip = (a, b, w, c, lift, ok = () => true, step = 2) => {   // a straight strip a → b, width w, cut where ok() fails
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) return; const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, nx = -uz * w / 2, nz = ux * w / 2;
      for (let t = 0; t < L - 1e-3; t += step) {
        const t1 = Math.min(L, t + step), x0 = a[0] + ux * t, z0 = a[1] + uz * t, x1 = a[0] + ux * t1, z1 = a[1] + uz * t1;
        if (!ok((x0 + x1) / 2, (z0 + z1) / 2)) continue;
        quad([[x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]], c, lift);
      }
    };
    // sidewalks: 1.8 m wide just past the shoulder, both sides, broken at junctions and building plots
    for (const r of streets) for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L, off = RS + 1.1;
      for (const sd of [-1, 1]) strip([a[0] + nx * off * sd, a[1] + nz * off * sd], [b[0] + nx * off * sd, b[1] + nz * off * sd], 1.8, CON, 0.06,
        (x, z) => roadD(x, z, r) > RS + 1.2 && !inside(x, z));
    }
    // walkways: each building's door path, from the front step out to the sidewalk
    for (const [a, b] of plan.doorPaths ?? []) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L; let end = 0;
      for (let t = 0; t <= L; t += 0.5) { if (roadD(a[0] + ux * t, a[1] + uz * t) < RS + 2.0) break; end = t; }
      if (end > 0.6) strip([a[0] - ux * 0.3, a[1] - uz * 0.3], [a[0] + ux * (end + 0.2), a[1] + uz * (end + 0.2)], 1.4, WALK, 0.055, () => true, 1);
    }
    // parking lots: asphalt pad, two rows of stalls, a driveway to the street
    for (const L of P.lots) {
      const cs = Math.cos(L.ry), sn = Math.sin(L.ry), at = (u, w) => [L.x + sn * u + cs * w, L.z + cs * u - sn * w];
      quad([at(-L.w / 2, -L.d / 2), at(L.w / 2, -L.d / 2), at(L.w / 2, L.d / 2), at(-L.w / 2, L.d / 2)], ASP, 0.05);
      for (const u of [-5.6, -2.8, 0, 2.8, 5.6]) for (const [w0, w1] of [[-5, -0.6], [0.6, 5]]) strip(at(u, w0), at(u, w1), 0.12, PAINT, 0.07, () => true, 5);
      // driveway: from the lot's street-side edge straight to the nearest street
      let best = null; for (const r of streets) for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((L.x - a[0]) * dx + (L.z - a[1]) * dz) / L2)), px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(px - L.x, pz - L.z); if (!best || d < best.d) best = { d, px, pz }; }
      if (best && best.d < 40) { const ux = (best.px - L.x) / best.d, uz = (best.pz - L.z) / best.d, s0 = Math.min(L.w, L.d) / 2 - 0.5;
        strip([L.x + ux * s0, L.z + uz * s0], [best.px - ux * (STREET.half - 0.3), best.pz - uz * (STREET.half - 0.3)], 4, ASP, 0.052, (x, z) => !inside(x, z)); }
    }
    // kerb bays: the two end marks of each parked car's bay
    for (const B of P.bays) { const cs = Math.cos(B.ry), sn = Math.sin(B.ry), at = (u, w) => [B.x + sn * u + cs * w, B.z + cs * u - sn * w]; for (const u of [-3, 3]) strip(at(u, -1.2), at(u, 1.2), 0.12, PAINT, 0.03, () => true, 3); }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    m.name = 'CityPaving_NoCol'; m.receiveShadow = true; m.renderOrder = 1; this.group.add(m); this.paving = m;
    this.counts.paving = pos.length / 18;
  }

  /** per-instance distance cull: grass / stains close, clutter mid, trees and cars out to the view distance */
  cull(px, pz, view) { for (const im of this.meshes) { const f = im.userData.far; cullInstanced(im, px, pz, Math.min(view, f === Infinity ? f : f * (this.cullK ?? 1))); } }
}
