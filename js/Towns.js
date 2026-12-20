// Towns.js – v2.0 outer-town street dressing (Millbrook now; Oakridge in Stage C). The heavy buildings stream through
// LandmarkLoader; this is the light, always-resident layer: street lamps, the river pier and its boats, cargo stacks,
// a water tower, welcome signs and parked wrecks. Repeated pieces are InstancedMesh; each town is one group that
// cull() hides past the view distance.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CITY from './CityLayout.js';
import { signMaterialsZ } from './TownSigns.js';                    // v2.5: lettered welcome boards
import { millY, oakY, riverWaterY, clearOfRoads } from './Environment.js';
import { fbm2D, rng } from './ProceduralTextures.js';

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const M = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, sy, sz));
function painted(parts) {
  const geos = parts.map(([g, c]) => {
    g = g.index ? g.toNonIndexed() : g; if (g.attributes.uv) g.deleteAttribute('uv');
    const n = g.attributes.position.count, col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  });
  const g = mergeGeometries(geos); g.computeVertexNormals(); return g;
}
const C3 = (h) => new THREE.Color(h);

export class Towns {
  /** @param {object} o { scene, loader, heightAt, addCollider(obj), shadows } */
  constructor(o) { Object.assign(this, o); this.groups = []; this.lamps = []; this.lampHeads = []; this.crates = []; }   // v2.5e lampHeads: bulb spots for GridVisuals

  async build() { await this.#millbrook(); this.#oakridge(); this.#pines(); await this.#industrial(); await this.#commercial(); return this; }

  #col(grp, x, y, z, w, h, d, ry = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial()); m.visible = false; m.name = 'TownCollider';
    m.position.set(x, y, z); m.rotation.y = ry; this.scene.add(m); m.updateMatrixWorld(true); this.addCollider?.(m);
  }
  #inst(grp, geo, mat, list, name, cast = false) {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length); list.forEach((m, i) => im.setMatrixAt(i, m));
    im.name = `${name}_NoCol`; im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere(); grp.add(im); return im;
  }

  async #millbrook() {
    const P = CITY.MILLBROOK, y0 = millY(), grp = new THREE.Group(); grp.name = 'Millbrook';
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 0.9 }), old = new THREE.MeshStandardMaterial({ color: 0x5a4c3e, roughness: 0.95 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x6a6e70, roughness: 0.5, metalness: 0.6 });
    // ---- the pier: plank decks on posts down to the river bed
    const planks = [], posts = [];
    for (const d of CITY.DOCKS) {
      const along = (d.x1 - d.x0) >= (d.z1 - d.z0);
      const L = along ? d.x1 - d.x0 : d.z1 - d.z0, Wd = along ? d.z1 - d.z0 : d.x1 - d.x0;
      for (let t = 0.15; t < L; t += 0.32) {
        const x = along ? d.x0 + t : (d.x0 + d.x1) / 2, z = along ? (d.z0 + d.z1) / 2 : d.z0 + t;
        planks.push(M(x, y0 + 0.1, z, along ? Math.PI / 2 : 0, Wd, 0.08, 0.28));
      }
      for (let t = 0; t <= L; t += 2.5) for (const s of [0.2, Wd - 0.2]) {
        const x = along ? d.x0 + t : d.x0 + s, z = along ? d.z0 + s : d.z0 + t, bed = Math.min(y0 - 0.2, riverWaterY(z) - 1.8);
        const h = y0 + 0.1 - bed; posts.push(M(x, bed + h / 2, z, 0, 1, h, 1));
      }
      // rails along the long sides of the pier
      for (const s of [0, Wd]) {
        const x = along ? (d.x0 + d.x1) / 2 : d.x0 + s, z = along ? d.z0 + s : (d.z0 + d.z1) / 2;
        const rail = new THREE.Mesh(new THREE.BoxGeometry(along ? L : 0.08, 0.08, along ? 0.08 : L), wood); rail.position.set(x, y0 + 1.05, z); grp.add(rail);
        this.#col(grp, x, y0 + 0.6, z, along ? L : 0.25, 1.2, along ? 0.25 : L);
      }
    }
    this.#inst(grp, new THREE.BoxGeometry(1, 1, 1), old, planks, 'PierPlanks');
    this.#inst(grp, new THREE.CylinderGeometry(0.14, 0.16, 1, 7), wood, posts, 'PierPosts', !!this.shadows);
    // ---- rowboats tied up along the pier (hull = a squashed, open half-capsule)
    const hull = painted([[new THREE.CylinderGeometry(0.7, 0.45, 3.6, 10, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).scale(1, 0.55, 1), C3(0x5d7a8a)],
      [new THREE.BoxGeometry(1.1, 0.05, 0.25).translate(0, -0.05, 0.3), C3(0x6b5238)], [new THREE.BoxGeometry(1.1, 0.05, 0.25).translate(0, -0.05, -0.6), C3(0x6b5238)]]);
    const boats = [[238, -66.6, 0.1], [246, -57.4, -0.08], [221.6, -62, Math.PI / 2 + 0.1]].map(([x, z, ry]) => M(x, riverWaterY(z) + 0.15, z, ry + Math.PI / 2));
    this.#inst(grp, hull, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), boats, 'Rowboat', !!this.shadows);
    // ---- cargo yard by the mill's loading bay: containers of crates and barrels (solid)
    const crates = [], barrels = [];
    for (const [x, z, n] of [[256.5, -61, 3], [256.5, -57, 2], [258.5, -64.5, 2], [289, -56, 3], [291, -52, 2]]) {
      for (let k = 0; k < n; k++) crates.push(M(x + (k % 2) * 0.05, y0 + 0.45 + k * 0.9, z, k * 0.2, 1.1, 0.9, 1.1));
      this.#col(grp, x, y0 + n * 0.45, z, 1.3, n * 0.9, 1.3);
    }
    for (const [x, z] of [[255, -53], [255.8, -52.2], [254.4, -51.6], [292.6, -58]]) barrels.push(M(x, y0 + 0.45, z));
    this.#col(grp, 255, y0 + 0.45, -52.4, 2.2, 0.9, 2.2);
    this.#inst(grp, new THREE.BoxGeometry(1, 1, 1), wood, crates, 'CargoCrates', !!this.shadows);
    this.#inst(grp, new THREE.CylinderGeometry(0.3, 0.3, 0.9, 12), new THREE.MeshStandardMaterial({ color: 0x3d5a7a, roughness: 0.5, metalness: 0.5 }), barrels, 'Barrels', !!this.shadows);
    // ---- water tower on the hill behind the mill
    {
      const tx = 324, tz = -40, ty = y0;
      for (const [dx, dz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 12, 6), metal); leg.position.set(tx + dx, ty + 6, tz + dz); grp.add(leg);
      }
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 4, 18), new THREE.MeshStandardMaterial({ color: 0x8e9aa0, roughness: 0.55, metalness: 0.5 })); tank.position.set(tx, ty + 14, tz); grp.add(tank);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(3.0, 1.6, 18), metal); cap.position.set(tx, ty + 16.8, tz); grp.add(cap);
      this.#col(grp, tx, ty + 3, tz, 3.6, 6, 3.6);
    }
    // ---- street lamps along Mill Valley Road through town (both sides, every 18 m)
    const lampGeo = painted([[new THREE.CylinderGeometry(0.07, 0.11, 4.4, 8).translate(0, 2.2, 0), C3(0x262626)], [new THREE.BoxGeometry(1.0, 0.08, 0.08).translate(0.45, 4.35, 0), C3(0x262626)],
      [new THREE.CylinderGeometry(0.22, 0.3, 0.22, 8).translate(0.9, 4.2, 0), C3(0xf1dfa8)]]);
    const lamps = [], road = CITY.ROADS.find((r) => r.id === 'east');
    if (road) for (let i = 0; i < road.samples.length; i += 9) {
      const [x, z] = road.samples[i]; if (!CITY.inMillbrook(x, z, -2)) continue;
      const a = road.samples[Math.min(road.samples.length - 1, i + 1)], tx = a[0] - x, tz = a[1] - z, l = Math.hypot(tx, tz) || 1;
      for (const s of [-1, 1]) {
        const o = s * (road.half + road.shoulder + 0.8), lx = x + tz / l * o, lz = z - tx / l * o;
        lamps.push(M(lx, this.heightAt(lx, lz), lz, Math.atan2(-tz, tx) + (s < 0 ? Math.PI : 0))); this.#col(grp, lx, this.heightAt(lx, lz) + 1.5, lz, 0.3, 3, 0.3);
        this.lamps.push(new THREE.Vector3(lx, this.heightAt(lx, lz) + 4.3, lz));
        { const ry = Math.atan2(-tz, tx) + (s < 0 ? Math.PI : 0); this.lampHeads.push({ x: lx + 0.9 * Math.cos(ry), y: this.heightAt(lx, lz) + 4.08, z: lz - 0.9 * Math.sin(ry) }); }   // v2.5e
      }
    }
    this.#inst(grp, lampGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), lamps, 'MillbrookLamp', !!this.shadows);
    // ---- welcome sign at the west edge, by the road
    { const sx = 250, sz = -98, sy = this.heightAt(sx, sz);
      const b = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.3, 0.12), signMaterialsZ({ name: CITY.MILLBROOK.name, sub: 'A river town · drive slow', bg: 0x2b4a6a, fg: 0xe8e0c8 }));   // v2.5: lettered b.position.set(sx, sy + 2.1, sz); b.rotation.y = 0.55; grp.add(b);
      for (const d of [-1.3, 1.3]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.6, 0.1), wood); p.position.set(sx + Math.cos(0.55) * d, sy + 0.8, sz - Math.sin(0.55) * d); grp.add(p); }
      this.#col(grp, sx, sy + 1, sz, 3.6, 2.6, 0.4, 0.55); }
    grp.traverse((o) => { if (o.isMesh && o.castShadow === undefined) o.castShadow = false; });
    this.scene.add(grp); this.groups.push({ obj: grp, x: (P.x0 + P.x1) / 2 - 20, z: (P.z0 + P.z1) / 2, r: 85 });
    // parked wrecks on the town street
    for (const [x, z, ry] of [[262, -94, 0.6], [296, -72.8, 0.45], [318.5, -57.4, 0.25]]) {
      try {
        const c = await this.loader.load('./models/rusted_car.glb'); c.scene.position.set(x, this.heightAt(x, z), z); c.scene.rotation.y = ry;
        this.scene.add(c.scene); c.scene.updateMatrixWorld(true); this.addCollider?.(c.scene);
      } catch { /* no wreck model */ }
    }
  }

  // ---------------------------------------------------------------------------------------------- v2.0 Oakridge
  #oakridge() {
    const O = CITY.OAKRIDGE, Y = CITY.LOG_YARD, y0 = oakY(), grp = new THREE.Group(); grp.name = 'Oakridge';
    const bark = new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 0.95 }), wood = new THREE.MeshStandardMaterial({ color: 0x7a5f42, roughness: 0.9 });
    const tin = new THREE.MeshStandardMaterial({ color: 0x7d8488, roughness: 0.5, metalness: 0.6 });
    // log decks: pyramids of logs along the yard (solid), lengthwise along z
    const logs = [], r = rng(707);
    for (let z = Y.z0 + 4; z < Y.z1 - 4; z += 14) {
      if (z > 116 && z < 140) continue;   // the sawmill shed stands here
      const x = (Y.x0 + Y.x1) / 2 + (r() - 0.5) * 3, L = 7 + r() * 3;
      for (let row = 0; row < 3; row++) for (let k = 0; k < 4 - row; k++) {
        const lx = x - (3 - row) * 0.33 + k * 0.66, ly = y0 + 0.33 + row * 0.56;
        logs.push(new THREE.Matrix4().compose(_p.set(lx, ly, z), _q.setFromEuler(_e.set(Math.PI / 2, 0, (r() - 0.5) * 0.06)), _s.set(1, L, 1)));
      }
      this.#col(grp, x, y0 + 0.9, z, 2.8, 1.8, L);
    }
    this.#inst(grp, new THREE.CylinderGeometry(0.33, 0.35, 1, 9), bark, logs, 'LogPile', !!this.shadows);
    // sawmill shed: an open tin roof on posts over a saw bench
    { const cx = (Y.x0 + Y.x1) / 2, cz = 128;
      for (const dx of [-3.6, 3.6]) for (const dz of [-6, 0, 6]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.2, 0.22), wood); p.position.set(cx + dx, y0 + 2.1, cz + dz); grp.add(p); this.#col(grp, cx + dx, y0 + 2.1, cz + dz, 0.3, 4.2, 0.3); }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.1, 13.4), tin); roof.position.set(cx, y0 + 4.3, cz); roof.rotation.z = 0.08; grp.add(roof);
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 7), wood); bench.position.set(cx, y0 + 0.45, cz); grp.add(bench); this.#col(grp, cx, y0 + 0.45, cz, 1.4, 0.9, 7);
      const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.03, 24), tin); blade.rotation.z = Math.PI / 2; blade.position.set(cx, y0 + 1.1, cz - 1); grp.add(blade);
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.4, 6, 10), bark); log.rotation.x = Math.PI / 2; log.position.set(cx, y0 + 1.25, cz + 0.6); grp.add(log); }
    // stumps around the town edge
    const stumps = [];
    for (let i = 0; i < 40; i++) {
      const x = O.x0 + r() * (O.x1 - O.x0), z = O.z0 + r() * (O.z1 - O.z0);
      if (!clearOfRoads(x, z, 3) || CITY.OUTER_LANDMARKS.some((L) => L.oak && Math.hypot(L.x - x, L.z - z) < 16) || (x > Y.x0 - 2 && x < Y.x1 + 2)) continue;
      stumps.push(M(x, this.heightAt(x, z) + 0.2, z, r() * 6.28, 1 + r() * 0.5, 1, 1 + r() * 0.5));
    }
    this.#inst(grp, new THREE.CylinderGeometry(0.35, 0.45, 0.45, 9), bark, stumps, 'Stumps');
    // lamps along Oakridge Hill Road inside town (rustic: timber post, lantern)
    const lampGeo = painted([[new THREE.BoxGeometry(0.18, 4.0, 0.18).translate(0, 2.0, 0), C3(0x4a3a28)], [new THREE.BoxGeometry(0.9, 0.12, 0.12).translate(0.4, 3.9, 0), C3(0x4a3a28)],
      [new THREE.BoxGeometry(0.26, 0.34, 0.26).translate(0.78, 3.65, 0), C3(0xf1dfa8)]]);
    const lamps = [];
    for (const id of ['west', 'loopW']) {
      const road = CITY.ROADS.find((q) => q.id === id); if (!road) continue;
      for (let i = 0; i < road.samples.length; i += 10) {
        const [x, z] = road.samples[i]; if (!CITY.inOakridge(x, z, -3)) continue;
        const a = road.samples[Math.min(road.samples.length - 1, i + 1)], tx = a[0] - x, tz = a[1] - z, l = Math.hypot(tx, tz) || 1, o = road.half + road.shoulder + 0.9;
        const lx = x + tz / l * o, lz = z - tx / l * o;
        if (CITY.OUTER_LANDMARKS.some((L) => L.oak && Math.hypot(L.x - lx, L.z - lz) < 9)) continue;
        lamps.push(M(lx, this.heightAt(lx, lz), lz, Math.atan2(-tz, tx))); this.#col(grp, lx, this.heightAt(lx, lz) + 1.5, lz, 0.3, 3, 0.3);
        this.lamps.push(new THREE.Vector3(lx, this.heightAt(lx, lz) + 3.7, lz));
        { const ry = Math.atan2(-tz, tx); this.lampHeads.push({ x: lx + 0.78 * Math.cos(ry), y: this.heightAt(lx, lz) + 3.46, z: lz - 0.78 * Math.sin(ry) }); }   // v2.5e lantern
      }
    }
    this.#inst(grp, lampGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), lamps, 'OakridgeLamp', !!this.shadows);
    { const sx = -286, sz = 98, sy = this.heightAt(sx, sz);   // welcome sign on the way in
      const b = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.3, 0.14), signMaterialsZ({ name: CITY.OAKRIDGE.name, sub: 'Timber country', bg: 0x3a5a30, fg: 0xeae2c6 }));   // v2.5: lettered b.position.set(sx, sy + 2.1, sz); b.rotation.y = 0.45; grp.add(b);
      for (const d of [-1.3, 1.3]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.6, 0.14), wood); p.position.set(sx + Math.cos(0.45) * d, sy + 0.8, sz - Math.sin(0.45) * d); grp.add(p); }
      this.#col(grp, sx, sy + 1, sz, 3.6, 2.6, 0.4, 0.45); }
    this.scene.add(grp); this.groups.push({ obj: grp, x: (O.x0 + O.x1) / 2, z: (O.z0 + O.z1) / 2, r: 80 });
  }

  /** v2.0: pine forest over the western ridges – instanced per 64 m cell, trunks solid near the roads and the town */
  #pines() {
    const r = rng(9091), CELL = 64, cells = new Map(), qf = THREE.MathUtils.clamp((this.quality?.grass ?? 26000) / 48000, 0.3, 1);
    const pine = painted([[new THREE.CylinderGeometry(0.16, 0.26, 3, 6).translate(0, 1.5, 0), C3(0x3a2a1c)],
      ...Array.from({ length: 5 }, (_, i) => [new THREE.ConeGeometry(2.5 * (1 - i * 0.16), 2.9, 8).translate(0, 2.6 + i * 1.55, 0), new THREE.Color().setHSL(0.31, 0.34, 0.1 + i * 0.024)])]);
    let cols = 0;
    for (let i = 0; i < 1500 * qf; i++) {
      const x = -398 + r() * 200, z = -350 + r() * 1100;
      if (fbm2D(x * 0.02, z * 0.02, 3, 77) < 0.42 || !clearOfRoads(x, z, 6) || CITY.inOakridge(x, z, 4) || CITY.inCity(x, z, 20) || CITY.inNorthCountry(x, z) && z < 650) continue;
      const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`, s = 0.8 + r() * 0.7, y = this.heightAt(x, z) - 0.2;
      (cells.get(k) ?? cells.set(k, []).get(k)).push(M(x, y, z, r() * 6.28, s, s * (0.9 + r() * 0.4), s));
      const q = CITY.roadQuery(x, z);
      if (cols < 260 && ((q && q.d < 26) || CITY.inOakridge(x, z, 24))) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.5 * s, 4, 0.5 * s), new THREE.MeshBasicMaterial()); c.visible = false; c.position.set(x, y + 2, z); this.scene.add(c); c.updateMatrixWorld(true); this.addCollider?.(c); cols++; }
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    for (const [k, list] of cells) {
      const g = new THREE.Group(); this.#inst(g, pine, mat, list, 'RidgePine', !!this.shadows);
      const [cx, cz] = k.split(',').map(Number); this.scene.add(g); this.groups.push({ obj: g, x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL, r: CELL * 0.75 });
    }
    this.pineCount = [...cells.values()].reduce((a, l) => a + l.length, 0);
  }

  /** lamps along a county road inside a zone (both sides, every `every` samples) */
  #roadLamps(grp, roadId, inside, every = 9) {
    const road = CITY.ROADS.find((q) => q.id === roadId); if (!road) return [];
    const out = [];
    for (let i = 0; i < road.samples.length; i += every) {
      const [x, z] = road.samples[i]; if (!inside(x, z)) continue;
      const a = road.samples[Math.min(road.samples.length - 1, i + 1)], tx = a[0] - x, tz = a[1] - z, l = Math.hypot(tx, tz) || 1;
      for (const sd of [-1, 1]) {
        const o = sd * (road.half + road.shoulder + 0.8), lx = x + tz / l * o, lz = z - tx / l * o;
        if (CITY.OUTER_LANDMARKS.some((L) => Math.hypot(L.x - lx, L.z - lz) < 7)) continue;
        { const q = CITY.roadQuery(lx, lz); if (q && q.road !== road && q.d < q.road.half + q.road.shoulder + 0.5) continue; }   // v2.1 Stage D: not in a side street's mouth
        out.push(M(lx, this.heightAt(lx, lz), lz, Math.atan2(-tz, tx) + (sd < 0 ? Math.PI : 0))); this.#col(grp, lx, this.heightAt(lx, lz) + 1.5, lz, 0.3, 3, 0.3);
        this.lamps.push(new THREE.Vector3(lx, this.heightAt(lx, lz) + 4.3, lz));
        { const ry = Math.atan2(-tz, tx) + (sd < 0 ? Math.PI : 0); this.lampHeads.push({ x: lx + 0.9 * Math.cos(ry), y: this.heightAt(lx, lz) + 4.08, z: lz - 0.9 * Math.sin(ry) }); }   // v2.5e
      }
    }
    return out;
  }
  #lampGeo() {
    return this._lampGeo ??= painted([[new THREE.CylinderGeometry(0.07, 0.11, 4.4, 8).translate(0, 2.2, 0), C3(0x262626)], [new THREE.BoxGeometry(1.0, 0.08, 0.08).translate(0.45, 4.35, 0), C3(0x262626)],
      [new THREE.CylinderGeometry(0.22, 0.3, 0.22, 8).translate(0.9, 4.2, 0), C3(0xf1dfa8)]]);
  }
  async #crate(key, x, z, ry, opts) {
    try {
      const c = await this.loader.load('./models/supply_crate.glb'); c.scene.position.set(x, this.heightAt(x, z), z); c.scene.rotation.y = ry;
      this.scene.add(c.scene); c.scene.updateMatrixWorld(true); this.addCollider?.(c.scene); this.crates.push({ key, obj: c.scene, opts });
    } catch { /* no crate model */ }
  }
  async #wreck(x, z, ry) {
    try { const c = await this.loader.load('./models/rusted_car.glb'); c.scene.position.set(x, this.heightAt(x, z), z); c.scene.rotation.y = ry; this.scene.add(c.scene); c.scene.updateMatrixWorld(true); this.addCollider?.(c.scene); } catch { /* no model */ }
  }

  // ---------------------------------------------------------------------------------------------- v2.0 Industrial & Rail Yard
  async #industrial() {
    const Z = CITY.INDUSTRIAL, R = CITY.RAIL, grp = new THREE.Group(), r = rng(4401); grp.name = 'IndustrialYard';
    const steel = new THREE.MeshStandardMaterial({ color: 0x6a6460, roughness: 0.55, metalness: 0.7 }), tie = new THREE.MeshStandardMaterial({ color: 0x3e3226, roughness: 0.95 });
    const ballast = new THREE.MeshStandardMaterial({ color: 0x6e6a62, roughness: 1 });
    // the rail spur: ballast bed, ties, two rails, a buffer stop at the east end
    const bed = new THREE.Mesh(new THREE.BoxGeometry(R.x1 - R.x0, 0.25, 3.4), ballast); bed.position.set((R.x0 + R.x1) / 2, 0.1, R.z); bed.receiveShadow = true; grp.add(bed);
    const ties = []; for (let x = R.x0 + 0.4; x < R.x1; x += 0.65) ties.push(M(x, 0.27, R.z, 0, 0.24, 0.14, 2.6));
    this.#inst(grp, new THREE.BoxGeometry(1, 1, 1), tie, ties, 'RailTies');
    for (const dz of [-0.72, 0.72]) { const rl = new THREE.Mesh(new THREE.BoxGeometry(R.x1 - R.x0, 0.14, 0.08), steel); rl.position.set((R.x0 + R.x1) / 2, 0.41, R.z + dz); grp.add(rl); }
    const stop = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 3.0), new THREE.MeshStandardMaterial({ color: 0xb2382a, roughness: 0.6 })); stop.position.set(R.x1 - 0.3, 0.9, R.z); grp.add(stop); this.#col(grp, R.x1 - 0.3, 0.9, R.z, 0.6, 1.2, 3.0);
    // rolling stock: boxcars + a tank car, solid
    const box = painted([[new THREE.BoxGeometry(13, 3.0, 2.9).translate(0, 2.7, 0), C3(0x7a3a26)], [new THREE.BoxGeometry(13.2, 0.15, 3.0).translate(0, 4.25, 0), C3(0x4a4440)],
      [new THREE.BoxGeometry(2.6, 2.6, 0.06).translate(0, 2.5, 1.48), C3(0x5c2c1e)], [new THREE.BoxGeometry(2.6, 2.6, 0.06).translate(0, 2.5, -1.48), C3(0x5c2c1e)],
      ...[-4.6, 4.6].map((x) => [new THREE.BoxGeometry(2.4, 0.8, 2.4).translate(x, 0.8, 0), C3(0x222222)])]);
    const tank = painted([[new THREE.CylinderGeometry(1.45, 1.45, 12, 16).rotateZ(Math.PI / 2).translate(0, 2.7, 0), C3(0x2c2c2e)], [new THREE.BoxGeometry(12.4, 0.3, 2.6).translate(0, 1.3, 0), C3(0x222222)],
      [new THREE.CylinderGeometry(0.5, 0.5, 0.5, 10).translate(0, 4.3, 0), C3(0x2c2c2e)], ...[-4.4, 4.4].map((x) => [new THREE.BoxGeometry(2.4, 0.8, 2.4).translate(x, 0.8, 0), C3(0x222222)])]);
    const cars = [];
    for (const [x, kind] of [[46, 'box'], [61, 'box'], [88, 'tank'], [132, 'box'], [168, 'box']]) {
      (kind === 'box' ? cars : (this._tanks ??= [])).push(M(x, 0.4, R.z));
      this.#col(grp, x, 2.4, R.z, 13, 4.4, 3.0);
    }
    const cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.35 });
    this.#inst(grp, box, cm, cars, 'Boxcar', !!this.shadows); this.#inst(grp, tank, cm, this._tanks ?? [], 'TankCar', !!this.shadows);
    // shipping container stacks (1–3 high), solid; some open with a crate inside
    const cont = painted([[new THREE.BoxGeometry(6.06, 2.59, 2.44).translate(0, 1.295, 0), C3(0xffffff)], ...Array.from({ length: 10 }, (_, k) => [new THREE.BoxGeometry(0.06, 2.4, 2.46).translate(-2.7 + k * 0.6, 1.3, 0), C3(0xdddddd)])]);
    const hues = [0x2f6d8a, 0xa23b28, 0x3e6b3a, 0xc08a2a, 0x6b6e72, 0x7a2e5a], conts = [];
    const stacks = [[34, -238, 0], [42, -238, 0], [50, -238, 0], [66, -240, 0.03], [74, -240, 0], [84, -241, Math.PI / 2], [140, -268, 0], [148, -268, 0], [156, -268, 0.02], [140, -278, 0], [156, -278, 0], [172, -270, Math.PI / 2], [184, -270, Math.PI / 2]];
    for (const [x, z, ry] of stacks) {
      const n = 1 + Math.floor(r() * 3);
      for (let k = 0; k < n; k++) conts.push({ m: M(x, k * 2.6, z, ry + (r() - 0.5) * 0.04), c: new THREE.Color(hues[Math.floor(r() * hues.length)]) });
      this.#col(grp, x, n * 1.3, z, ry ? 2.6 : 6.2, n * 2.6, ry ? 6.2 : 2.6, 0);
    }
    { const im = new THREE.InstancedMesh(cont, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 }), conts.length);
      conts.forEach((o, i) => { im.setMatrixAt(i, o.m); im.setColorAt(i, o.c); }); im.name = 'Containers_NoCol'; im.castShadow = !!this.shadows; im.receiveShadow = true; im.computeBoundingSphere(); grp.add(im); }
    // pallets, a gantry crane over the spur, lamps along Yard Road
    const crane = new THREE.Group();
    for (const dx of [-6, 6]) for (const dz of [-4.2, 4.2]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 11, 0.5), new THREE.MeshStandardMaterial({ color: 0xc79a2a, roughness: 0.6, metalness: 0.5 })); leg.position.set(104 + dx, 5.5, R.z + dz); crane.add(leg); this.#col(grp, 104 + dx, 5.5, R.z + dz, 0.6, 11, 0.6); }
    for (const dx of [-6, 6]) { const beam = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 9), new THREE.MeshStandardMaterial({ color: 0xc79a2a, roughness: 0.6, metalness: 0.5 })); beam.position.set(104 + dx, 11.2, R.z); crane.add(beam); }
    const top = new THREE.Mesh(new THREE.BoxGeometry(13, 0.8, 1.2), new THREE.MeshStandardMaterial({ color: 0xc79a2a, roughness: 0.6, metalness: 0.5 })); top.position.set(104, 11.6, R.z); crane.add(top);
    grp.add(crane);
    this.#inst(grp, this.#lampGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), this.#roadLamps(grp, 'yard', (x, z) => CITY.inZone(Z, x, z, -2), 10), 'YardLamp', !!this.shadows);
    this.scene.add(grp); this.groups.push({ obj: grp, x: (Z.x0 + Z.x1) / 2, z: (Z.z0 + Z.z1) / 2, r: 95 });
    // loot: the yard is where the Materials are
    const spots = [[38, -233, 0.2], [70, -235, 0], [146, -263, 0.1], [178, -278, 0.4], [124, -232, 0], [58, -246.5, 0.3]];
    for (const [i, [x, z, ry]] of spots.entries()) await this.#crate(`yard:${i}`, x, z, ry, { bias: i % 3 === 2 ? 'fuel' : 'materials', premium: i < 2, label: i % 3 === 2 ? 'the fuel locker' : 'the parts crate' });
    for (const [x, z, ry] of [[24, -258, 1.4], [150, -246, 0.1]]) await this.#wreck(x, z, ry);
  }

  // ---------------------------------------------------------------------------------------------- v2.0 Commercial Strip
  async #commercial() {
    const Z = CITY.COMMERCIAL, grp = new THREE.Group(); grp.name = 'CommercialStrip';
    const asphalt = new THREE.MeshStandardMaterial({ color: 0x3c3b3a, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -1 });
    const white = new THREE.MeshBasicMaterial({ color: 0xd8d4c8, polygonOffset: true, polygonOffsetFactor: -2 });
    // parking lots in front of the shops (paint stripes), a pylon sign, lamps along Commerce Avenue
    for (const [x0, x1, z0, z1] of [[127, 145, 18, 40], [123, 146, -60, -38], [173, 198, -10, 8], [176, 198, -58, -32]]) {
      // v2.5: the lot drapes over the ground (2 m grid, 1.5 cm up) instead of a flat 4 cm slab at the centre height –
      // parked and driven cars sit on heightAt(), so a slab above it on any slope swallowed the wheels on one end
      const lot = new THREE.Mesh(this.#drape(x0, x1, z0, z1, 0.015), asphalt); grp.add(lot);
      for (let z = z0 + 1.5; z < z1 - 1; z += 2.8) { const st = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.02, 0.1), white); st.position.set(x0 + 2.4, this.heightAt(x0 + 2.4, z) + 0.03, z); grp.add(st); }
    }
    const pyl = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7, 0.5), new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.6, metalness: 0.5 })); pole.position.y = 3.5; pyl.add(pole);
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.4, 4.6), new THREE.MeshStandardMaterial({ color: 0xd8c25a, roughness: 0.5, emissive: 0x2a2208 })); board.position.y = 7.6; pyl.add(board);
    pyl.position.set(143.5, this.heightAt(143.5, 19), 19); grp.add(pyl); this.#col(grp, 143.5, this.heightAt(143.5, 19) + 3, 19, 0.6, 6, 0.6);   // v2.1: moved off 1st Street East's corner
    this.#inst(grp, this.#lampGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), this.#roadLamps(grp, 'commerce', (x, z) => CITY.inZone(Z, x, z, -1), 8), 'StripLamp', !!this.shadows);
    this.scene.add(grp); this.groups.push({ obj: grp, x: (Z.x0 + Z.x1) / 2, z: (Z.z0 + Z.z1) / 2, r: 75 });
    for (const [x, z, ry] of [[131, 30, Math.PI / 2], [140, 22, Math.PI / 2 + 0.1], [185, 0, -Math.PI / 2], [128, -44, 1.4], [186, -48, -1.6]]) await this.#wreck(x, z, ry);
    await this.#crate('strip:0', 190, -2, 0.3, { bias: 'meds', label: 'the pharmacy delivery' });
    await this.#crate('strip:1', 132, -55, 0.1, { bias: 'food', label: 'the grocery pallet' });
  }

  /** v2.5: a flat surface patch that follows the terrain (step ≤ 2 m) – parking lots, pads */
  #drape(x0, x1, z0, z1, lift = 0.015, step = 2) {
    const nx = Math.max(1, Math.ceil((x1 - x0) / step)), nz = Math.max(1, Math.ceil((z1 - z0) / step));
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, nx, nz); g.rotateX(-Math.PI / 2);
    const P = g.attributes.position, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    for (let i = 0; i < P.count; i++) { const x = P.getX(i) + cx, z = P.getZ(i) + cz; P.setXYZ(i, x, this.heightAt(x, z) + lift, z); }
    g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }

  cull(px, pz, view) { for (const g of this.groups) { const v = Math.hypot(px - g.x, pz - g.z) - g.r <= view + 20; if (g.obj.visible !== v) g.obj.visible = v; } }
}
