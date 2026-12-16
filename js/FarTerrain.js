// FarTerrain.js – v2.1: the open world beyond the county (±2600 m), streamed around the player.
//   The detailed core ground (Environment, x −400…400 × z −400…880) stays as it is. Everything else is cut into 160 m
//   chunks on the same lattice, generated from terrainHeight() only when they come within view distance + one chunk:
//     • LOD 0 (5 m grid) near you, LOD 1 (10 m) further out – rebuilt when a chunk crosses the boundary
//     • 3 m skirts on every edge hide the cracks between LODs and against the core grid
//     • the core ground material + groundColor(), so the seam is invisible
//     • pines on the ridges, scattered broadleaf trees and rocks in the meadows – one InstancedMesh per kind per chunk,
//       sharing one geometry / material set; trunk colliders only on LOD 0 chunks (tagged, removed with the chunk)
//   At most one chunk is built per frame (≈2–3 ms) and chunks past the view distance are disposed (GPU buffers freed).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CITY from './CityLayout.js';
import { terrainHeight, groundColor, ridgeMask, clearOfRoads } from './Environment.js';
import { fbm2D } from './ProceduralTextures.js';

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
    };
    this.mat = {
      flora: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
      rock: new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95, flatShading: true }),
    };
    this.stats = { built: 0, disposed: 0 };
  }

  #inCore(i, j) { const x0 = OX + i * SIZE, z0 = OZ + j * SIZE; return x0 >= CORE.x0 && x0 + SIZE <= CORE.x1 && z0 >= CORE.z0 && z0 + SIZE <= CORE.z1; }

  /** call every frame with the camera position and the view distance */
  update(px, pz, view) {
    const R = view + SIZE, ci = Math.floor((px - OX) / SIZE), cj = Math.floor((pz - OZ) / SIZE), n = Math.ceil(R / SIZE);
    const want = new Set();
    for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) {
      if (i < this.i0 || i > this.i1 || j < this.j0 || j > this.j1 || this.#inCore(i, j)) continue;
      const cx = OX + (i + 0.5) * SIZE, cz = OZ + (j + 0.5) * SIZE, d = Math.hypot(cx - px, cz - pz) - SIZE * 0.7;
      if (d > R) continue;
      const lod = d < LOD0 ? 0 : 1, key = `${i},${j}`; want.add(key);
      const c = this.chunks.get(key);
      if (!c || c.lod !== lod) this.queue.push({ key, i, j, lod, d });
    }
    for (const [key, c] of this.chunks) if (!want.has(key)) this.#dispose(key, c);
    // build the nearest pending chunk (one per frame)
    if (this.queue.length) {
      this.queue.sort((a, b) => a.d - b.d);
      const q = this.queue.shift(); this.queue.length = 0;
      const old = this.chunks.get(q.key);
      if (!old || old.lod !== q.lod) { const c = this.#build(q.i, q.j, q.lod); if (old) this.#dispose(q.key, old); this.chunks.set(q.key, c); }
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
    const lists = { pine: [], oak: [], rock: [] }, _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
    const tries = Math.round((lod ? 70 : 140) * this.qf);
    for (let t = 0; t < tries; t++) {
      const x = x0 + hash(i, j, t * 3) * SIZE, z = z0 + hash(i, j, t * 3 + 1) * SIZE, r = hash(i, j, t * 3 + 2);
      if (CITY.outsideCounty(x, z) < 40 || !clearOfRoads(x, z, 5) || Math.abs(z - CITY.ashZ(x)) < CITY.ASH_RIVER.half + 6) continue;
      if (CITY.POIS.some((P) => Math.hypot(P.x - x, P.z - z) < 45)) continue;
      const ridge = ridgeMask(x, z), meadow = fbm2D(x * 0.004, z * 0.004, 2, 95);
      const kind = r < 0.12 ? 'rock' : ridge > 0.35 || meadow > 0.62 ? 'pine' : meadow > 0.5 ? 'oak' : null;
      if (!kind) continue;
      const s = kind === 'rock' ? 0.6 + r * 6 : 0.8 + hash(t, i, j) * 0.7, y = terrainHeight(x, z) - (kind === 'rock' ? 0.3 * s : 0.2);
      lists[kind].push(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, r * 40, 0)), _s.set(s, kind === 'rock' ? s * (0.6 + r) : s, s)).clone());
      if (lod === 0 && (kind !== 'rock' || s > 1.4) && cols.length < 70) cols.push([x, y, z, kind === 'rock' ? 1.6 * s : 0.5 * s, kind === 'rock' ? s : 4]);
    }
    for (const [kind, list] of Object.entries(lists)) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(this.geo[kind], kind === 'rock' ? this.mat.rock : this.mat.flora, list.length);
      list.forEach((m, k) => im.setMatrixAt(k, m)); im.computeBoundingSphere(); im.castShadow = !!this.shadows && lod === 0; im.receiveShadow = true; im.name = `Far_${kind}_NoCol`;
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

  #dispose(key, c) {
    this.scene.remove(c.grp); c.mesh.geometry.dispose();          // flora geometry / materials are shared – only the instance buffers go
    for (const o of c.grp.children) if (o.isInstancedMesh) o.dispose?.();
    if (c.colGroup) { this.controller.removeColliders(c.tag); this.scene.remove(c.colGroup); c.colGroup.traverse((o) => o.geometry?.dispose()); }
    this.chunks.delete(key); this.stats.disposed++;
  }

  get summary() { let l0 = 0; for (const c of this.chunks.values()) if (!c.lod) l0++; return `far ${this.chunks.size} (${l0} near)`; }
}
