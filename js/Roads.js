// Roads.js – v2.0 county roads: the perimeter loop highway, County Road 1 to the south crossroads, Mill Valley Road
// (east, over the Bramble River) and Oakridge Hill Road (west). Asphalt ribbons follow the graded profile from
// Environment (countyRoadHeight), with gravel shoulders, a dashed yellow centre line and white edge lines. Bridges get
// a concrete deck, girders, a pier and railings (solid to vehicles and the player). The river is a water ribbon.
// Everything is split into ~64 m chunks: the renderer frustum-culls them and cull() hides chunks past the view distance.
// Repeated bits (dashes, railing posts, reflector posts) are InstancedMesh per chunk.
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { countyRoadHeight, riverWaterY, groundHeight } from './Environment.js';

const CHUNK = 32;   // samples per chunk (2 m each → 64 m)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const M = (x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, sy, sz));

export class Roads {
  /** @param {object} o { scene, env, addCollider(mesh), shadows } */
  constructor(o) { Object.assign(this, o); this.chunks = []; }

  build() {
    const roadMat = this.scene.getObjectByName('Road')?.material ?? new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.9 });
    const gravel = new THREE.MeshStandardMaterial({ map: this.env?.tex?.dirt?.map ?? null, color: 0x9a9080, roughness: 1 });
    const paint = (c) => new THREE.MeshBasicMaterial({ color: c, fog: true, polygonOffset: true, polygonOffsetFactor: -2 });
    const white = paint(0xd8d4c8), yellow = paint(0xd6a640);
    const concrete = new THREE.MeshStandardMaterial({ color: 0x8c8880, roughness: 0.92 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9a9c9e, roughness: 0.45, metalness: 0.75 });
    const dash = new THREE.PlaneGeometry(0.14, 3); dash.rotateX(-Math.PI / 2);
    const post = new THREE.BoxGeometry(0.12, 1.1, 0.12), rail = new THREE.BoxGeometry(0.07, 0.3, 1);
    for (const r of CITY.ROADS) {
      const S = r.samples, n = S.length;
      const Y = (i) => countyRoadHeight(r, i);
      const dir = (i) => { const a = S[Math.max(0, i - 1)], b = S[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
      const inBridge = (i) => r.bridges.some((b) => Math.abs(S[i][2] - b.s) < b.span / 2);
      for (let c0 = 0; c0 < n - 1; c0 += CHUNK) {
        const c1 = Math.min(n - 1, c0 + CHUNK), grp = new THREE.Group(); grp.name = `Road_${r.id}_${c0}`;
        const ribbon = (o0, o1, lift, mat, name) => {
          const pos = [], uv = [], idx = [];
          for (let i = c0; i <= c1; i++) {
            const [tx, tz] = dir(i), nx = tz, nz = -tx, y = Y(i) + lift;
            for (const o of [o0, o1]) { pos.push(S[i][0] + nx * o, y, S[i][1] + nz * o); uv.push(o / 4, S[i][2] / 4); }
          }
          for (let k = 0; k < c1 - c0; k++) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
          g.setIndex(idx); g.computeVertexNormals();
          if (g.attributes.normal.getY(0) < 0) { g.setIndex(idx.map((v, k) => idx[k - (k % 3) + 2 - (k % 3)])); g.computeVertexNormals(); }
          const m = new THREE.Mesh(g, mat); m.name = name; m.receiveShadow = true; grp.add(m); return m;
        };
        ribbon(-r.half, r.half, 0.04, roadMat, 'CountyRoad');
        ribbon(-r.half - r.shoulder, -r.half, 0.03, gravel, 'CountyShoulder_NoCol'); ribbon(r.half, r.half + r.shoulder, 0.03, gravel, 'CountyShoulder_NoCol');
        for (const s of [-1, 1]) ribbon(s * (r.half - 0.3) - 0.06, s * (r.half - 0.3) + 0.06, 0.05, white, 'EdgeLine_NoCol');
        // dashes every 9 m (a solid pair over bridges)
        const items = [];
        for (let i = c0; i < c1; i++) {
          if (Math.round(S[i][2]) % 9 !== 0 && !inBridge(i)) continue;
          const [tx, tz] = dir(i); items.push(M(S[i][0], Y(i) + 0.055, S[i][1], Math.atan2(tx, tz)));
        }
        if (items.length) { const im = new THREE.InstancedMesh(dash, yellow, items.length); items.forEach((m, k) => im.setMatrixAt(k, m)); im.name = 'CentreLine_NoCol'; im.computeBoundingSphere(); grp.add(im); }
        // reflector posts on the loop: every 40 m, both sides
        const refl = [];
        if (r.loop) for (let i = c0; i < c1; i++) if (Math.round(S[i][2]) % 40 === 0 && !inBridge(i)) for (const s of [-1, 1]) {
          const [tx, tz] = dir(i), o = s * (r.half + r.shoulder + 0.4), x = S[i][0] + tz * o, z = S[i][1] - tx * o;
          refl.push(M(x, groundHeight(x, z) + 0.5, z, Math.atan2(tx, tz), 1, 0.9, 1));
        }
        if (refl.length) { const im = new THREE.InstancedMesh(post, new THREE.MeshStandardMaterial({ color: 0xe8e4dc, roughness: 0.6 }), refl.length); refl.forEach((m, k) => im.setMatrixAt(k, m)); im.name = 'ReflectorPost_NoCol'; im.computeBoundingSphere(); grp.add(im); }
        const mid = S[(c0 + c1) >> 1];
        this.scene.add(grp); this.chunks.push({ obj: grp, x: mid[0], z: mid[1], r: CHUNK + 8 });
      }
      // bridges
      for (const b of r.bridges) {
        const grp = new THREE.Group(); grp.name = `Bridge_${r.id}`;
        const i0 = Math.max(0, b.i - Math.round(b.span / 4)), i1 = Math.min(n - 1, b.i + Math.round(b.span / 4));
        const y = Y(b.i), W = r.half + r.shoulder;
        const posts = [], rails = [];
        for (let i = i0; i < i1; i++) {
          const [tx, tz] = dir(i), ry = Math.atan2(tx, tz), L = Math.hypot(S[i + 1][0] - S[i][0], S[i + 1][1] - S[i][1]) + 0.05;
          const cx = (S[i][0] + S[i + 1][0]) / 2, cz = (S[i][1] + S[i + 1][1]) / 2;
          const deck = new THREE.Mesh(new THREE.BoxGeometry(2 * W + 0.6, 0.7, L), concrete); deck.position.set(cx, y - 0.33, cz); deck.rotation.y = ry; deck.receiveShadow = true; grp.add(deck);
          for (const s of [-1, 1]) {
            const ox = s * (W + 0.15), px = cx + tz * ox, pz = cz - tx * ox;
            const curb = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, L), concrete); curb.position.set(px, y + 0.15, pz); curb.rotation.y = ry; grp.add(curb);
            posts.push(M(px, y + 0.85, pz, ry)); rails.push(M(px, y + 1.25, pz, ry, 1, 1, L)); rails.push(M(px, y + 0.75, pz, ry, 1, 1, L));
            if (i % 3 === 0) {   // rail collider every 6 m
              const col = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.5, 6.2), new THREE.MeshBasicMaterial()); col.visible = false; col.name = 'BridgeRail';
              col.position.set(px, y + 0.75, pz); col.rotation.y = ry; this.scene.add(col); col.updateMatrixWorld(true); this.addCollider?.(col);
            }
          }
          if (i === b.i) {   // a pier down to the river bed + two steel girders under the deck
            const bed = riverWaterY(b.z) - 1.6, h = y - 0.7 - bed;
            if (h > 0.5) { const pier = new THREE.Mesh(new THREE.BoxGeometry(2 * W - 1, h, 1.4), concrete); pier.position.set(cx, bed + h / 2, cz); pier.rotation.y = ry; grp.add(pier); }
          }
        }
        for (const s of [-1, 1]) {
          const [tx, tz] = dir(b.i), ox = s * (W - 1.2), L = (i1 - i0) * 2;
          const g = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.9, L), metal); g.position.set(S[b.i][0] + tz * ox, y - 1.1, S[b.i][1] - tx * ox); g.rotation.y = Math.atan2(tx, tz); grp.add(g);
        }
        const ip = new THREE.InstancedMesh(post, metal, posts.length); posts.forEach((m, k) => ip.setMatrixAt(k, m)); ip.name = 'BridgePost_NoCol'; ip.computeBoundingSphere(); grp.add(ip);
        const ir = new THREE.InstancedMesh(rail, metal, rails.length); rails.forEach((m, k) => ir.setMatrixAt(k, m)); ir.name = 'BridgeRail_NoCol'; ir.computeBoundingSphere(); grp.add(ir);
        grp.traverse((o) => { if (o.isMesh) { o.castShadow = !!this.shadows; o.receiveShadow = true; } });
        this.scene.add(grp); this.chunks.push({ obj: grp, x: b.x, z: b.z, r: 30 });
      }
    }
    this.#river();
    return this;
  }

  #river() {
    const R = CITY.RIVER, W = CITY.WORLD_BOUNDS;
    const mat = new THREE.MeshStandardMaterial({ color: 0x1f3a3c, roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.88, depthWrite: false });
    mat.name = 'RiverWater';
    for (let z0 = W.z0; z0 < W.z1; z0 += 64) {
      const pos = [], idx = [];
      const z1 = Math.min(W.z1, z0 + 64);
      for (let z = z0, k = 0; z <= z1 + 0.01; z += 4, k++) {
        const x = CITY.riverX(z), y = riverWaterY(z);
        pos.push(x - R.half - 3, y, z, x + R.half + 3, y, z);
        if (k) { const a = (k - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      if (g.attributes.normal.getY(0) < 0) { g.setIndex(idx.map((v, k) => idx[k - (k % 3) + 2 - (k % 3)])); g.computeVertexNormals(); }
      const m = new THREE.Mesh(g, mat); m.name = 'River_NoCol'; m.renderOrder = 2; m.receiveShadow = true;
      this.scene.add(m); this.chunks.push({ obj: m, x: CITY.riverX((z0 + z1) / 2), z: (z0 + z1) / 2, r: 40 });
    }
  }

  /** hide chunks past `view` m from (px, pz) */
  cull(px, pz, view) {
    for (const c of this.chunks) { const v = Math.hypot(px - c.x, pz - c.z) - c.r <= view + 30; if (c.obj.visible !== v) c.obj.visible = v; }
  }
}
