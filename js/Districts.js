// Districts.js – v2.1 Stage D: the 3x central city. CityLayout.districtLots() lines the new streets with buildings; the
// enterable ones stream through LandmarkLoader like every other outer landmark. This module draws the rest:
//   · filler buildings (storefront, office / apartment towers, suburban houses, two-storey houses, warehouses) – each
//     model is baked ONCE into one merged geometry per material, then drawn as InstancedMesh: a whole district of
//     storefronts is 2–3 draw calls, and no copy costs extra geometry memory. Copies past the view distance are culled
//     (packInstances / cullInstanced, with the near-only shadow twin on Low / Medium).
//   · one invisible box collider per building (player, vehicles, zombies, bullets)
//   · the West Rail Yard spur, boxcars and container stacks; the river docks (quay, pier, barge, crane)
//   · Westfield Park's trees and benches; street lamps along the new city streets; a few street crates (saved by key)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CITY from './CityLayout.js';
import { packInstances, cullInstanced, makeShadowTwin } from './Culling.js';
import { rng } from './ProceduralTextures.js';
import { riverWaterY } from './Environment.js';

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const M = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, sy, sz));
const C3 = (h) => new THREE.Color(h);
const BRICK = [[1, 1, 1], [0.8, 0.62, 0.55], [0.72, 0.72, 0.74], [1.05, 0.86, 0.7], [0.6, 0.5, 0.46], [0.9, 0.95, 1.0]];
const AWN = [[0.55, 0.12, 0.1], [0.14, 0.3, 0.2], [0.18, 0.24, 0.42], [0.6, 0.5, 0.2], [0.35, 0.32, 0.3], [0.48, 0.2, 0.3]];
const SIDING = [[0.78, 0.86, 0.95], [0.95, 0.9, 0.72], [0.86, 0.95, 0.84], [1.0, 0.84, 0.8], [0.9, 0.9, 0.92], [0.84, 0.88, 1.0]];

/** non-indexed Float32 copy of a mesh geometry (handles index, interleaved and quantized attributes) */
function flatten(geo, keep) {
  const idx = geo.index, n = idx ? idx.count : geo.attributes.position.count, out = new THREE.BufferGeometry();
  for (const k of keep) {
    const a = geo.attributes[k]; if (!a) continue;
    const size = k === 'color' ? 3 : a.itemSize, arr = new Float32Array(n * size);
    for (let i = 0; i < n; i++) {
      const v = idx ? idx.getX(i) : i;
      arr[i * size] = a.getX(v); if (size > 1) arr[i * size + 1] = a.getY(v); if (size > 2) arr[i * size + 2] = a.getZ(v);
    }
    out.setAttribute(k, new THREE.BufferAttribute(arr, size));
  }
  return out;
}

/** bake a loaded model into [{ geo, mat }] – one merged geometry per material, model space (root at the origin) */
export function bakeModel(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), groups = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || Array.isArray(o.material) || !o.material) return;
    for (let p = o; p; p = p.parent) if (/^Col_/i.test(p.name ?? '') || p.visible === false) return;
    const mat = o.material, vc = !!mat.vertexColors;
    const g = flatten(o.geometry, vc ? ['position', 'normal', 'uv', 'color'] : ['position', 'normal', 'uv']);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const n = g.attributes.position.count;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (vc && !g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    if (!groups.has(mat)) groups.set(mat, []);
    groups.get(mat).push(g);
  });
  const out = [];
  for (const [mat, geos] of groups) {
    const g = geos.length === 1 ? geos[0] : mergeGeometries(geos);
    if (!g) continue;
    if (geos.length > 1) geos.forEach((x) => x.dispose());
    g.computeBoundingSphere(); out.push({ geo: g, mat });
  }
  return out;
}

function painted(parts) {
  const geos = parts.map(([g, c]) => {
    g = g.index ? g.toNonIndexed() : g; if (g.attributes.uv) g.deleteAttribute('uv');
    const n = g.attributes.position.count, col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  });
  const g = mergeGeometries(geos); g.computeVertexNormals(); return g;
}

export class Districts {
  /** @param {object} o { scene, loader, heightAt, addCollider(mesh), shadows, shadowSplit, shadowNear } */
  constructor(o) {
    Object.assign(this, { shadowSplit: false, shadowNear: 25 }, o);
    this.cullables = []; this.colliders = []; this.crates = []; this.lamps = []; this.lampHeads = []; this.drawn = 0;   // v2.5e lampHeads: bulb spots for GridVisuals
    this.lots = CITY.districtLots().filter((l) => !l.enter);
    this.swap = new Map();   // v2.9.9: swap-in building id → [{ im, i }] – its shell copies in the instanced meshes
  }

  async build() {
    const byModel = new Map();
    for (const l of this.lots) { if (!byModel.has(l.model)) byModel.set(l.model, []); byModel.get(l.model).push(l); }
    for (const [model, lots] of byModel) {
      let sc; try { sc = (await this.loader.load(`./models/${model}.glb`)).scene; } catch { continue; }
      const parts = bakeModel(sc), mats = lots.map((l) => M(l.x, this.heightAt(l.x, l.z) - 0.02, l.z, l.ry));
      for (const { geo, mat } of parts) {
        const im = new THREE.InstancedMesh(geo, mat, lots.length); mats.forEach((m, i) => im.setMatrixAt(i, m));
        const tint = model === 'storefront' ? (mat.name === 'Brick' ? BRICK : mat.name === 'Awning' ? AWN : null) : /suburban|house_2/.test(model) && /siding|wall|paint/i.test(mat.name) ? SIDING : null;
        if (tint) lots.forEach((l, i) => im.setColorAt(i, new THREE.Color(...tint[l.tint % tint.length])));
        im.name = `District_${model}_NoCol`; im.castShadow = !!this.shadows || this.shadowSplit; im.receiveShadow = true;
        this.#addCullable(im);
        lots.forEach((l, i) => { if (l.swapId) (this.swap.get(l.swapId) ?? this.swap.set(l.swapId, []).get(l.swapId)).push({ im, i }); });
      }
      for (const l of lots) {   // one solid box per building (the awning / porch in front stays walkable)
        if (l.swapId) continue;   // v2.9.9: a swap-in building's footprint is LandmarkLoader's proxy box (or the real model)
        const F = CITY.FOOT[l.model], z1 = Math.min(F.z1, 0.3), w = F.x1 - F.x0, d = z1 - F.z0;
        const cx = (F.x0 + F.x1) / 2, cz = (F.z0 + z1) / 2, c = Math.cos(l.ry), s = Math.sin(l.ry);
        this.#col(l.x + cx * c + cz * s, this.heightAt(l.x, l.z) + F.h / 2, l.z - cx * s + cz * c, w, F.h, d, l.ry);
      }
    }
    this.#railYard(); this.#docks(); this.#park(); this.#lamps();
    await this.#streetCrates();
    return this;
  }

  /** v2.9.9: hide (or bring back) one swap-in building's instanced shell while its full model is loaded. The copy's
   *  matrix is collapsed in place, so the next cull pass – and its shadow / window-glow twins, which share it – drop it */
  hideSwap(id, hidden) {
    for (const { im, i } of this.swap.get(id) ?? []) {
      const pack = im.userData.cull; if (!pack?.mats[i]) continue;
      const keep = (pack.keep ??= new Map());
      const e = pack.mats[i].elements;   // zero scale, same place (w stays 1): the copy draws nothing
      if (hidden) { if (!keep.has(i)) keep.set(i, Array.from(e)); for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[k] = 0; }
      else if (keep.has(i)) { const o = keep.get(i); for (let k = 0; k < 16; k++) e[k] = o[k]; keep.delete(i); }
    }
    this.cullDirty = true;
  }
  #addCullable(im) {
    packInstances(im); this.scene.add(im); this.cullables.push(im);
    if (this.shadowSplit && im.castShadow) { const tw = makeShadowTwin(im); if (tw) this.scene.add(tw); }
  }
  #col(x, y, z, w, h, d, ry = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial()); m.visible = false; m.name = 'DistrictCollider';
    m.position.set(x, y, z); m.rotation.y = ry; this.scene.add(m); m.updateMatrixWorld(true); this.addCollider?.(m); this.colliders.push(m); return m;
  }
  #inst(geo, mat, list, name, colors = null) {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((m, i) => im.setMatrixAt(i, m));
    if (colors) colors.forEach((c, i) => im.setColorAt(i, c));
    im.name = `${name}_NoCol`; im.castShadow = !!this.shadows || this.shadowSplit; im.receiveShadow = true; this.#addCullable(im); return im;
  }

  // ------------------------------------------------------------------------------------- the West Rail Yard
  #railYard() {
    const R = CITY.RAIL_W, r = rng(5101);
    const steel = new THREE.MeshStandardMaterial({ color: 0x6a6460, roughness: 0.55, metalness: 0.7 }), cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.35 });
    const len = R.x1 - R.x0, cx = (R.x0 + R.x1) / 2;
    this.#inst(new THREE.BoxGeometry(len, 0.25, 3.4), new THREE.MeshStandardMaterial({ color: 0x6e6a62, roughness: 1 }), [M(cx, 0.1, R.z)], 'RailBedW');
    const ties = []; for (let x = R.x0 + 0.4; x < R.x1; x += 0.65) ties.push(M(x, 0.27, R.z, 0, 0.24, 0.14, 2.6));
    this.#inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x3e3226, roughness: 0.95 }), ties, 'RailTiesW');
    this.#inst(new THREE.BoxGeometry(len, 0.14, 0.08), steel, [-0.72, 0.72].map((dz) => M(cx, 0.41, R.z + dz)), 'RailsW');
    const stopMat = new THREE.MeshStandardMaterial({ color: 0xb2382a, roughness: 0.6 });
    this.#inst(new THREE.BoxGeometry(0.6, 1.2, 3.0), stopMat, [M(R.x0 + 0.3, 0.9, R.z), M(R.x1 - 0.3, 0.9, R.z)], 'BufferStopW');
    this.#col(R.x0 + 0.3, 0.9, R.z, 0.6, 1.2, 3.0); this.#col(R.x1 - 0.3, 0.9, R.z, 0.6, 1.2, 3.0);
    const box = painted([[new THREE.BoxGeometry(13, 3.0, 2.9).translate(0, 2.7, 0), C3(0x6a4a2e)], [new THREE.BoxGeometry(13.2, 0.15, 3.0).translate(0, 4.25, 0), C3(0x4a4440)],
      [new THREE.BoxGeometry(2.6, 2.6, 0.06).translate(0, 2.5, 1.48), C3(0x4c3420)], ...[-4.6, 4.6].map((x) => [new THREE.BoxGeometry(2.4, 0.8, 2.4).translate(x, 0.8, 0), C3(0x222222)])]);
    const cars = [];
    for (const x of [-250, -236, -205, -150, -136, -96, -60, -46]) { cars.push(M(x, 0.4, R.z)); this.#col(x, 2.4, R.z, 13, 4.4, 3.0); }
    this.#inst(box, cm, cars, 'BoxcarW');
    // container stacks between Yard Road West and the spur (1–3 high), solid
    const cont = painted([[new THREE.BoxGeometry(6.06, 2.59, 2.44).translate(0, 1.295, 0), C3(0xffffff)], ...Array.from({ length: 10 }, (_, k) => [new THREE.BoxGeometry(0.06, 2.4, 2.46).translate(-2.7 + k * 0.6, 1.3, 0), C3(0xdddddd)])]);
    const hues = [0x2f6d8a, 0xa23b28, 0x3e6b3a, 0xc08a2a, 0x6b6e72, 0x7a2e5a], list = [], cols = [];
    for (let x = -266; x < -16; x += 9) {
      if (Math.abs(x + 180) < 10 || r() < 0.3) continue;
      const z = -263.2, n = 1 + Math.floor(r() * 3);
      for (let k = 0; k < n; k++) { list.push(M(x, k * 2.6, z, (r() - 0.5) * 0.04)); cols.push(new THREE.Color(hues[Math.floor(r() * hues.length)])); }
      this.#col(x, n * 1.3, z, 6.2, n * 2.6, 2.6);
    }
    this.#inst(cont, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 }), list, 'ContainersW', cols);
  }

  // ------------------------------------------------------------------------------------- the docks on the Bramble
  #docks() {
    const Q = CITY.QUAY, P = CITY.PIER;
    const concrete = new THREE.MeshStandardMaterial({ color: 0x8a867e, roughness: 0.95 }), wood = new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 0.9 });
    const deep = 7.5;
    this.#inst(new THREE.BoxGeometry(Q.x1 - Q.x0, deep + 0.15, Q.z1 - Q.z0), concrete, [M((Q.x0 + Q.x1) / 2, 0.15 - (deep + 0.15) / 2, (Q.z0 + Q.z1) / 2)], 'Quay');
    this.#inst(new THREE.BoxGeometry(P.x1 - P.x0, 0.22, P.z1 - P.z0), wood, [M((P.x0 + P.x1) / 2, 0.04, (P.z0 + P.z1) / 2)], 'PierDeck');
    const posts = []; for (let x = P.x0 + 1; x <= P.x1; x += 3) for (const z of [P.z0 + 0.3, P.z1 - 0.3]) posts.push(M(x, -3.4, z, 0, 0.35, 7, 0.35));
    this.#inst(new THREE.BoxGeometry(1, 1, 1), wood, posts, 'PierPosts');
    // safety rails along the quay's river edge (outside the pier) and both pier sides
    const rails = [[Q.x1 - 0.2, (Q.z0 + P.z0) / 2, 0.25, P.z0 - Q.z0], [Q.x1 - 0.2, (P.z1 + Q.z1) / 2, 0.25, Q.z1 - P.z1], [(P.x0 + P.x1) / 2, P.z0 + 0.1, P.x1 - P.x0, 0.2], [(P.x0 + P.x1) / 2, P.z1 - 0.1, P.x1 - P.x0, 0.2], [P.x1 - 0.1, (P.z0 + P.z1) / 2, 0.2, P.z1 - P.z0]];
    const rm = new THREE.MeshStandardMaterial({ color: 0xc79a2a, roughness: 0.6, metalness: 0.5 }), rl = [];
    for (const [x, z, w, d] of rails) { rl.push(M(x, 0.65, z, 0, w, 0.1, d)); this.#col(x, 0.7, z, Math.max(w, 0.3), 1.2, Math.max(d, 0.3)); }
    this.#inst(new THREE.BoxGeometry(1, 1, 1), rm, rl, 'QuayRail');
    // bollards, a moored barge with two containers, a dock crane over the quay
    this.#inst(new THREE.CylinderGeometry(0.22, 0.28, 0.7, 10), new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.5, metalness: 0.6 }), [Q.z0 + 1, Q.z1 - 1].map((z) => M(Q.x1 - 0.9, 0.5, z)), 'Bollard');
    const bx = CITY.riverX(-254) + 2, hull = painted([[new THREE.BoxGeometry(5.4, 1.6, 18).translate(0, 0, 0), C3(0x3a3f44)], [new THREE.BoxGeometry(5.6, 0.2, 18.2).translate(0, 0.85, 0), C3(0x6a2a22)]]);
    const cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.35 });
    const wy = riverWaterY(-254);
    this.#inst(hull, cm, [M(bx, wy + 0.3, -254)], 'Barge'); this.#col(bx, wy + 0.6, -254, 5.6, 2.2, 18.2);
    const cont = painted([[new THREE.BoxGeometry(2.44, 2.59, 6.06).translate(0, 1.295, 0), C3(0x2f6d8a)]]), cont2 = painted([[new THREE.BoxGeometry(2.44, 2.59, 6.06).translate(0, 1.295, 0), C3(0xa23b28)]]);
    this.#inst(cont, cm, [M(bx, wy + 1.15, -258)], 'BargeBox'); this.#inst(cont2, cm, [M(bx, wy + 1.15, -250)], 'BargeBox2');
    const yel = new THREE.MeshStandardMaterial({ color: 0xc79a2a, roughness: 0.6, metalness: 0.5 }), legs = [];
    for (const [x, z] of [[Q.x0 + 4, Q.z0 + 1], [Q.x0 + 4, Q.z1 - 1], [Q.x0 + 14, Q.z0 + 1], [Q.x0 + 14, Q.z1 - 1]]) { legs.push(M(x, 6, z, 0, 0.5, 12, 0.5)); this.#col(x, 6, z, 0.6, 12, 0.6); }
    legs.push(M(Q.x0 + 9, 12.3, Q.z0 + 1, 0, 11, 0.7, 0.7), M(Q.x0 + 9, 12.3, Q.z1 - 1, 0, 11, 0.7, 0.7), M(Q.x0 + 16, 12.9, (Q.z0 + Q.z1) / 2, 0, 24, 0.8, 1.2));
    this.#inst(new THREE.BoxGeometry(1, 1, 1), yel, legs, 'DockCrane');
  }

  // ------------------------------------------------------------------------------------- Westfield Park
  #park() {
    const Pk = CITY.CITY_DISTRICTS.find((d) => d.id === 'park'); if (!Pk) return;
    const r = rng(5201), trees = [], benches = [];
    for (let i = 0; i < 140 && trees.length < 34; i++) {
      const x = Pk.x0 + 4 + r() * (Pk.x1 - Pk.x0 - 8), z = Pk.z0 + 4 + r() * (Pk.z1 - Pk.z0 - 8);
      const q = CITY.roadQuery(x, z); if (q && q.d < q.road.half + q.road.shoulder + 3) continue;
      if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 7)) continue;
      trees.push({ x, z, s: 0.8 + r() * 0.5 });
    }
    const tree = painted([[new THREE.CylinderGeometry(0.18, 0.28, 3.2, 7).translate(0, 1.6, 0), C3(0x4a3826)], [new THREE.IcosahedronGeometry(2.4, 0).translate(0, 4.6, 0), C3(0x3d5a2c)], [new THREE.IcosahedronGeometry(1.7, 0).translate(0.9, 5.8, 0.4), C3(0x4a6a32)]]);
    this.#inst(tree, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), trees.map((t) => M(t.x, this.heightAt(t.x, t.z) - 0.1, t.z, t.x * 3.1, t.s, t.s, t.s)), 'ParkTree');
    for (const t of trees) this.#col(t.x, this.heightAt(t.x, t.z) + 1.5, t.z, 0.5 * t.s, 3, 0.5 * t.s);
    for (const [x, z, ry] of [[-152, -20, 0], [-160, 30, Math.PI / 2], [-146, 48, 0], [-168, -6, Math.PI]]) { benches.push(M(x, this.heightAt(x, z), z, ry)); this.#col(x, this.heightAt(x, z) + 0.45, z, 1.8, 0.9, 0.6, ry); }
    const bench = painted([[new THREE.BoxGeometry(1.8, 0.08, 0.45).translate(0, 0.45, 0), C3(0x7a5a38)], [new THREE.BoxGeometry(1.8, 0.4, 0.06).translate(0, 0.72, -0.2), C3(0x7a5a38)], ...[-0.75, 0.75].map((x) => [new THREE.BoxGeometry(0.08, 0.45, 0.45).translate(x, 0.22, 0), C3(0x2a2a2a)])]);
    this.#inst(bench, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), benches, 'ParkBench');
  }

  // ------------------------------------------------------------------------------------- street lamps
  #lamps() {
    const geo = painted([[new THREE.CylinderGeometry(0.07, 0.11, 5.2, 8).translate(0, 2.6, 0), C3(0x262626)], [new THREE.BoxGeometry(1.2, 0.08, 0.08).translate(0.55, 5.15, 0), C3(0x262626)],
      [new THREE.CylinderGeometry(0.22, 0.3, 0.22, 8).translate(1.1, 5.0, 0), C3(0xf1dfa8)]]);
    const list = [];
    for (const road of CITY.ROADS.filter((q) => q.city)) {
      const S = road.samples;
      for (let i = 4; i < S.length - 4; i += 14) {
        const [x, z] = S[i], a = S[i + 1], tx = a[0] - x, tz = a[1] - z, l = Math.hypot(tx, tz) || 1;
        for (const sd of [-1, 1]) {
          if ((((i - 4) / 14) + (sd > 0 ? 1 : 0)) % 2) continue;   // staggered: one side, then the other
          const o = sd * (road.half + road.shoulder - 0.5), lx = x + tz / l * o, lz = z - tx / l * o;
          if (CITY.districtLots().some((L) => CITY.inLot(L, lx, lz, 0.8))) continue;
          const q = CITY.roadQuery(lx, lz); if (q && q.road !== road && q.d < q.road.half + 1) continue;
          const ry = Math.atan2(-tz, tx) + (sd < 0 ? Math.PI : 0);
          list.push(M(lx, this.heightAt(lx, lz), lz, ry));
          this.lampHeads.push({ x: lx + 1.1 * Math.cos(ry), y: this.heightAt(lx, lz) + 4.88, z: lz - 1.1 * Math.sin(ry) });   // v2.5e
          this.#col(lx, this.heightAt(lx, lz) + 1.5, lz, 0.3, 3, 0.3);
          this.lamps.push(new THREE.Vector3(lx, this.heightAt(lx, lz) + 5, lz));
        }
      }
    }
    this.#inst(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), list, 'DistrictLamp');
  }

  // ------------------------------------------------------------------------------------- loot on the streets
  async #streetCrates() {
    const spots = [
      ['dtw', -122, 76, 'food'], ['dtw', -176, 146, 'materials'], ['med', 140, 134, 'meds'], ['med', 160, 216, 'meds'], ['eside', 96, 0, 'food'],
      ['wf', -150, -126, 'food'], ['wf', -232, -138, 'materials'], ['ng', -170, 306, 'food'], ['rw', -120, -258, 'materials'], ['rw', -230, -246, 'fuel'], ['dock', 206, -236, 'fuel'],
    ];
    for (const [i, [d, x0, z0, bias]] of spots.entries()) {
      const [x, z] = this.#clear(x0, z0); if (x === null) continue;
      try {
        const c = await this.loader.load('./models/supply_crate.glb'); c.scene.position.set(x, this.heightAt(x, z), z); c.scene.rotation.y = i * 0.7;
        this.scene.add(c.scene); c.scene.updateMatrixWorld(true); this.addCollider?.(c.scene);
        this.crates.push({ key: `dist:${d}:${i}`, obj: c.scene, opts: { bias, premium: d === 'med' || d === 'dock', label: bias === 'meds' ? 'the pharmacy delivery' : undefined } });
      } catch { /* no crate model */ }
    }
  }
  /** nudge a spot until it is off the roads and out of every building */
  #clear(x, z) {
    for (let k = 0; k < 24; k++) {
      const a = k * 2.4, rr = k * 0.9, px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
      const q = CITY.roadQuery(px, pz);
      if ((!q || q.d > q.road.half + q.road.shoulder + 0.8) && !CITY.districtLots().some((L) => CITY.inLot(L, px, pz, 1.2)) && !CITY.inCity(px, pz, 1)) return [px, pz];
    }
    return [null, null];
  }

  /** distance-cull every instanced copy (main.js calls this with the view distance) */
  cull(px, pz, view) {
    let n = 0; for (const im of this.cullables) n += cullInstanced(im, px, pz, view + 30, this.shadowSplit ? this.shadowNear : 0);
    this.drawn = n; return n;
  }
}
