// Countryside.js – v1.7 Route 9 North: the winding country highway out of downtown, rolling hills, farmland and woods.
//   • Route 9: asphalt ribbon graded into the hills (CityLayout.highwayX / Environment.roadHeight), gravel shoulders, dashed
//     centre line, white edge lines, guardrails on the bends, utility poles with sagging wires, the Valley Lookout pull-off.
//   • Farmland: corn and wheat fields (crop rows), a fenced pasture with round hay bales, rusted tractors, wildflowers.
//   • Deep woods: pines and autumn deciduous trees with clearings and fallen logs.
// Everything repeated is a THREE.InstancedMesh. Crops, flowers and trees are split into ~48 m cells so the renderer
// frustum-culls them and cull() hides cells past the view distance (and everything far indoors). Counts scale with the
// Quality slider (Q.grass). Colliders: tree trunks near the road / clearings, logs, bales, tractors, fences, poles, rails.
// Loot: supply crates by the tractors, the hay and in the clearings, saved by key (ScavengeSystem.addKeyed).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CITY from './CityLayout.js';
import { signMaterialsX } from './TownSigns.js';                    // v2.5: lettered welcome board
import { fbm2D, rng } from './ProceduralTextures.js';
import { surfaceHeight } from './Environment.js';
import { campKeepOut } from './FactionSites.js';   // v2.5g
import { heroKeepOut } from './HeroSites.js';   // v2.5f: nothing grows inside a hero plot   // v2.5c: small scatter sits on the drawn ground

const CELL = 48;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const M = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(sx, sy, sz));

/** merge parts [geometry, colour] into one vertex-coloured geometry */
function painted(parts) {
  const geos = parts.map(([g, c]) => {
    g = g.index ? g.toNonIndexed() : g;
    if (g.attributes.uv) g.deleteAttribute('uv');
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const out = mergeGeometries(geos); out.computeVertexNormals(); return out;
}
const C3 = (h) => new THREE.Color(h);

export class Countryside {
  /**
   * @param {object} o { scene, env, quality, heightAt(x, z), addCollider(mesh), loader, shadows: bool }
   */
  constructor(o) {
    Object.assign(this, o);
    this.cells = [];        // { inst, x, z, r, crop }
    this.groups = [];       // always-near features hidden by distance as a whole { obj, x, z, r }
    this.crates = [];       // { key, obj, opts }
    const q = this.quality ?? {};
    this.qf = THREE.MathUtils.clamp((q.grass ?? 26000) / 48000, 0.3, 1);
  }

  async build() {
    this.#highway();
    this.#poles();
    this.#lookout();
    this.#fields();
    this.#woods();
    await this.#town();
    await this.#crates();
    return this;
  }

  // ------------------------------------------------------------------------ helpers
  #collider(x, y, z, w, h, d, ry = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial());
    m.position.set(x, y, z); m.rotation.y = ry; m.visible = false; m.name = 'CountryCollider';
    this.scene.add(m); m.updateMatrixWorld(true); this.addCollider?.(m);
  }
  /** cell-split instancing: items = [{ m: Matrix4, c?: Color }] */
  #cells(items, geo, mat, name, { cast = false, crop = false } = {}) {
    const by = new Map();
    for (const it of items) {
      const x = it.m.elements[12], z = it.m.elements[14], k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      (by.get(k) ?? by.set(k, []).get(k)).push(it);
    }
    for (const [k, list] of by) {
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((it, i) => { im.setMatrixAt(i, it.m); if (it.c) im.setColorAt(i, it.c); });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere(); im.castShadow = cast; im.receiveShadow = true; im.name = `${name}_NoCol`;
      this.scene.add(im);
      const [cx, cz] = k.split(',').map(Number);
      this.cells.push({ inst: im, x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL, r: CELL * 0.75, crop });
    }
  }
  #tangent(z) { const d = (CITY.highwayX(z + 0.5) - CITY.highwayX(z - 0.5)); const l = Math.hypot(d, 1); return [d / l, 1 / l]; }   // (tx, tz)
  /** ribbon along Route 9 between lateral offsets o0..o1 (m), lifted above the ground */
  #ribbon(o0, o1, lift, z0, z1, step = 2, cols = 1) {
    const pos = [], uv = [], idx = [];
    const rows = Math.ceil((z1 - z0) / step) + 1;
    for (let j = 0; j < rows; j++) {
      const z = z0 + j * step, [tx, tz] = this.#tangent(z), nx = tz, nz = -tx, cx = CITY.highwayX(z);
      for (let i = 0; i <= cols; i++) {
        const o = o0 + (o1 - o0) * (i / cols), x = cx + nx * o, zz = z + nz * o;
        pos.push(x, this.heightAt(x, zz) + lift, zz); uv.push(o / 4, z / 4);
      }
    }
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    if (g.attributes.normal.getY(0) < 0) { g.setIndex(idx.map((v, k) => idx[k - (k % 3) + 2 - (k % 3)])); g.computeVertexNormals(); }
    return g;
  }
  #road(g, mat, name) {
    // split the long ribbons into ~60 m pieces so each can be frustum-culled
    const m = new THREE.Mesh(g, mat); m.name = name; m.receiveShadow = true; this.scene.add(m); return m;
  }

  // ------------------------------------------------------------------------ Route 9
  #highway() {
    const H = CITY.HIGHWAY, Z0 = H.z0, Z1 = H.z1 - 1;
    const roadMat = this.scene.getObjectByName('Road')?.material ?? new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.9 });
    const gravel = new THREE.MeshStandardMaterial({ map: this.env?.tex?.dirt?.map ?? null, color: 0x9a9080, roughness: 1 });
    const paint = (c) => new THREE.MeshBasicMaterial({ color: c, fog: true, polygonOffset: true, polygonOffsetFactor: -2 });
    for (let z = Z0; z < Z1; z += 60) {
      const z1 = Math.min(Z1, z + 60);
      this.#road(this.#ribbon(-H.half, H.half, 0.035, z, z1, 2, 4), roadMat, 'Route9');
      for (const s of [-1, 1]) this.#road(this.#ribbon(s < 0 ? -H.half - H.shoulder : H.half, s < 0 ? -H.half : H.half + H.shoulder, 0.02, z, z1, 2, 1), gravel, 'Route9Shoulder');
      for (const s of [-1, 1]) this.#road(this.#ribbon(s * (H.half - 0.35) - 0.06, s * (H.half - 0.35) + 0.06, 0.045, z, z1, 2, 1), paint(0xd8d4c8), 'Route9Edge');
    }
    // dashed centre line: 3 m dashes every 9 m (instanced quads following the curve)
    const dash = new THREE.PlaneGeometry(0.14, 3); dash.rotateX(-Math.PI / 2);
    const items = [];
    for (let z = Z0 + 4; z < Z1; z += 9) {
      const [tx, tz] = this.#tangent(z), x = CITY.highwayX(z);
      items.push({ m: M(x, this.heightAt(x, z) + 0.05, z, Math.atan2(tx, tz)) });
    }
    this.#cells(items, dash, paint(0xd6a640), 'Route9Dash');
    // guardrails on the outside of the bends (|slope| large) – posts every 3 m, a W-beam per 3 m piece
    const rail = [], post = [];
    for (let z = 300; z < 640; z += 3) {
      const [tx, tz] = this.#tangent(z); if (Math.abs(tx) < 0.28) continue;
      const side = Math.sign(CITY.highwayX(z)) || 1, nx = tz, nz = -tx, o = side * (H.half + H.shoulder + 0.4);
      const x = CITY.highwayX(z) + nx * o, zz = z + nz * o, y = this.heightAt(x, zz), ry = Math.atan2(tx, tz);
      post.push({ m: M(x, y + 0.4, zz, ry, 1, 1, 1) }); rail.push({ m: M(x, y + 0.62, zz, ry, 1, 1, 3.05) });
      if (Math.round(z) % 9 === 0) this.#collider(x, y + 0.5, zz, 0.3, 1.0, 9, ry);
    }
    const metal = new THREE.MeshStandardMaterial({ color: 0x9a9c9e, roughness: 0.45, metalness: 0.75 });
    this.#cells(post, new THREE.BoxGeometry(0.14, 0.8, 0.14), metal, 'GuardPost');
    this.#cells(rail, new THREE.BoxGeometry(0.06, 0.32, 1), metal, 'GuardRail', { cast: this.shadows });
  }

  #poles() {
    const pts = [];
    const pole = painted([
      [new THREE.CylinderGeometry(0.11, 0.16, 9, 6).translate(0, 4.5, 0), C3(0x4a3a2a)],
      [new THREE.BoxGeometry(2.2, 0.14, 0.14).translate(0, 8.4, 0), C3(0x3e3226)],
      ...[-0.9, 0, 0.9].map((x) => [new THREE.CylinderGeometry(0.05, 0.05, 0.2, 5).translate(x, 8.6, 0), C3(0x6f8a7a)]),
    ]);
    for (const P of CITY.route9PoleSpots()) {   // v2.5e: one list shared with the county grid (GridSystem poles r9-<i>)
      const x = P.x, zz = P.z, ry = P.ry, y = this.heightAt(x, zz);
      pts.push({ m: M(x, y, zz, ry), top: [x, y + 8.65, zz], ry, i: P.i }); this.#collider(x, y + 3, zz, 0.35, 6, 0.35);
    }
    this.poleTops = pts.map((p) => ({ i: p.i, x: p.top[0], y: p.top[1], z: p.top[2], ry: p.ry }));   // v2.5e: GridVisuals insulator glow
    this.#cells(pts, pole, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 'UtilityPole', { cast: this.shadows });
    // sagging wires (one LineSegments for the whole road)
    const seg = [];
    for (let i = 0; i < pts.length - 1; i++) for (const k of [-0.9, 0, 0.9]) {
      const a = pts[i], b = pts[i + 1];
      const A = [a.top[0] + Math.cos(a.ry) * k, a.top[1], a.top[2] - Math.sin(a.ry) * k], B = [b.top[0] + Math.cos(b.ry) * k, b.top[1], b.top[2] - Math.sin(b.ry) * k];
      let prev = A;
      for (let s = 1; s <= 8; s++) {
        const t = s / 8, p = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t - Math.sin(Math.PI * t) * 1.1, A[2] + (B[2] - A[2]) * t];
        seg.push(...prev, ...p); prev = p;
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    const wires = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x1c1c1c, fog: true })); wires.name = 'PowerLines_NoCol';
    this.scene.add(wires);
  }

  #lookout() {
    const L = CITY.LOOKOUT, y = this.heightAt(L.x, L.z), grp = new THREE.Group(); grp.name = 'ValleyLookout';
    const pad = new THREE.Mesh(new THREE.CircleGeometry(L.r, 24), new THREE.MeshStandardMaterial({ map: this.env?.tex?.dirt?.map ?? null, color: 0xa69c8a, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(L.x, y + 0.03, L.z); pad.receiveShadow = true; grp.add(pad);
    const metal = new THREE.MeshStandardMaterial({ color: 0x9a9c9e, roughness: 0.45, metalness: 0.75 }), wood = new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 0.9 });
    // rail along the valley side (east): an arc of posts + beams
    for (let a = -1.1; a <= 1.1; a += 0.275) {
      const x = L.x + Math.cos(a) * L.r, z = L.z + Math.sin(a) * L.r;
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.9, 0.14), metal); p.position.set(x, y + 0.45, z); grp.add(p);
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, L.r * 0.29), metal); b.position.set(x, y + 0.7, z); b.rotation.y = -a; grp.add(b);
    }
    for (let a = -1.0; a < 1.0; a += 0.5) this.#collider(L.x + Math.cos(a + 0.25) * L.r, y + 0.5, L.z + Math.sin(a + 0.25) * L.r, 0.3, 1.0, L.r * 0.52, -(a + 0.25));
    // bench + coin-op viewer + sign
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 2.0), wood); bench.position.set(L.x + 3, y + 0.48, L.z); grp.add(bench);
    for (const dz of [-0.8, 0.8]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.46, 0.08), wood); l.position.set(L.x + 3, y + 0.23, L.z + dz); grp.add(l); }
    this.#collider(L.x + 3, y + 0.25, L.z, 0.6, 0.5, 2.0);
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.1, 8), metal); v.position.set(L.x + 6.5, y + 0.55, L.z - 2); grp.add(v);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.3), new THREE.MeshStandardMaterial({ color: 0x2f5a3a, roughness: 0.5, metalness: 0.5 })); head.position.set(L.x + 6.5, y + 1.2, L.z - 2); grp.add(head);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 1.6), new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.85 })); sign.position.set(L.x - 6.5, y + 1.6, L.z - 4); grp.add(sign);
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.3, 0.1), wood); sp.position.set(L.x - 6.5, y + 0.65, L.z - 4); grp.add(sp);
    grp.traverse((o) => { if (o.isMesh) { o.castShadow = !!this.shadows; o.receiveShadow = true; } });
    this.scene.add(grp); this.groups.push({ obj: grp, x: L.x, z: L.z, r: L.r + 4 });
  }

  // ------------------------------------------------------------------------ farmland
  #fields() {
    const r = rng(1717), qf = this.qf, H = this.heightAt;
    const corn = painted([
      [new THREE.CylinderGeometry(0.025, 0.035, 2.1, 4).translate(0, 1.05, 0), C3(0x7a7a3a)],
      ...[0, 2.1, 4.2].map((a, i) => [new THREE.PlaneGeometry(0.12, 0.9).rotateZ(0.9).rotateY(a).translate(Math.cos(a) * 0.28, 0.7 + i * 0.4, -Math.sin(a) * 0.28), C3(i % 2 ? 0x8f8a44 : 0x6f7a36)]),
      [new THREE.ConeGeometry(0.05, 0.3, 4).translate(0, 2.2, 0), C3(0xc2a256)],
    ]);
    const wheat = painted(Array.from({ length: 7 }, (_, i) => {
      const a = i / 7 * Math.PI * 2, lean = 0.12 + (i % 3) * 0.05;
      return [new THREE.PlaneGeometry(0.05, 1.0).translate(0, 0.5, 0).rotateX(lean).rotateY(a).translate(Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08), C3(i % 2 ? 0xc9a85a : 0xb8964a)];
    }));
    const cropMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 });
    const cornItems = [], wheatItems = [], bales = [], fence = [], tractors = [];
    for (const f of CITY.FIELDS) {
      if (f.kind === 'corn') {
        for (let x = f.x0 + 2; x < f.x1 - 2; x += 1.6 / Math.sqrt(qf)) for (let z = f.z0 + 2; z < f.z1 - 2; z += 0.95 / Math.sqrt(qf)) {
          if (r() < 0.06) continue;   // gaps
          const s = 0.75 + r() * 0.4;
          cornItems.push({ m: M(x + (r() - 0.5) * 0.3, surfaceHeight(x, z) - 0.05, z, r() * 6.28, s, s * (0.85 + r() * 0.3), s, (r() - 0.5) * 0.12, (r() - 0.5) * 0.12), c: new THREE.Color().setHSL(0.15, 0.4, 0.5 + r() * 0.25) });
        }
      } else if (f.kind === 'wheat') {
        for (let x = f.x0 + 1.5; x < f.x1 - 1.5; x += 1.15 / Math.sqrt(qf)) for (let z = f.z0 + 1.5; z < f.z1 - 1.5; z += 1.15 / Math.sqrt(qf)) {
          const jx = x + (r() - 0.5) * 0.8, jz = z + (r() - 0.5) * 0.8, s = 0.8 + r() * 0.4;
          wheatItems.push({ m: M(jx, surfaceHeight(jx, jz) - 0.04, jz, r() * 6.28, s * 1.3, s, s * 1.3), c: new THREE.Color().setHSL(0.11, 0.55, 0.62 + r() * 0.12) });
        }
      } else {   // pasture: round bales + a tractor
        for (let i = 0; i < 14; i++) {
          const x = f.x0 + 6 + r() * (f.x1 - f.x0 - 12), z = f.z0 + 6 + r() * (f.z1 - f.z0 - 12), ry = r() * 6.28;
          bales.push({ x, z, ry });
        }
        tractors.push({ x: f.x1 - 10, z: f.z0 + 9, ry: 2.4 });
      }
      // split-rail fence round every field (gate gap facing the road)
      const roadSide = (f.x0 + f.x1) / 2 < CITY.highwayX((f.z0 + f.z1) / 2) ? 'x1' : 'x0', gz = (f.z0 + f.z1) / 2;
      const run = (ax, az, bx, bz) => {
        const L = Math.hypot(bx - ax, bz - az), ry = Math.atan2(-(bz - az), bx - ax);
        for (let t = 0; t <= L; t += 3) { const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L; fence.push({ m: M(x, H(x, z) + 0.6, z, ry, 0.14, 1.2, 0.14) }); }
        for (let t = 1.5; t < L; t += 3) {
          const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L, y = H(x, z);
          for (const yy of [0.45, 0.95]) fence.push({ m: M(x, y + yy, z, ry + (r() - 0.5) * 0.04, 3.1, 0.1, 0.08) });
        }
        this.#collider((ax + bx) / 2, H((ax + bx) / 2, (az + bz) / 2) + 0.6, (az + bz) / 2, L, 1.4, 0.2, ry);
      };
      run(f.x0, f.z0, f.x1, f.z0); run(f.x0, f.z1, f.x1, f.z1);
      if (roadSide === 'x0') { run(f.x1, f.z0, f.x1, f.z1); run(f.x0, f.z0, f.x0, gz - 2); run(f.x0, gz + 2, f.x0, f.z1); }
      else { run(f.x0, f.z0, f.x0, f.z1); run(f.x1, f.z0, f.x1, gz - 2); run(f.x1, gz + 2, f.x1, f.z1); }
    }
    tractors.push({ x: 48, z: 352, ry: -0.6 }, { x: 70, z: 466, ry: 1.9 });
    this.tractorSpots = tractors;
    this.#cells(cornItems, corn, cropMat, 'Corn', { crop: true });
    this.#cells(wheatItems, wheat, cropMat, 'Wheat', { crop: true });
    const wood = new THREE.MeshStandardMaterial({ color: 0x75603f, roughness: 0.92 });
    this.#cells(fence, new THREE.BoxGeometry(1, 1, 1), wood, 'SplitRail', { cast: this.shadows });
    // round hay bales (lying on their sides) + colliders
    const bale = new THREE.CylinderGeometry(0.75, 0.75, 1.3, 14); bale.rotateZ(Math.PI / 2);
    this.#cells(bales.map((b) => ({ m: M(b.x, H(b.x, b.z) + 0.72, b.z, b.ry), c: new THREE.Color().setHSL(0.12, 0.5, 0.5 + (b.x % 1) * 0.08) })), bale, new THREE.MeshStandardMaterial({ color: 0xd8b66a, roughness: 0.95 }), 'HayBale', { cast: this.shadows });
    for (const b of bales) this.#collider(b.x, H(b.x, b.z) + 0.75, b.z, 1.4, 1.5, 1.5, b.ry);
    this.bales = bales;
    // rusted tractors (one merged, vertex-coloured geometry)
    const rust = C3(0x6a5233), green = C3(0x3f5a2e), tyre = C3(0x141414);
    const tg = painted([
      [new THREE.BoxGeometry(2.4, 0.8, 1.0).translate(0.6, 1.05, 0), green], [new THREE.BoxGeometry(1.2, 0.5, 0.9).translate(1.4, 1.3, 0), rust],
      [new THREE.BoxGeometry(0.9, 0.12, 1.2).translate(-0.9, 1.3, 0), rust], [new THREE.BoxGeometry(0.1, 0.6, 0.5).translate(-0.8, 1.6, 0), rust],
      [new THREE.CylinderGeometry(0.05, 0.05, 1.0, 6).translate(1.6, 1.9, 0.25), tyre],
      ...[-1, 1].flatMap((s) => [
        [new THREE.CylinderGeometry(0.75, 0.75, 0.4, 16).rotateX(Math.PI / 2).translate(-0.6, 0.75, s * 0.8), tyre],
        [new THREE.CylinderGeometry(0.42, 0.42, 0.26, 12).rotateX(Math.PI / 2).translate(1.6, 0.42, s * 0.6), tyre],
      ]),
    ]);
    this.#cells(tractors.map((t) => ({ m: M(t.x, H(t.x, t.z) - 0.05, t.z, t.ry) })), tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.3 }), 'Tractor', { cast: this.shadows });
    for (const t of tractors) this.#collider(t.x + Math.cos(t.ry) * 0.4, H(t.x, t.z) + 0.9, t.z - Math.sin(t.ry) * 0.4, 3.6, 1.8, 2.1, t.ry);
    // wildflowers on the verges and meadows (not in the fields, the woods or on the road)
    // v2.5c: these were two crossed 0.35 × 0.4 m cards, untextured and painted one flat colour per instance – from more than
    // a few metres away each read as a stray floating red / violet / blue / white rectangle on the meadow slopes (they were
    // also set on the analytic height, up to 0.2 m above the drawn triangles). Now: green stems, a leaf, and three small
    // tinted heads (≈ 7 cm), only the heads take the instance colour; the stems start 6 cm below the drawn ground.
    const STEM = C3(0x7f8f4c), TUFT = [[0, 0], [0.09, 0.05], [-0.07, 0.07]];
    const flowerStem = painted([   // own mesh, NOT instance-tinted (one InstancedMesh colour multiplies every vertex)
      ...TUFT.map(([ox, oz], i) => [new THREE.CylinderGeometry(0.006, 0.009, 0.36 + i * 0.07, 3).translate(ox, (0.36 + i * 0.07) / 2 - 0.06, oz), STEM]),
      [new THREE.PlaneGeometry(0.05, 0.16).rotateZ(0.5).translate(0.03, 0.04, 0.01), STEM],
    ]);
    const flower = painted(TUFT.map(([ox, oz], i) => [new THREE.IcosahedronGeometry(0.035 + (i === 0 ? 0.012 : 0), 0).scale(1, 0.6, 1).translate(ox, 0.3 + i * 0.07, oz), C3(0xffffff)]));
    const hues = [0.0, 0.13, 0.78, 0.6, 0.15], flowers = [];
    for (let i = 0; i < 1400 * qf; i++) {
      const x = CITY.COUNTRY.x0 + 10 + r() * (CITY.COUNTRY.x1 - CITY.COUNTRY.x0 - 20), z = 258 + r() * (CITY.WOODS.z0 - 262);
      if (CITY.highwayDist(x, z) < CITY.HIGHWAY.half + 1 || CITY.FIELDS.some((f) => x > f.x0 - 1 && x < f.x1 + 1 && z > f.z0 - 1 && z < f.z1 + 1)) continue;
      if (fbm2D(x * 0.03, z * 0.03, 2, 77) < 0.48) continue;   // patches
      if (heroKeepOut(x, z, 1) || campKeepOut(x, z, 1)) continue;   // v2.5f: The Rusty Anchor · v2.5g: faction camps
      const s = 0.75 + r() * 0.5, h = hues[Math.floor(r() * hues.length)];
      flowers.push({ m: M(x, surfaceHeight(x, z), z, r() * 6.28, s, s, s), c: new THREE.Color().setHSL(h, h === 0.13 ? 0.1 : 0.55, h === 0.13 ? 0.95 : 0.62) });
    }
    const fMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 });
    this.#cells(flowers.map((f) => ({ m: f.m })), flowerStem, fMat, 'WildflowerStems', { crop: true });
    this.#cells(flowers, flower, fMat, 'Wildflowers', { crop: true });
  }

  // ------------------------------------------------------------------------ deep woods
  #woods() {
    const r = rng(2727), W = CITY.WOODS, H = this.heightAt, qf = this.qf;
    const pine = painted([
      [new THREE.CylinderGeometry(0.14, 0.24, 3, 6).translate(0, 1.5, 0), C3(0x3a2a1c)],
      ...Array.from({ length: 5 }, (_, i) => [new THREE.ConeGeometry(2.4 * (1 - i * 0.16), 2.8, 8).translate(0, 2.6 + i * 1.5, 0), new THREE.Color().setHSL(0.3, 0.32, 0.11 + i * 0.025)]),
    ]);
    const leafy = painted([
      [new THREE.CylinderGeometry(0.16, 0.28, 4.2, 6).translate(0, 2.1, 0), C3(0x4a3a2a)],
      [new THREE.IcosahedronGeometry(2.3, 1).translate(0, 5.0, 0), C3(0xffffff)], [new THREE.IcosahedronGeometry(1.7, 1).translate(1.3, 4.3, 0.6), C3(0xeeeeee)],
      [new THREE.IcosahedronGeometry(1.6, 1).translate(-1.1, 4.5, -0.7), C3(0xdddddd)],
    ]);
    const pines = [], leaves = [], logs = [];
    const step = 6.4 / Math.sqrt(qf);
    let cols = 0;
    for (let x = W.x0 + 2; x < W.x1 - 2; x += step) for (let z = W.z0 + 2; z < W.z1 - 2; z += step) {
      const jx = x + (r() - 0.5) * step * 0.8, jz = z + (r() - 0.5) * step * 0.8;
      const dRoad = CITY.highwayDist(jx, jz);
      if (dRoad < 11 + r() * 4) continue;
      if (CITY.CLEARINGS.some(([cx, cz, cr]) => Math.hypot(jx - cx, jz - cz) < cr + r() * 3)) continue;
      const edge = Math.min(jz - W.z0, W.z1 - jz) < 10 && r() < 0.5; if (edge) continue;   // ragged edge
      const y = H(jx, jz) - 0.2, s = 0.75 + r() * 0.6;
      if (fbm2D(jx * 0.02, jz * 0.02, 3, 91) > 0.5 || r() < 0.3) pines.push({ m: M(jx, y, jz, r() * 6.28, s, s * (0.9 + r() * 0.4), s) });
      else leaves.push({ m: M(jx, y, jz, r() * 6.28, s, s * (0.85 + r() * 0.3), s), c: new THREE.Color().setHSL(0.03 + r() * 0.12, 0.55 + r() * 0.2, 0.28 + r() * 0.12) });   // autumn reds → golds
      const near = dRoad < 40 || CITY.CLEARINGS.some(([cx, cz, cr]) => Math.hypot(jx - cx, jz - cz) < cr + 14);
      if (near && cols < 280) { this.#collider(jx, y + 2, jz, 0.5 * s, 4, 0.5 * s); cols++; }
    }
    const cast = this.shadows;
    this.#cells(pines, pine, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), 'WoodsPine', { cast });
    this.#cells(leaves, leafy, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true }), 'WoodsLeafy', { cast });
    // fallen logs (in the clearings and along the road edge of the woods)
    for (let i = 0; i < 24; i++) {
      const c = CITY.CLEARINGS[1 + (i % 3)], a = r() * 6.28, d = c[2] * (0.4 + r() * 0.5);
      const x = i < 15 ? c[0] + Math.cos(a) * d : CITY.highwayX(W.z0 + 10 + i * 5) + (i % 2 ? 1 : -1) * (14 + r() * 6), z = i < 15 ? c[1] + Math.sin(a) * d : W.z0 + 10 + i * 5;
      const ry = r() * 6.28, L = 3 + r() * 3;
      logs.push({ m: M(x, H(x, z) + 0.28, z, ry, 1, L, 1, 0, Math.PI / 2) });
      this.#collider(x, H(x, z) + 0.3, z, L, 0.6, 0.6, ry);
    }
    const log = new THREE.CylinderGeometry(0.28, 0.32, 1, 8);
    this.#cells(logs, log, new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.95 }), 'FallenLog', { cast });
    this.treeCount = pines.length + leaves.length;
  }

  // ------------------------------------------------------------------------ Pine Creek
  async #town() {
    const P = CITY.PINE_CREEK, S = CITY.CREEK_ST, W = CITY.TOWN_WALK, H = CITY.HIGHWAY, y = this.townY ?? this.heightAt(0, 700);
    const grp = new THREE.Group(); grp.name = 'PineCreek';
    const roadMat = this.scene.getObjectByName('Road')?.material ?? new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.9 });
    const walk = new THREE.MeshStandardMaterial({ color: 0x9c968a, roughness: 0.95 });
    const box = (mat, x0, x1, y0, y1, z0, z1) => { const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat); m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.receiveShadow = true; grp.add(m); return m; };
    box(roadMat, S.x0, S.x1, y - 0.2, y + 0.03, S.z - S.half, S.z + S.half).name = 'CreekStreet';
    for (const s of [-1, 1]) {   // sidewalks: along Route 9 (broken by Creek Street) and along Creek Street
      const xa = s * H.half, xb = s * (H.half + W);
      box(walk, Math.min(xa, xb), Math.max(xa, xb), y - 0.2, y + 0.15, P.z0, S.z - S.half - W);
      box(walk, Math.min(xa, xb), Math.max(xa, xb), y - 0.2, y + 0.15, S.z + S.half + W, P.z1);
      box(walk, S.x0, -H.half - W, y - 0.2, y + 0.15, S.z + s * S.half + (s < 0 ? -W : 0), S.z + s * S.half + (s < 0 ? 0 : W));
      box(walk, H.half + W, S.x1, y - 0.2, y + 0.15, S.z + s * S.half + (s < 0 ? -W : 0), S.z + s * S.half + (s < 0 ? 0 : W));
    }
    const paint = new THREE.MeshBasicMaterial({ color: 0xd6a640, fog: true, polygonOffset: true, polygonOffsetFactor: -2 });
    for (let x = S.x0 + 3; x < S.x1 - 3; x += 9) if (Math.abs(x) > H.half + 2) box(paint, x, x + 3, y + 0.03, y + 0.045, S.z - 0.07, S.z + 0.07);
    const zebra = new THREE.MeshBasicMaterial({ color: 0xd8d4c8, fog: true, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const zc of [S.z - S.half - 1.6, S.z + S.half + 1.6]) for (let x = -H.half + 0.4; x < H.half - 0.4; x += 1.1) box(zebra, x, x + 0.55, y + 0.035, y + 0.05, zc - 1.2, zc + 1.2);
    // vintage street lamps (instanced): along both sidewalks of Route 9 and Creek Street
    const lamp = painted([
      [new THREE.CylinderGeometry(0.07, 0.11, 4.2, 8).translate(0, 2.1, 0), C3(0x1f2a22)],
      [new THREE.CylinderGeometry(0.18, 0.18, 0.3, 8).translate(0, 0.15, 0), C3(0x1f2a22)],
      [new THREE.CylinderGeometry(0.28, 0.16, 0.5, 8).translate(0, 4.45, 0), C3(0xf1dfa8)],
      [new THREE.ConeGeometry(0.34, 0.3, 8).translate(0, 4.85, 0), C3(0x1f2a22)],
    ]);
    const lamps = [];
    for (let z = P.z0 + 6; z < P.z1; z += 16) if (Math.abs(z - S.z) > S.half + W + 1) for (const s of [-1, 1]) lamps.push([s * (H.half + W - 0.4), z]);
    for (let x = S.x0 + 8; x < S.x1; x += 16) if (Math.abs(x) > H.half + W + 3) for (const s of [-1, 1]) lamps.push([x, S.z + s * (S.half + W - 0.4)]);
    this.#cells(lamps.map(([x, z]) => ({ m: M(x, y + 0.15, z) })), lamp, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 }), 'TownLamp', { cast: this.shadows });
    for (const [x, z] of lamps) this.#collider(x, y + 1.5, z, 0.3, 3, 0.3);
    this.townLamps = lamps.map(([x, z]) => new THREE.Vector3(x, y + 4.5, z));
    // welcome sign
    const signM = signMaterialsX({ name: CITY.PINE_CREEK.name, sub: 'Gateway to the Deep Woods', bg: 0x2f5a3a, fg: 0xebe3c8 });   // v2.5: lettered, not a blank board
    const post = new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 0.9 });
    box(signM, 8.2, 8.4, this.heightAt(8.3, 656) + 1.2, this.heightAt(8.3, 656) + 2.6, 654.2, 657.8);
    for (const dz of [-1.5, 1.5]) box(post, 8.25, 8.35, this.heightAt(8.3, 656), this.heightAt(8.3, 656) + 1.3, 656 + dz - 0.05, 656 + dz + 0.05);
    this.#collider(8.3, this.heightAt(8.3, 656) + 1, 656, 0.3, 2.6, 3.8);
    grp.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    this.scene.add(grp); this.groups.push({ obj: grp, x: 0, z: (P.z0 + P.z1) / 2, r: 80 });
    // parked wrecks along the kerbs
    const cars = [[-2.6, 676, 0.02], [2.6, 700, Math.PI + 0.03], [-30, S.z - 2.4, Math.PI / 2], [38, S.z + 2.4, -Math.PI / 2], [2.6, 752, Math.PI - 0.05], [-48, S.z - 2.4, Math.PI / 2 + 0.06]];
    for (const [x, z, ry] of cars) {
      try {
        const c = await this.loader.load('./models/rusted_car.glb');
        c.scene.position.set(x, y + 0.03, z); c.scene.rotation.y = ry; this.scene.add(c.scene); c.scene.updateMatrixWorld(true);
        this.addCollider?.(c.scene); this.townCars = (this.townCars ?? 0) + 1;
      } catch { /* no wreck model */ }
    }
  }

  // ------------------------------------------------------------------------ loot crates
  async #crates() {
    const spots = [
      ...this.tractorSpots.map((t, i) => ({ key: `country:tractor${i}`, x: t.x + 2.6, z: t.z + 1.2, ry: t.ry, opts: { bias: 'fuel', label: 'the tractor\'s jerry cans' } })),
      ...(this.bales ?? []).slice(0, 2).map((b, i) => ({ key: `country:hay${i}`, x: b.x + 1.6, z: b.z, ry: 0.3, opts: { bias: 'food', label: 'the feed sacks' } })),
      ...CITY.CLEARINGS.slice(1).map(([x, z], i) => ({ key: `country:clearing${i}`, x: x + 2, z: z - 1.5, ry: i, opts: { premium: i === 0, bias: i === 0 ? null : 'mixed' } })),
      { key: 'country:lookout', x: CITY.LOOKOUT.x - 4, z: CITY.LOOKOUT.z + 3, ry: 0.4, opts: { bias: 'food', label: 'a picnic cooler' } },
    ];
    for (const s of spots) {
      try {
        const inst = await this.loader.load('./models/supply_crate.glb');
        inst.scene.position.set(s.x, this.heightAt(s.x, s.z), s.z); inst.scene.rotation.y = s.ry;
        this.scene.add(inst.scene); inst.scene.updateMatrixWorld(true); this.addCollider?.(inst.scene);
        this.crates.push({ key: s.key, obj: inst.scene, opts: s.opts });
      } catch { /* no crate model */ }
    }
  }

  // ------------------------------------------------------------------------ culling
  /** hide cells / features past `view` m of (px, pz); indoors (view is then the short indoor radius) the same rule */
  cull(px, pz, view) {
    let drawn = 0;
    for (const c of this.cells) {
      const v = Math.hypot(px - c.x, pz - c.z) - c.r <= view + (c.crop ? 0 : 20);
      if (c.inst.visible !== v) c.inst.visible = v;
      if (v) drawn += c.inst.count;
    }
    for (const g of this.groups) { const v = Math.hypot(px - g.x, pz - g.z) - g.r <= view; if (g.obj.visible !== v) g.obj.visible = v; }
    return drawn;
  }
}
