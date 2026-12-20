// FarmYards.js – v2.5: working yards round the farm buildings and the Millbrook mill, so the streamed farmhouse_base.glb /
// red_barn.glb / mill_warehouse.glb stop standing alone in a mown pad.
//
//   paddock   a split-rail paddock (posts every 3 m, two rails, a 4 m gate gap) beside the barn – solid rails
//   hay       a hay yard: two rows of round bales and a 3-2-1 stack – solid
//   garden    a kitchen garden by the house: tilled rows with crop tufts – walkable
//   grain     (mill only) pallets of grain sacks along the warehouse yard – solid
//
// Everything is drawn from ONE shared geometry + material per kind for the whole map (InstancedMesh, ≈ 8 draw calls for all
// five sites), packed with Culling.packInstances() and redrawn by cullInstanced() so only copies within the view distance
// (capped at 240 m) are sent to the GPU – the same distance rules as the rest of the countryside.
//
// Placement: each sub-area tries a list of spots in the barn's / house's / warehouse's own frame and takes the first one
// that is off every road and farm track (clearOfRoads), clear of the buildings' footprints (+3 m), of the fields, of the
// POI light layer (hay, fence line, crates) and of the other sub-areas, and reasonably level. Every post / bale / pallet
// sits on the LOWEST ground under its footprint (slope grounding) and rails pitch with the slope between their posts.
//
// Art: FARM_ASSETS lists the reserved slots – a model path set here is placed in every matching slot (loaded once,
// cloned per site). v2.5b: the trough is the Dead Harvest barn-yard water trough (staging/dead-harvest, baked to
// models/water_trough.glb). Still missing (flagged, not invented): a silo – no source in Dead Roads or Dead Harvest –
// so that slot stays empty and no request is made. Fences and hay stay procedural (as everywhere else in the county).
//
// v2.5c Step 2 – homePlot(anchor, tier): the safehouse's garden plots (BaseUpgrades YARD.plots). The spot is picked once,
// at the tier-3 footprint (11 × 9 m), with the same #pick / #free rules as the farm yards, outside the walled yard, so the
// beds never move as the plot grows: tier 1 = 8 beds, 2 = 20, 3 = 30 + the water trough (models/water_trough.glb) and a
// reserved silo slot (FARM_ASSETS.silo is still null – flagged, nothing is requested).
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { clearOfRoads, offRoads } from './Environment.js';
import { packInstances, cullInstanced } from './Culling.js';

export const FARM_ASSETS = {
  silo: null,     // e.g. './models/grain_silo.glb'   – origin at the base centre, ~4 m across
  trough: './models/water_trough.glb',   // v2.5b: Dead Harvest barn trough – origin at the base centre, 2.6 m long along +X
};

const SITES = () => {
  const L = (id) => CITY.OUTER_LANDMARKS.find((l) => l.id === id);
  const out = [];
  for (const P of CITY.POIS.filter((p) => p.kind === 'farm')) {
    const barn = L(`${P.id}_barn`), house = L(`${P.id}_house`); if (!barn || !house) continue;
    out.push({ id: P.id, barn, house, cx: P.x, cz: P.z, avoid: [   // the POI light layer (POIs.js #farm)
      { x0: P.x - 10, x1: P.x - 1, z0: P.z + 32, z1: P.z + 38 }, { x0: P.x - 22, x1: P.x + 21, z0: P.z - 31.5, z1: P.z - 28.5 },
      { x0: P.x - 4, x1: P.x, z0: P.z + 28, z1: P.z + 32 }, { x0: P.x + 4, x1: P.x + 8, z0: P.z + 2, z1: P.z + 6 }] });
  }
  const fh = L('farmhouse'), rb = L('barn');
  if (fh && rb) out.push({ id: 'ridge', barn: rb, house: fh, cx: -49, cz: 497, avoid: [{ x0: -34, x1: -26, z0: 490, z1: 498 }] });   // the Jeep's spot
  const mill = L('mill'); if (mill) out.push({ id: 'mill', mill, cx: mill.x, cz: mill.z - 8, avoid: [] });
  return out;
};

export class FarmYards {
  /** @param {object} o { scene, heightAt, addCollider(obj, tag), shadows, loader } */
  constructor(o) {
    Object.assign(this, o);
    this.meshes = []; this.placed = []; this.slots = []; this.stats = {}; this.extras = [];
    const wood = new THREE.MeshStandardMaterial({ color: 0x76603f, roughness: 0.92 });
    this.kit = {
      post: [new THREE.BoxGeometry(0.14, 1.25, 0.14).translate(0, 0.62, 0), wood],
      rail: [new THREE.BoxGeometry(1, 0.1, 0.07), wood],
      bale: [(() => { const g = new THREE.CylinderGeometry(0.75, 0.75, 1.3, 14); g.rotateZ(Math.PI / 2); return g; })(), new THREE.MeshStandardMaterial({ color: 0xd2b066, roughness: 0.95 })],
      soil: [new THREE.BoxGeometry(1, 0.16, 0.7).translate(0, 0.06, 0), new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 })],
      crop: [new THREE.ConeGeometry(0.22, 0.5, 5).translate(0, 0.25, 0), new THREE.MeshStandardMaterial({ color: 0x5f7d34, roughness: 0.9, flatShading: true })],
      pallet: [new THREE.BoxGeometry(1.2, 0.14, 1.0).translate(0, 0.07, 0), new THREE.MeshStandardMaterial({ color: 0x8a6d47, roughness: 0.9 })],
      sack: [new THREE.BoxGeometry(0.55, 0.26, 0.85).translate(0, 0.13, 0), new THREE.MeshStandardMaterial({ color: 0xbfae86, roughness: 0.97 })],
    };
    this.lists = Object.fromEntries(Object.keys(this.kit).map((k) => [k, []]));
  }

  // ------------------------------------------------------------------------------------------------ helpers
  #frame(B) { const c = Math.cos(B.ry), s = Math.sin(B.ry); return (lx, lz) => ({ x: B.x + lx * c + lz * s, z: B.z - lx * s + lz * c }); }
  #inBody(B, x, z, m) {   // inside one of the building's local body boxes, grown by m
    const c = Math.cos(B.ry), s = Math.sin(B.ry), dx = x - B.x, dz = z - B.z, lx = dx * c - dz * s, lz = dx * s + dz * c;
    return (B.body ?? []).some((b) => lx > b.x0 - m && lx < b.x1 + m && lz > b.z0 - m && lz < b.z1 + m);
  }
  #low(x, z, r) { const h = this.heightAt; return Math.min(h(x, z), h(x + r, z), h(x - r, z), h(x, z + r), h(x, z - r)); }
  /** sample a w × d rectangle (centre cx, cz, yaw ry) – returns false when any sample is blocked */
  #free(site, cx, cz, ry, w, d, level) {
    const c = Math.cos(ry), s = Math.sin(ry), hs = [];
    const blds = [site.barn, site.house, site.mill].filter(Boolean);
    const allL = CITY.OUTER_LANDMARKS;
    for (let a = -0.5; a <= 0.5001; a += 0.25) for (let b = -0.5; b <= 0.5001; b += 0.25) {
      const lx = a * w, lz = b * d, x = cx + lx * c + lz * s, z = cz - lx * s + lz * c;
      if (!(site.home ? offRoads(x, z, 2.5) : clearOfRoads(x, z, 2.5))) return false;   // v2.5c: the home plot may sit in the safehouse's cleared ring
      if (blds.some((B) => this.#inBody(B, x, z, 3))) return false;
      if (allL.some((B) => Math.abs(B.x - x) < 40 && Math.abs(B.z - z) < 40 && this.#inBody(B, x, z, 2))) return false;
      if (CITY.FIELDS.some((f) => x > f.x0 - 2 && x < f.x1 + 2 && z > f.z0 - 2 && z < f.z1 + 2)) return false;
      if (site.avoid.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1)) return false;
      if (this.placed.some((r) => Math.hypot(r.x - x, r.z - z) < r.r)) return false;
      if (site.mill && !CITY.inMillbrook(x, z, -2)) return false;   // the mill yard stays on the level town shelf
      hs.push(this.heightAt(x, z));
    }
    return Math.max(...hs) - Math.min(...hs) <= level;
  }
  /** the first free spot for a w × d sub-area round `anchor`: candidates on a 3 m grid in the anchor's frame (both
   *  orientations) within `reach` m of its walls, nearest the site's level pad first, `prefer` (local [lx, lz]) breaking ties */
  #pick(site, anchor, w, d, level, { reach = 16, prefer = null } = {}) {
    const W = this.#frame(anchor), bx = anchor.body ?? [{ x0: -5, x1: 5, z0: -10, z1: 0 }];
    const X0 = Math.min(...bx.map((b) => b.x0)), X1 = Math.max(...bx.map((b) => b.x1)), Z0 = Math.min(...bx.map((b) => b.z0)), Z1 = Math.max(...bx.map((b) => b.z1));
    const cand = [];
    for (let lx = X0 - reach - w; lx <= X1 + reach + w; lx += 3) for (let lz = Z0 - reach - d; lz <= Z1 + reach + d; lz += 3) for (const dr of [0, Math.PI / 2]) {
      const hw = (dr ? d : w) / 2 + 3, hd = (dr ? w : d) / 2 + 3;   // half-extents in the anchor frame + the 3 m wall margin
      if (lx + hw > X0 && lx - hw < X1 && lz + hd > Z0 && lz - hd < Z1) continue;   // would touch the building
      const p = W(lx, lz);
      const score = Math.hypot(p.x - site.cx, p.z - site.cz) + (prefer ? 0.35 * Math.hypot(lx - prefer[0], lz - prefer[1]) : 0);
      cand.push({ lx, lz, dr, p, score });
    }
    cand.sort((a, b) => a.score - b.score);
    for (const c of cand.slice(0, 160)) {
      const ry = anchor.ry + c.dr;
      if (this.#free(site, c.p.x, c.p.z, ry, w, d, level)) { this.placed.push({ x: c.p.x, z: c.p.z, r: Math.hypot(w, d) / 2 + 1.5 }); return { x: c.p.x, z: c.p.z, ry }; }
    }
    return null;
  }
  #put(kind, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, pitch = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, pitch, 'YZX')), new THREE.Vector3(sx, sy, sz));
    this.lists[kind].push(m);
  }
  #box(cols, x, y, z, w, h, d, ry) {   // an invisible collider box
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial()); m.visible = false; m.name = 'FarmYardCol';
    m.position.set(x, y + h / 2, z); m.rotation.y = ry; cols.add(m);
  }

  // ------------------------------------------------------------------------------------------------ sub-areas
  #paddock(at, cols, W = 18, D = 12) {
    const c = Math.cos(at.ry), s = Math.sin(at.ry), P = (lx, lz) => ({ x: at.x + lx * c + lz * s, z: at.z - lx * s + lz * c });
    const corners = [[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]];
    for (let e = 0; e < 4; e++) {
      const [ax, az] = corners[e], [bx, bz] = corners[(e + 1) % 4], len = Math.hypot(bx - ax, bz - az), n = Math.round(len / 3);
      const gate = e === 2;   // the side away from the barn wall gets a 4 m gap in the middle
      let prev = null;
      for (let k = 0; k <= n; k++) {
        const t = k / n, lx = ax + (bx - ax) * t, lz = az + (bz - az) * t;
        const inGap = gate && Math.abs(t - 0.5) * len < 2.0;
        if (inGap) { prev = null; continue; }
        const p = P(lx, lz), y = this.#low(p.x, p.z, 0.2) - 0.05;
        this.#put('post', p.x, y, p.z, at.ry);
        if (prev) {
          const dx = p.x - prev.x, dz = p.z - prev.z, dy = y - prev.y, L = Math.hypot(dx, dz), ry = -Math.atan2(dz, dx), pitch = Math.atan2(dy, L);
          for (const hh of [0.45, 0.95]) this.#put('rail', (p.x + prev.x) / 2, (y + prev.y) / 2 + hh, (p.z + prev.z) / 2, ry, Math.hypot(L, dy) + 0.12, 1, 1, pitch);
          this.#box(cols, (p.x + prev.x) / 2, Math.min(y, prev.y), (p.z + prev.z) / 2, L, 1.2, 0.2, ry);
        }
        prev = { x: p.x, y, z: p.z };
      }
    }
  }
  #hay(at, cols) {
    const c = Math.cos(at.ry), s = Math.sin(at.ry), P = (lx, lz) => ({ x: at.x + lx * c + lz * s, z: at.z - lx * s + lz * c });
    const spots = [];
    // two rows of three, lying axis-to-the-row (local z) …
    for (let r = 0; r < 2; r++) for (let k = 0; k < 3; k++) spots.push([-3 + k * 1.6, -1.6 + r * 2.4, 0, true]);
    // … and a 3-2-1 stack, axis along local x so each upper bale rests in the hollow of the two below it:
    // centres 1.6 m apart, radius 0.75 → the next layer sits √(1.5² − 0.8²) = 1.27 m higher
    for (const [lz, lev] of [[-0.8, 0], [0.8, 0], [2.4, 0], [0, 1], [1.6, 1], [0.8, 2]]) spots.push([3.2, lz, lev, false]);
    const stackBase = Math.min(...[-0.8, 0.8, 2.4].map((lz) => { const q = P(3.2, lz); return this.#low(q.x, q.z, 0.65); }));
    for (const [lx, lz, lev, row] of spots) {
      const p = P(lx, lz), base = row ? this.#low(p.x, p.z, 0.65) : stackBase;
      this.#put('bale', p.x, base + 0.74 + lev * 1.27, p.z, row ? at.ry + Math.PI / 2 : at.ry);
    }
    const ctr = P(0, 0.4); this.#box(cols, ctr.x, this.#low(ctr.x, ctr.z, 3), ctr.z, 8.4, 1.5 + 2.4, 5.2, at.ry);
  }
  #garden(at) {
    const c = Math.cos(at.ry), s = Math.sin(at.ry), P = (lx, lz) => ({ x: at.x + lx * c + lz * s, z: at.z - lx * s + lz * c });
    for (let r = 0; r < 4; r++) {
      const lz = -2.4 + r * 1.6;
      for (let k = 0; k < 5; k++) {
        const lx = -3.6 + k * 1.8, p = P(lx, lz), y = this.#low(p.x, p.z, 0.5);
        this.#put('soil', p.x, y, p.z, at.ry, 1.8, 1, 1);
        for (const o of [-0.5, 0.1, 0.6]) { const q = P(lx + o, lz + ((k + r) % 2 ? 0.08 : -0.08)); this.#put('crop', q.x, this.#low(q.x, q.z, 0.15) + 0.12, q.z, (k * 1.3 + r) % 6.28, 1, 0.8 + ((k * 7 + r * 3) % 5) * 0.08, 1); }
      }
    }
  }
  #grain(at, cols) {
    const c = Math.cos(at.ry), s = Math.sin(at.ry), P = (lx, lz) => ({ x: at.x + lx * c + lz * s, z: at.z - lx * s + lz * c });
    for (let k = 0; k < 4; k++) {
      const p = P(-3.9 + k * 2.6, 0), y = this.#low(p.x, p.z, 0.7);
      this.#put('pallet', p.x, y, p.z, at.ry);
      const layers = 2 + (k % 2);
      for (let l = 0; l < layers; l++) for (const [ox, oz] of [[-0.29, 0], [0.29, 0]]) {
        const q = P(-3.9 + k * 2.6 + ox, oz + (l % 2 ? 0.04 : -0.04)); this.#put('sack', q.x, y + 0.14 + l * 0.26, q.z, at.ry + l * 0.07);
      }
      this.#box(cols, p.x, y, p.z, 1.3, 0.14 + layers * 0.26, 1.1, at.ry);
    }
  }

  // ------------------------------------------------------------------------------------------------ build / cull
  build() {
    const cols = new THREE.Group(); cols.name = 'FarmYardColliders';
    for (const site of SITES()) {
      const got = [];
      if (site.mill) {
        const M = site.mill;   // the mill faces −Z (ry = π): its yard runs along the long side walls
        const g = this.#pick(site, M, 11, 2.4, 0.5, { reach: 8 });
        if (g) { this.#grain(g, cols); got.push('grain'); }
        const sl = this.#pick(site, M, 5, 5, 0.6, { reach: 10 }); if (sl) this.slots.push({ site: site.id, kind: 'silo', ...sl });
      } else {
        const B = site.barn, H = site.house;
        // barn-local: body x −7…7, z −16…0 (front = +Z); paddock off a side wall, hay yard behind or beside
        // barn-local: body x −7…7, z −16…0 (front = +Z): the paddock off a side wall, the hay yard near the back
        const pd = this.#pick(site, B, 18, 12, 1.6, { prefer: [20, -8] });
        if (pd) { this.#paddock(pd, cols); got.push('paddock'); }
        const hy = this.#pick(site, B, 9, 6, 0.8, { prefer: [-14, -18] });
        if (hy) { this.#hay(hy, cols); got.push('hay'); }
        // house-local: body x −6…6, z −9…0 – the garden behind or beside it
        const gd = this.#pick(site, H, 10, 7, 0.7, { prefer: [0, -16] });
        if (gd) { this.#garden(gd); got.push('garden'); }
        const tr = this.#pick(site, B, 3, 1.5, 0.4, { reach: 6, prefer: [10, 2] }); if (tr) this.slots.push({ site: site.id, kind: 'trough', ...tr });
        const sl = this.#pick(site, B, 5, 5, 0.6, { reach: 8, prefer: [11, -14] }); if (sl) this.slots.push({ site: site.id, kind: 'silo', ...sl });
      }
      this.stats[site.id] = got;
    }
    for (const [kind, list] of Object.entries(this.lists)) {
      if (!list.length) continue;
      const [geo, mat] = this.kit[kind];
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m)); im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere?.();
      im.name = `FarmYard_${kind}_NoCol`; im.castShadow = !!this.shadows && kind !== 'soil' && kind !== 'crop'; im.receiveShadow = true;
      packInstances(im); this.scene.add(im); this.meshes.push(im);
    }
    if (cols.children.length) { this.scene.add(cols); cols.updateMatrixWorld(true); this.addCollider?.(cols, 'farmyards'); }
    this.#optionalModels();
    return this;
  }

  async #optionalModels() {   // only for slots whose model path has been set in FARM_ASSETS
    for (const [kind, url] of Object.entries(FARM_ASSETS)) {
      if (!url || !this.loader) continue;
      const slots = this.slots.filter((s) => s.kind === kind); if (!slots.length) continue;
      try {
        const inst = await this.loader.load(url);
        for (const s of slots) {
          const o = inst.scene.clone(true); o.position.set(s.x, this.#low(s.x, s.z, 1.5), s.z); o.rotation.y = s.ry; o.name = `FarmYard_${kind}_${s.site}`;
          this.scene.add(o); o.updateMatrixWorld(true); this.addCollider?.(o, `farmyard:${kind}:${s.site}`);
          this.extras.push(o);
        }
      } catch (e) { console.warn(`FarmYards: ${url} failed to load – slot left empty`, e); }
    }
  }

  // ------------------------------------------------------------------------------------------------ v2.5c: home plots
  /** anchor: { x, z, ry, body: [local boxes] } – the walled safehouse yard. Returns the plot spot (or null when none fits). */
  homePlot(anchor, tier) {
    if (this._plot === undefined) {
      const site = { id: 'home', home: true, house: anchor, cx: anchor.x, cz: anchor.z, avoid: this.plotAvoid ?? [] };
      this._plot = this.#pick(site, anchor, 11, 9, 0.7, { reach: 10, prefer: [0, -22] });
      if (this._plot) this.slots.push({ site: 'home', kind: 'silo', ...this.#plotLocal(4.4, 6.4) });   // reserved, see FARM_ASSETS.silo
    }
    const at = this._plot; if (!at) return null;
    if (this.plotGroup) { this.scene.remove(this.plotGroup); this.plotGroup.traverse((o) => { if (o.isInstancedMesh) o.dispose?.(); }); this.plotGroup = null; }
    tier = Math.max(0, Math.min(3, tier | 0)); this.plotTier = tier;
    if (!tier) return at;
    const [rows, cols] = [[0, 0], [2, 4], [4, 5], [6, 5]][tier];
    const soil = [], crop = [];
    const c = Math.cos(at.ry), s = Math.sin(at.ry), P = (lx, lz) => ({ x: at.x + lx * c + lz * s, z: at.z - lx * s + lz * c });
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      const lz = -3.75 + r * 1.5, lx = -3.8 + k * 1.9 + (cols === 4 ? 0.95 : 0), p = P(lx, lz), y = this.#low(p.x, p.z, 0.5);
      soil.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, y, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.ry), new THREE.Vector3(1.7, 1, 1)));
      for (const o of [-0.5, 0.1, 0.6]) {
        const q = P(lx + o, lz + ((k + r) % 2 ? 0.08 : -0.08));
        crop.push(new THREE.Matrix4().compose(new THREE.Vector3(q.x, this.#low(q.x, q.z, 0.15) + 0.12, q.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (k * 1.3 + r) % 6.28), new THREE.Vector3(1, 0.8 + ((k * 7 + r * 3) % 5) * 0.08, 1)));
      }
    }
    const g = new THREE.Group(); g.name = 'HomePlot_NoCol';
    for (const [kind, list] of [['soil', soil], ['crop', crop]]) {
      const [geo, mat] = this.kit[kind], im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m)); im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere?.();
      im.castShadow = false; im.receiveShadow = true; im.name = `HomePlot_${kind}_NoCol`; g.add(im);
    }
    this.scene.add(g); this.plotGroup = g;
    if (tier >= 3 && !this.plotTrough && FARM_ASSETS.trough && this.loader) {   // irrigated: the Dead Harvest trough at the head of the rows
      const t = this.#plotLocal(0, 5.6);
      this.plotTrough = 'loading';
      this.loader.load(FARM_ASSETS.trough).then((inst) => {
        const o = inst.scene.clone(true); o.position.set(t.x, this.#low(t.x, t.z, 1.4), t.z); o.rotation.y = t.ry; o.name = 'FarmYard_trough_home';
        this.scene.add(o); o.updateMatrixWorld(true); this.addCollider?.(o, 'farmyard:trough:home'); this.extras.push(o); this.plotTrough = o;
      }).catch((e) => { this.plotTrough = null; console.warn('FarmYards: home trough failed to load', e); });
    }
    return at;
  }
  #plotLocal(lx, lz) { const at = this._plot, c = Math.cos(at.ry), s = Math.sin(at.ry); return { x: at.x + lx * c + lz * s, z: at.z - lx * s + lz * c, ry: at.ry }; }

  cull(px, pz, view) {
    const far = Math.min(view, 240);
    if (this.plotGroup && this._plot) { const v = Math.hypot(this._plot.x - px, this._plot.z - pz) <= far; if (this.plotGroup.visible !== v) this.plotGroup.visible = v; }   // v2.5c
    for (const im of this.meshes) cullInstanced(im, px, pz, far);
    for (const o of this.extras) { const v = Math.hypot(o.position.x - px, o.position.z - pz) <= far; if (o.visible !== v) o.visible = v; }   // v2.5b: slot models, same rule
  }
}
