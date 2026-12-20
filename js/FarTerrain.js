// FarTerrain.js – v2.1: the open world beyond the county (±2600 m), streamed around the player.
//   The detailed core ground (Environment, x −400…400 × z −400…880) stays as it is. Everything else is cut into 160 m
//   chunks on the same lattice, generated from terrainHeight() only when they come within view distance + one chunk:
//     • LOD 0 (5 m grid) near you, LOD 1 (10 m) further out – rebuilt when a chunk crosses the boundary
//     • 3 m skirts on every edge hide the cracks between LODs and against the core grid
//     • the core ground material + groundColor(), so the seam is invisible
//     • pines on the ridges, scattered broadleaf trees and rocks in the meadows – one InstancedMesh per kind per chunk,
//       sharing one geometry / material set; trunk colliders only on LOD 0 chunks (tagged, removed with the chunk)
//   At most one chunk is built per frame (≈2–3 ms) and chunks past the view distance are disposed (GPU buffers freed).
// v2.5:
//   • bands (WorldBands.js) – Highway Belt, Farmland Basin (hedgerow oaks + hay rolls), Highland Ridges (pines + boulders),
//     Outer Quarantine Rim (thinning woods + the quarantine fence on the world edge, gaps where the highways leave)
//   • slope grounding – trees / rocks / hay / fence posts sit on the LOWEST ground under their footprint, not the centre
//   • ahead-of-velocity pre-warming – update(px, pz, view, vx, vz): chunks are queued by distance to where you will be in
//     ~3.5 s, and the ring around that point is requested too, so driving at speed never outruns the builder
//   • a cheap horizon skirt – one static mesh (≈1.2 k triangles) of low fogged hills outside the world edge, so the land
//     never ends in a cliff against the sky
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CITY from './CityLayout.js';
import { terrainHeight, groundColor, ridgeMask, clearOfRoads } from './Environment.js';
import { campKeepOut } from './FactionSites.js';   // v2.5g
import { heroKeepOut } from './HeroSites.js';   // v2.5f
import { fbm2D } from './ProceduralTextures.js';
import { bandAt, BANDS, edgeDist, FENCE_INSET } from './WorldBands.js';
import { signMaterialsZ } from './TownSigns.js';

const SIZE = 160, OX = -400, OZ = -400;                 // chunk lattice, aligned with the core grid's edges
const CORE = { x0: -400, x1: 400, z0: -400, z1: 880 };
const STEP = [5, 10], LOD0 = 420;                       // metres between vertices per LOD; LOD 0 within this distance

function painted(parts) {
  const geos = parts.map(([g, c]) => {
    g = g.index ? g.toNonIndexed() : g; if (g.attributes.uv) g.deleteAttribute('uv');
    const n = g.attributes.position.count, col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
  });
  const g = mergeGeometries(geos); g.computeVertexNormals(); return g;
}
const hash = (i, j, k = 0) => { let h = (i * 374761393 + j * 668265263 + k * 2246822519) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export class FarTerrain {
  /** @param {object} o { scene, material, controller, quality, shadows } */
  constructor(o) {
    Object.assign(this, o);
    this.chunks = new Map(); this.queue = [];
    const W = CITY.WORLD_BOUNDS;
    this.i0 = Math.floor((W.x0 - OX) / SIZE); this.i1 = Math.ceil((W.x1 - OX) / SIZE) - 1;
    this.j0 = Math.floor((W.z0 - OZ) / SIZE); this.j1 = Math.ceil((W.z1 - OZ) / SIZE) - 1;
    this.qf = THREE.MathUtils.clamp((this.quality?.grass ?? 26000) / 48000, 0.3, 1);
    // shared flora (one geometry + material per kind, reused by every chunk)
    this.geo = {
      pine: painted([[new THREE.CylinderGeometry(0.16, 0.26, 3, 6).translate(0, 1.5, 0), new THREE.Color(0x3a2a1c)],
        ...Array.from({ length: 4 }, (_, i) => [new THREE.ConeGeometry(2.6 * (1 - i * 0.19), 3.0, 7).translate(0, 2.7 + i * 1.7, 0), new THREE.Color().setHSL(0.31, 0.34, 0.1 + i * 0.026)])]),
      oak: painted([[new THREE.CylinderGeometry(0.2, 0.32, 3.6, 6).translate(0, 1.8, 0), new THREE.Color(0x4a3a2a)],
        [new THREE.IcosahedronGeometry(2.6, 0).translate(0, 4.6, 0), new THREE.Color(0x46602e)], [new THREE.IcosahedronGeometry(1.9, 0).translate(1.3, 4.0, 0.7), new THREE.Color(0x3e5a28)]]),
      rock: (() => { const g = new THREE.DodecahedronGeometry(1, 0); g.scale(1.2, 0.7, 1); g.computeVertexNormals(); return g; })(),
      hay: (() => { const g = new THREE.CylinderGeometry(0.75, 0.75, 1.3, 10); g.rotateZ(Math.PI / 2); g.translate(0, 0.72, 0); return g; })(),
      post: new THREE.BoxGeometry(0.14, 2.6, 0.14).translate(0, 1.3, 0),
      wire: new THREE.BoxGeometry(1, 0.035, 0.035),
      sign: new THREE.BoxGeometry(1.5, 0.75, 0.05),
    };
    this.mat = {
      flora: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
      rock: new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95, flatShading: true }),
      hay: new THREE.MeshStandardMaterial({ color: 0xc9a85e, roughness: 0.95 }),
      post: new THREE.MeshStandardMaterial({ color: 0x5d5a55, roughness: 0.7, metalness: 0.35 }),
      wire: new THREE.MeshStandardMaterial({ color: 0x8a8780, roughness: 0.6, metalness: 0.5 }),
      sign: signMaterialsZ({ top: 'COUNTY ORDER', name: 'Quarantine', sub: 'No entry · no exit · shoot on sight', bg: 0xc9a227, fg: 0x1c1a16 }),
    };
    this.stats = { built: 0, disposed: 0, prewarmed: 0 };
    this.vel = { x: 0, z: 0 };
    this.#horizon();
  }

  #inCore(i, j) { const x0 = OX + i * SIZE, z0 = OZ + j * SIZE; return x0 >= CORE.x0 && x0 + SIZE <= CORE.x1 && z0 >= CORE.z0 && z0 + SIZE <= CORE.z1; }

  /** call every frame with the camera position, the view distance and (v2.5, optional) the camera velocity in m/s */
  update(px, pz, view, vx = 0, vz = 0) {
    // v2.5: where you will be in ~3.5 s (at most 160 m ahead) – chunks there are wanted and built first
    const sp = Math.hypot(vx, vz), look = sp > 4 ? Math.min(3.5, 160 / sp) : 0, ax = px + vx * look, az = pz + vz * look;
    const R = view + SIZE, n = Math.ceil(R / SIZE), want = new Set();
    const centres = look ? [[px, pz], [ax, az]] : [[px, pz]];
    for (const [ox, oz] of centres) {
      const ci = Math.floor((ox - OX) / SIZE), cj = Math.floor((oz - OZ) / SIZE);
      for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) {
        if (i < this.i0 || i > this.i1 || j < this.j0 || j > this.j1 || this.#inCore(i, j)) continue;
        const key = `${i},${j}`; if (want.has(key)) continue;
        const cx = OX + (i + 0.5) * SIZE, cz = OZ + (j + 0.5) * SIZE;
        const dNow = Math.hypot(cx - px, cz - pz) - SIZE * 0.7, dAhead = Math.hypot(cx - ax, cz - az) - SIZE * 0.7;
        if (Math.min(dNow, dAhead) > R) continue;
        // LOD from the nearer of now / ahead, so a chunk you are driving into is built at full detail once
        const lod = Math.min(dNow, dAhead) < LOD0 ? 0 : 1; want.add(key);
        const c = this.chunks.get(key);
        if (!c || c.lod > lod || (c.lod < lod && dNow > LOD0 + SIZE)) this.queue.push({ key, i, j, lod, d: look ? Math.min(dNow, dAhead * 0.8) : dNow, ahead: dNow > R });
      }
    }
    for (const [key, c] of this.chunks) if (!want.has(key)) this.#dispose(key, c);
    // build the nearest pending chunk (one per frame)
    if (this.queue.length) {
      this.queue.sort((a, b) => a.d - b.d);
      const q = this.queue.shift(); this.queue.length = 0;
      const old = this.chunks.get(q.key);
      if (!old || old.lod !== q.lod) { const c = this.#build(q.i, q.j, q.lod); if (old) this.#dispose(q.key, old); this.chunks.set(q.key, c); if (q.ahead) this.stats.prewarmed++; }
    }
  }

  #build(i, j, lod) {
    const step = STEP[lod], n = SIZE / step + 1, x0 = OX + i * SIZE, z0 = OZ + j * SIZE;
    const vcount = n * n + 4 * n;                                           // grid + skirt rings
    const P = new Float32Array(vcount * 3), U = new Float32Array(vcount * 2), C = new Float32Array(vcount * 3);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const x = x0 + a * step, z = z0 + b * step, k = b * n + a, surf = CITY.surfaceAt(x, z);
      P[k * 3] = x; P[k * 3 + 1] = terrainHeight(x, z) - (surf === 'street' ? 0.05 : 0); P[k * 3 + 2] = z;
      U[k * 2] = x / 7; U[k * 2 + 1] = -z / 7; groundColor(x, z, C, k * 3);
    }
    const idx = [];
    for (let b = 0; b < n - 1; b++) for (let a = 0; a < n - 1; a++) { const p = b * n + a, q = p + 1, r = p + n, s = r + 1; idx.push(p, r, q, q, r, s); }
    // skirts: each edge's vertices copied 3 m down, stitched to the edge
    const edges = [Array.from({ length: n }, (_, a) => a), Array.from({ length: n }, (_, a) => (n - 1) * n + a), Array.from({ length: n }, (_, b) => b * n), Array.from({ length: n }, (_, b) => b * n + n - 1)];
    let base = n * n;
    for (const [e, ring] of edges.entries()) {
      for (let t = 0; t < n; t++) { const s = ring[t], d = base + t; P[d * 3] = P[s * 3]; P[d * 3 + 1] = P[s * 3 + 1] - 3; P[d * 3 + 2] = P[s * 3 + 2]; U[d * 2] = U[s * 2]; U[d * 2 + 1] = U[s * 2 + 1]; C.set([C[s * 3], C[s * 3 + 1], C[s * 3 + 2]], d * 3); }
      for (let t = 0; t < n - 1; t++) { const a = ring[t], b = ring[t + 1], c = base + t, d = base + t + 1; if (e === 0 || e === 3) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
      base += n;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
    const grp = new THREE.Group(); grp.name = `FarChunk_${i}_${j}`;
    const mesh = new THREE.Mesh(g, this.material); mesh.name = 'Terrain'; mesh.receiveShadow = true; grp.add(mesh);
    // flora: deterministic per chunk (the same trees come back every time)
    const tag = `far:${i},${j}`, cols = [];
    const lists = { pine: [], oak: [], rock: [], hay: [], post: [], wire: [], sign: [] }, _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
    // v2.5: the chunk's band (sampled at its centre and corners – a chunk on a boundary mixes both) scales the scatter
    const cb = bandAt(x0 + SIZE / 2, z0 + SIZE / 2), F0 = BANDS[cb].flora;
    const tries = Math.round((lod ? 70 : 140) * this.qf * Math.max(0.5, F0.tries));
    // lowest ground under a footprint of radius rr (slope grounding: nothing floats on its downhill side)
    const low = (x, z, rr) => Math.min(terrainHeight(x, z), terrainHeight(x + rr, z), terrainHeight(x - rr, z), terrainHeight(x, z + rr), terrainHeight(x, z - rr));
    for (let t = 0; t < tries; t++) {
      const x = x0 + hash(i, j, t * 3) * SIZE, z = z0 + hash(i, j, t * 3 + 1) * SIZE, r = hash(i, j, t * 3 + 2);
      if (CITY.outsideCounty(x, z) < 40 || !clearOfRoads(x, z, 5) || Math.abs(z - CITY.ashZ(x)) < CITY.ASH_RIVER.half + 6) continue;
      if (CITY.POIS.some((P) => Math.hypot(P.x - x, P.z - z) < 45)) continue;
      if (heroKeepOut(x, z, 6) || campKeepOut(x, z, 6)) continue;   // v2.5f: no trees / rocks in a hero plot · v2.5g: or a faction camp
      if (edgeDist(x, z) < FENCE_INSET + 6) continue;                                  // keep the fence line clear
      const F = BANDS[bandAt(x, z)].flora;
      if (hash(i, j, t * 3 + 7) > F.tries / Math.max(0.5, F0.tries) + 0.001) continue;   // this sample's own band density
      const ridge = ridgeMask(x, z), meadow = fbm2D(x * 0.004, z * 0.004, 2, 95);
      let kind = r < F.rock ? 'rock' : ridge > 0.35 || meadow > F.pine ? 'pine' : meadow > F.oak ? 'oak' : null;
      if (!kind && F.hay && meadow < 0.38 && r < F.rock + F.hay) kind = 'hay';        // Farmland Basin: hay rolls in the open fields
      if (!kind) continue;
      const s = kind === 'rock' ? 0.6 + r * 6 : kind === 'hay' ? 1 : 0.8 + hash(t, i, j) * 0.7;
      const y = kind === 'rock' ? low(x, z, 0.8 * s) - 0.3 * s : kind === 'hay' ? low(x, z, 0.8) - 0.04 : low(x, z, 0.35 * s) - 0.15;
      lists[kind].push(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, r * 40, 0)), _s.set(s, kind === 'rock' ? s * (0.6 + r) : s, s)).clone());
      if (lod === 0 && kind !== 'hay' && (kind !== 'rock' || s > 1.4) && cols.length < 70) cols.push([x, y, z, kind === 'rock' ? 1.6 * s : 0.5 * s, kind === 'rock' ? s : 4]);
      if (lod === 0 && kind === 'hay' && cols.length < 70) cols.push([x, y, z, 1.4, 1.5]);
    }
    if (edgeDist(x0 + SIZE / 2, z0 + SIZE / 2) < SIZE) this.#fence(x0, z0, lists);   // v2.5: the quarantine fence on the world edge
    for (const [kind, list] of Object.entries(lists)) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(this.geo[kind], this.mat[kind] ?? (kind === 'rock' ? this.mat.rock : this.mat.flora), list.length);
      list.forEach((m, k) => im.setMatrixAt(k, m)); im.computeBoundingSphere(); im.castShadow = !!this.shadows && lod === 0 && kind !== 'wire'; im.receiveShadow = true; im.name = `Far_${kind}_NoCol`;
      grp.add(im);
    }
    this.scene.add(grp);
    let colGroup = null;
    if (cols.length && this.controller) {
      colGroup = new THREE.Group(); colGroup.name = 'FarColliders';
      for (const [x, y, z, w, h] of cols) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), new THREE.MeshBasicMaterial()); c.visible = false; c.position.set(x, y + h / 2, z); colGroup.add(c); }
      this.scene.add(colGroup); colGroup.updateMatrixWorld(true); this.controller.addColliders(colGroup, tag);
    }
    this.stats.built++;
    return { grp, mesh, lod, tag, colGroup };
  }

  /** v2.5: posts every 6 m on the world edge (FENCE_INSET inside it), two wires, a notice every ~60 m; gaps at roads */
  #fence(x0, z0, lists) {
    const W = CITY.WORLD_BOUNDS, x1 = x0 + SIZE, z1 = z0 + SIZE, inset = FENCE_INSET, STEP_F = 6;
    const lines = [];
    if (x0 <= W.x0 + inset && x1 > W.x0 + inset) lines.push({ fixed: 'x', v: W.x0 + inset, a: z0, b: z1, ry: Math.PI / 2 });
    if (x0 <= W.x1 - inset && x1 > W.x1 - inset) lines.push({ fixed: 'x', v: W.x1 - inset, a: z0, b: z1, ry: -Math.PI / 2 });
    if (z0 <= W.z0 + inset && z1 > W.z0 + inset) lines.push({ fixed: 'z', v: W.z0 + inset, a: x0, b: x1, ry: 0 });
    if (z0 <= W.z1 - inset && z1 > W.z1 - inset) lines.push({ fixed: 'z', v: W.z1 - inset, a: x0, b: x1, ry: Math.PI });
    const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
    for (const L of lines) {
      const lo = Math.max(L.a, (L.fixed === 'x' ? W.z0 : W.x0) + inset), hi = Math.min(L.b, (L.fixed === 'x' ? W.z1 : W.x1) - inset);
      const at = (t) => (L.fixed === 'x' ? [L.v, t] : [t, L.v]);
      let prev = null;
      for (let t = Math.ceil(lo / STEP_F) * STEP_F; t <= hi; t += STEP_F) {
        const [x, z] = at(t);
        if (!clearOfRoads(x, z, 2) || CITY.roadQuery(x, z)?.d < 12) { prev = null; continue; }   // highways leave the world here
        const y = Math.min(terrainHeight(x, z), terrainHeight(x + 0.3, z + 0.3), terrainHeight(x - 0.3, z - 0.3)) - 0.25;
        lists.post.push(_m.compose(_p.set(x, y, z), _q.identity(), _s.set(1, 1, 1)).clone());
        if (prev) {   // two wires, pitched to follow the slope between the posts
          const dx = x - prev.x, dz = z - prev.z, dy = y - prev.y, len = Math.hypot(dx, dz);
          _e.set(0, -Math.atan2(dz, dx), Math.atan2(dy, len), 'YZX'); _q.setFromEuler(_e);
          for (const hh of [1.25, 2.25]) lists.wire.push(_m.compose(_p.set((x + prev.x) / 2, (y + prev.y) / 2 + hh, (z + prev.z) / 2), _q, _s.set(Math.hypot(len, dy), 1, 1)).clone());
          if (Math.round(t / STEP_F) % 10 === 5) {   // a notice hung between two posts, facing into the county
            _q.setFromEuler(_e.set(0, L.ry, 0));
            lists.sign.push(_m.compose(_p.set((x + prev.x) / 2, (y + prev.y) / 2 + 1.75, (z + prev.z) / 2), _q, _s.set(1, 1, 1)).clone());
          }
        }
        prev = { x, y, z };
      }
    }
  }

  /** v2.5: low hills beyond the world edge – a square ring of 4 strips (48 × 5 vertices each), fogged, built once */
  #horizon() {
    const W = CITY.WORLD_BOUNDS, rings = [0, 120, 420, 900, 1600], segs = 48, P = [], C = [], I = [];
    const col = new THREE.Color(), tmp = new Float32Array(3);
    const side = (ax, az, bx, bz, nx, nz) => {
      const base = P.length / 3;
      for (let r = 0; r < rings.length; r++) for (let k = 0; k <= segs; k++) {
        const t = k / segs, ex = ax + (bx - ax) * t, ez = az + (bz - az) * t, off = rings[r];
        const x = ex + nx * off, z = ez + nz * off;
        const edgeY = terrainHeight(THREE.MathUtils.clamp(ex - nx * 4, W.x0, W.x1), THREE.MathUtils.clamp(ez - nz * 4, W.z0, W.z1));
        const hill = 30 + 140 * fbm2D(x * 0.0012 + 3.1, z * 0.0012 - 1.7, 3, 77);
        const k01 = r === 0 ? 0 : Math.min(1, off / 900);
        P.push(x, r === 0 ? edgeY - 1.5 : edgeY + (hill - edgeY) * k01 * k01 * (3 - 2 * k01), z);
        groundColor(ex - nx * 4, ez - nz * 4, tmp, 0); col.setRGB(tmp[0], tmp[1], tmp[2]).lerp(new THREE.Color(0x3d4a36), k01 * 0.7);
        C.push(col.r, col.g, col.b);
      }
      for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < segs; k++) {
        const a = base + r * (segs + 1) + k, b = a + 1, c = a + segs + 1, d = c + 1;
        I.push(a, c, b, b, c, d);
      }
    };
    const m = 1600;   // corners overlap so the ring has no gaps
    side(W.x0 - m, W.z0, W.x1 + m, W.z0, 0, -1); side(W.x0 - m, W.z1, W.x1 + m, W.z1, 0, 1);
    side(W.x0, W.z0 - m, W.x0, W.z1 + m, -1, 0); side(W.x1, W.z0 - m, W.x1, W.z1 + m, 1, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
    g.computeVertexNormals(); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    mesh.name = 'HorizonSkirt_NoCol'; mesh.receiveShadow = false; mesh.castShadow = false; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
    this.horizon = mesh; this.scene.add(mesh);
  }

  #dispose(key, c) {
    this.scene.remove(c.grp); c.mesh.geometry.dispose();          // flora geometry / materials are shared – only the instance buffers go
    for (const o of c.grp.children) if (o.isInstancedMesh) o.dispose?.();
    if (c.colGroup) { this.controller.removeColliders(c.tag); this.scene.remove(c.colGroup); c.colGroup.traverse((o) => o.geometry?.dispose()); }
    this.chunks.delete(key); this.stats.disposed++;
  }

  get summary() { let l0 = 0; for (const c of this.chunks.values()) if (!c.lod) l0++; return `far ${this.chunks.size} (${l0} near)`; }
}
