// Landscape.js – v3.1.0 (Phase D: natural landscape, Random worlds only): the county and the land along every road stop
// being open grass. A seeded planner lays out, within a band either side of the roads (what you see driving):
//   • hedgerows   – bushes and trees along both sides of the county roads, with gaps (noise), 4–7 m past the shoulder
//   • field parcels – a patchwork of ~110 × 80 m parcels (each region of ~600 m turned a little), edged with hedges or
//                   fences; inside: meadow with rocks, wild crop gone to seed (tall dry clumps), pasture with hay bales,
//                   or a few big lone trees
//   • woods       – noise-shaped woodland (pines, broadleaf, a few dead trees) with undergrowth, fallen logs and rocks
//   • boulders    – on the steeper slopes
//   • reeds       – along both banks of the Bramble River
// Kept clear: roads (+ shoulders), the river, towns, the Random city and its station, every point of interest, hero
// plot, faction camp and landmark, and Route 9 North's own woods / fields (Countryside.js does those).
// Cost: one InstancedMesh per kind (10) for the whole map, re-culled by distance with the shared cullInstanced (no
// per-cell meshes, no lights); counts scale with quality. Trunk colliders only near roads, capped by quality.
// Classic worlds don't build it (their county is unchanged).
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { fbm2D, rng } from './ProceduralTextures.js';
import { clearOfRoads } from './Environment.js';
import { heroKeepOut } from './HeroSites.js';
import { campKeepOut } from './FactionSites.js';
import { cullInstanced } from './Culling.js';

/** per quality tier: woods spacing (m), road band (m), max wild-crop parcels, collider cap, cull distance (m) */
export const LAND = {
  ultra: { step: 12, band: 170, crop: 1, cols: 250, far: 190, hedge: 9 },
  low:   { step: 10, band: 200, crop: 3, cols: 450, far: 230, hedge: 7.5 },
  high:  { step: 7.5, band: 240, crop: 6, cols: 800, far: 300, hedge: 6 },
};
export const KINDS = ['pine', 'leafy', 'dead', 'bush', 'rock', 'log', 'crop', 'bale', 'fence', 'reed'];

// ---------------------------------------------------------------------------------------------------------------------
// planner (pure: CityLayout + a height function) – returns { items: { kind: [{ x, z, ry, s, sy?, c? }] }, cols: [...] }
// ---------------------------------------------------------------------------------------------------------------------

/** chamfer distance (m) to the nearest road sample on a coarse grid over the world – used for the road band */
function roadDistance(cell = 16) {
  const B = CITY.WORLD_BOUNDS, nx = Math.ceil((B.x1 - B.x0) / cell) + 1, nz = Math.ceil((B.z1 - B.z0) / cell) + 1;
  const D = new Float32Array(nx * nz).fill(1e9);
  for (const r of CITY.ROADS) for (const p of r.samples ?? []) {
    const i = Math.round((p[0] - B.x0) / cell), j = Math.round((p[1] - B.z0) / cell);
    if (i >= 0 && j >= 0 && i < nx && j < nz) D[j * nx + i] = 0;
  }
  const a = cell, b = cell * Math.SQRT2;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let v = D[j * nx + i];
    if (i > 0) v = Math.min(v, D[j * nx + i - 1] + a);
    if (j > 0) { v = Math.min(v, D[(j - 1) * nx + i] + a); if (i > 0) v = Math.min(v, D[(j - 1) * nx + i - 1] + b); if (i < nx - 1) v = Math.min(v, D[(j - 1) * nx + i + 1] + b); }
    D[j * nx + i] = v;
  }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    let v = D[j * nx + i];
    if (i < nx - 1) v = Math.min(v, D[j * nx + i + 1] + a);
    if (j < nz - 1) { v = Math.min(v, D[(j + 1) * nx + i] + a); if (i < nx - 1) v = Math.min(v, D[(j + 1) * nx + i + 1] + b); if (i > 0) v = Math.min(v, D[(j + 1) * nx + i - 1] + b); }
    D[j * nx + i] = v;
  }
  return (x, z) => { const i = Math.round((x - B.x0) / cell), j = Math.round((z - B.z0) / cell); return i < 0 || j < 0 || i >= nx || j >= nz ? 1e9 : D[j * nx + i]; };
}

/** is (x, z) free for wild growth (m = clearance)? – everything the header lists as kept clear */
export function makeFree({ landmarks = CITY.OUTER_LANDMARKS, pois = CITY.POIS, flat = CITY.FLAT_ZONES, keep = [] } = {}) {   // keep: [{ x, z, R }] – v3.1.1 roadside places
  const W = CITY.WOODS, F = CITY.FIELDS;
  return (x, z, m = 2) => {
    const B = CITY.WORLD_BOUNDS; if (x < B.x0 + 20 || x > B.x1 - 20 || z < B.z0 + 20 || z > B.z1 - 20) return false;
    if (!clearOfRoads(x, z, m + 1)) return false;
    for (const Z of flat) if (CITY.inZone(Z, x, z, 14)) return false;
    if (CITY.inTown(x, z, 24) || CITY.inMillbrook(x, z, 24) || CITY.inOakridge(x, z, 24)) return false;
    if (x > W.x0 - 6 && x < W.x1 + 6 && z > W.z0 - 6 && z < W.z1 + 6) return false;
    for (const f of F) if (x > f.x0 - 6 && x < f.x1 + 6 && z > f.z0 - 6 && z < f.z1 + 6) return false;
    for (const P of pois) if (Math.hypot(x - P.x, z - P.z) < (P.kind === 'farm' ? 85 : 42)) return false;
    for (const L of landmarks) if (Math.hypot(x - L.x, z - L.z) < 30) return false;
    if (heroKeepOut(x, z, 8) || campKeepOut(x, z, 10)) return false;
    for (const K of keep) if (Math.hypot(x - K.x, z - K.z) < K.R + 6) return false;
    return true;
  };
}

export function planLandscape({ seed = 1, tier = 'low', heightAt = () => 0, keep = [], free = makeFree({ keep }) } = {}) {
  const T = LAND[tier] ?? LAND.low, R = rng((seed * 2654435761) >>> 0 || 7), items = Object.fromEntries(KINDS.map((k) => [k, []])), cols = [];
  // the world seed shifts every noise field, so each Random world gets its own woods, gaps and parcels
  const ox = ((seed * 7919) % 20011) * 0.731, oz = ((seed * 104729) % 19997) * 0.677;
  const N = (x, z, f, oct, sd) => fbm2D((x + ox) * f, (z + oz) * f, oct, sd), woodsW = (x, z) => N(x, z, 0.0035, 4, 23) + 0.35 * N(x, z, 0.011, 2, 29);
  const rd = roadDistance(), B = CITY.WORLD_BOUNDS, inBand = (x, z) => rd(x, z) < T.band || CITY.outsideCounty(x, z) === 0;
  const occ = new Map(), OC = 3;   // a coarse occupancy hash so nothing stands inside anything else
  const key = (x, z) => `${Math.floor(x / OC)},${Math.floor(z / OC)}`;
  const taken = (x, z, r) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of occ.get(`${Math.floor(x / OC) + a},${Math.floor(z / OC) + b}`) ?? []) if (Math.hypot(q[0] - x, q[1] - z) < r + q[2]) return true; return false; };
  const put = (k, x, z, r, o = {}) => {
    if (taken(x, z, r)) return false;
    (occ.get(key(x, z)) ?? occ.set(key(x, z), []).get(key(x, z))).push([x, z, r]);
    items[k].push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, ry: o.ry ?? R() * Math.PI * 2, s: o.s ?? 1, sy: o.sy, c: o.c });
    if (o.col) cols.push({ x, z, w: o.col[0], h: o.col[1], d: o.col[2] ?? o.col[0], ry: o.ry ?? 0, pri: o.pri ?? rd(x, z) });
    return true;
  };
  const tree = (x, z, big = 1) => {   // one tree of the local mix
    const u = R(), s = (0.75 + R() * 0.55) * big;
    const near = rd(x, z) < 70;
    if (u < 0.45) return put('pine', x, z, 1.6 * s, { s, sy: s * (0.9 + R() * 0.35), col: near ? [0.45 * s, 4] : null });
    if (u < 0.88) return put('leafy', x, z, 1.9 * s, { s, sy: s * (0.85 + R() * 0.3), c: leafColor(R), col: near ? [0.5 * s, 4] : null });
    return put('dead', x, z, 1.0 * s, { s, col: near ? [0.4 * s, 4] : null });
  };

  // 1) hedgerows along the county roads (not the old downtown / district streets – free() drops those spots)
  for (const r of CITY.ROADS) {
    const S = r.samples ?? []; if (S.length < 2) continue;
    let along = 0;
    for (let i = 1; i < S.length; i++) {
      const [ax, az] = S[i - 1], [bx, bz] = S[i], L = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / L, uz = (bz - az) / L;
      for (let t = (T.hedge - along % T.hedge); t < L; t += T.hedge) {
        const x0 = ax + ux * t, z0 = az + uz * t;
        for (const side of [-1, 1]) {
          if (N(x0 + side * 1375, z0, 0.008, 3, 17) < 0.44) continue;   // gaps (~⅓) – fields open up to the road (fbm2D is 0…1)
          const off = r.half + r.shoulder + 4.5 + R() * 2.5, x = x0 - uz * off * side, z = z0 + ux * off * side;
          if (!free(x, z, 1.5)) continue;
          const u = R();
          if (u < 0.55) put('bush', x, z, 1.1, { s: 0.8 + R() * 0.6, c: bushColor(R), col: [1.2, 1.4] });
          else tree(x, z);
        }
      }
      along += L;
    }
  }

  // 2) woods – noise-shaped woodland inside the band
  const st = T.step;
  for (let x = B.x0 + st; x < B.x1 - st; x += st) for (let z = B.z0 + st; z < B.z1 - st; z += st) {
    if (rd(x, z) > T.band) continue;
    const w = woodsW(x, z);
    if (w < WOODS_AT) continue;   // ~15 % of the land (fbm2D is 0…1 – measured percentiles: 50 % 0.68, 85 % 0.84)
    const jx = x + (R() - 0.5) * st * 0.9, jz = z + (R() - 0.5) * st * 0.9;
    if (w < WOODS_AT + 0.04 && R() < 0.55) continue;   // a thinner edge
    if (rd(jx, jz) < 14 || !free(jx, jz, 3)) continue;
    tree(jx, jz, 1 + Math.min(0.35, (w - WOODS_AT) * 3));
    const near = (k, r, o) => { const x = jx + (R() - 0.5) * st, z = jz + (R() - 0.5) * st; if (rd(x, z) > 12 && free(x, z, 2)) put(k, x, z, r, o); };
    if (R() < 0.38) near('bush', 1.0, { s: 0.7 + R() * 0.5, c: bushColor(R) });
    if (R() < 0.035) near('log', 2.2, { s: 0.8 + R() * 0.5, col: [3.6, 0.7, 0.7] });
    if (R() < 0.04) near('rock', 1.0, { s: 0.6 + R() * 0.9, col: [1.2, 1] });
  }

  // 3) field parcels in the open land of the band
  const PW = 110, PD = 80, REG = 600; let crop = 0;
  for (let rx = B.x0; rx < B.x1; rx += REG) for (let rz = B.z0; rz < B.z1; rz += REG) {
    const cx = rx + REG / 2, cz = rz + REG / 2, ang = (N(cx, cz, 0.002, 2, 31) - 0.5) * 1.2, c = Math.cos(ang), s = Math.sin(ang);
    for (let pu = -REG / 2; pu < REG / 2; pu += PW) for (let pv = -REG / 2; pv < REG / 2; pv += PD) {
      const mx = cx + c * (pu + PW / 2) + s * (pv + PD / 2), mz = cz - s * (pu + PW / 2) + c * (pv + PD / 2);
      if (!inBand(mx, mz) || woodsW(mx, mz) > WOODS_AT - 0.04) continue;   // woods there, or out of sight
      const h = hash2(Math.round(mx), Math.round(mz), seed), type = h < 0.32 ? 'meadow' : h < 0.5 ? 'crop' : h < 0.6 && rd(mx, mz) < 150 ? 'pasture' : h < 0.78 ? 'lone' : 'open';   // pastures only near a road (fences are many pieces)
      const P = (u, v) => [mx + c * u + s * v, mz - s * u + c * v];
      // edges: hedge (or fence round a pasture), with gaps
      for (const [u0, v0, u1, v1] of [[-PW / 2, -PD / 2, PW / 2, -PD / 2], [PW / 2, -PD / 2, PW / 2, PD / 2], [PW / 2, PD / 2, -PW / 2, PD / 2], [-PW / 2, PD / 2, -PW / 2, -PD / 2]]) {
        const fence = type === 'pasture', L = Math.hypot(u1 - u0, v1 - v0), stp = fence ? 6 : T.hedge, eang = Math.atan2(u1 - u0, v1 - v0) + ang;
        if (!fence && hash2(Math.round(u0 + mx), Math.round(v0 + mz), seed + 5) < 0.4) continue;   // not every edge has a hedge
        for (let t = stp / 2; t < L; t += stp) {
          const u = u0 + (u1 - u0) * t / L, v = v0 + (v1 - v0) * t / L, [x, z] = P(u, v);
          if (!fence && N(x, z, 0.03, 2, 37) < 0.4) continue;   // gaps in the hedge
          if (!free(x, z, 2)) continue;
          if (fence) put('fence', x, z, 0.3, { ry: eang, s: 1, col: rd(x, z) < 60 ? [0.15, 1.2, 6] : null });
          else if (R() < 0.7) put('bush', x, z, 1.0, { s: 0.8 + R() * 0.5, c: bushColor(R) }); else tree(x, z);
        }
      }
      // inside
      if (type === 'meadow') { for (let k = 0, n = 2 + Math.floor(R() * 4); k < n; k++) { const [x, z] = P((R() - 0.5) * PW * 0.8, (R() - 0.5) * PD * 0.8); if (free(x, z, 2)) put('rock', x, z, 1.0, { s: 0.5 + R() * 1.1, col: [1.1, 1] }); } }
      else if (type === 'crop' && crop < T.crop && rd(mx, mz) < 160) {
        crop++;
        for (let u = -PW / 2 + 4; u < PW / 2 - 4; u += 3.0) for (let v = -PD / 2 + 4; v < PD / 2 - 4; v += 2.6) {
          if (R() < 0.12) continue;
          const [x, z] = P(u + (R() - 0.5) * 0.8, v + (R() - 0.5) * 0.8); if (!free(x, z, 1)) continue;
          items.crop.push({ x, z, ry: R() * 6.28, s: 0.8 + R() * 0.5, c: cropColor(R) });   // no occupancy: crop is soft
        }
      } else if (type === 'pasture') { for (let k = 0, n = 3 + Math.floor(R() * 6); k < n; k++) { const [x, z] = P((R() - 0.5) * PW * 0.7, (R() - 0.5) * PD * 0.7); if (free(x, z, 2)) put('bale', x, z, 1.0, { s: 0.9 + R() * 0.2, col: [1.5, 1.5] }); } }
      else if (type === 'lone') { for (let k = 0, n = 1 + Math.floor(R() * 3); k < n; k++) { const [x, z] = P((R() - 0.5) * PW * 0.6, (R() - 0.5) * PD * 0.6); if (free(x, z, 4)) tree(x, z, 1.45 + R() * 0.3); } }
    }
  }

  // 4) boulders on the steeper slopes
  for (let x = B.x0 + 30; x < B.x1 - 30; x += 30) for (let z = B.z0 + 30; z < B.z1 - 30; z += 30) {
    if (rd(x, z) > T.band) continue;
    const jx = x + (R() - 0.5) * 24, jz = z + (R() - 0.5) * 24;
    const g = Math.hypot(heightAt(jx + 3, jz) - heightAt(jx - 3, jz), heightAt(jx, jz + 3) - heightAt(jx, jz - 3)) / 6;
    if (g < 0.22 || R() < 0.4 || !free(jx, jz, 3)) continue;
    for (let k = 0, n = 1 + Math.floor(R() * 3); k < n; k++) put('rock', jx + (R() - 0.5) * 5, jz + (R() - 0.5) * 5, 1.2, { s: 0.7 + R() * 1.4, col: [1.4, 1.2] });
  }

  // 5) reeds along both banks of the river (inside the band)
  const RV = CITY.RIVER;
  for (let z = CITY.COUNTY.z0 - 150; z < CITY.COUNTY.z1 + 150; z += 2.6) for (const side of [-1, 1]) {
    if (R() < 0.25) continue;
    const x = CITY.riverX(z) + side * (RV.half + 0.6 + R() * 2.2);
    if (!inBand(x, z)) continue;
    const q = CITY.roadQuery(x, z); if (q && q.d < q.road.half + q.road.shoulder + 10) continue;   // not on a bridge's approach
    if (CITY.inMillbrook(x, z, 8)) continue;
    items.reed.push({ x, z, ry: R() * 6.28, s: 0.7 + R() * 0.6, c: reedColor(R) });
  }

  // trunk colliders: the ones nearest a road first, up to the tier's cap
  cols.sort((a, b) => a.pri - b.pri);
  return { items, cols: cols.slice(0, T.cols), tier };
}

const WOODS_AT = 0.84;
function hash2(x, z, s) { let h = (x * 374761393 + z * 668265263 + s * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
const leafColor = (R) => { const u = R(); return u < 0.55 ? [0.25 + R() * 0.1, 0.42 + R() * 0.14, 0.17 + R() * 0.06] : u < 0.85 ? [0.5 + R() * 0.2, 0.36 + R() * 0.12, 0.13] : [0.36, 0.3, 0.2]; };   // greens, autumn golds, a few dying
const bushColor = (R) => [0.2 + R() * 0.12, 0.33 + R() * 0.14, 0.14 + R() * 0.06];
const cropColor = (R) => [0.62 + R() * 0.14, 0.52 + R() * 0.12, 0.3 + R() * 0.08];
const reedColor = (R) => [0.42 + R() * 0.12, 0.45 + R() * 0.1, 0.24];

// ---------------------------------------------------------------------------------------------------------------------
// runtime: meshes, colliders, culling
// ---------------------------------------------------------------------------------------------------------------------

/** merge non-indexed geometries with a flat vertex colour each (no addons needed) */
function painted(parts) {
  let n = 0; const gs = parts.map(([g, c]) => { g = g.index ? g.toNonIndexed() : g; n += g.attributes.position.count; return [g, c]; });
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3); let o = 0;
  for (const [g, c] of gs) { const p = g.attributes.position.array; pos.set(p, o * 3); for (let i = 0; i < p.length / 3; i++) col.set(c, (o + i) * 3); o += p.length / 3; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3)); out.computeVertexNormals();
  return out;
}
const W = [1, 1, 1];
/** a dead tree that can't be mistaken for a pole: a leaning, forked trunk and crooked limbs at different heights / angles */
function deadTree() {
  const g = [0.36, 0.33, 0.3], d = [0.27, 0.24, 0.22], parts = [[new THREE.CylinderGeometry(0.12, 0.3, 3.4, 6).translate(0, 1.7, 0), d]];
  parts.push([new THREE.CylinderGeometry(0.06, 0.13, 2.6, 5).rotateZ(0.32).translate(-0.42, 4.4, 0), g], [new THREE.CylinderGeometry(0.05, 0.12, 2.3, 5).rotateZ(-0.42).rotateY(0.6).translate(0.42, 4.2, 0.2), g]);   // the fork
  for (const [h, a, tilt, L] of [[2.2, 0.4, 1.0, 1.7], [2.7, 2.5, 1.1, 1.4], [3.1, 4.3, 0.9, 1.5], [4.9, 1.4, 1.2, 1.0], [5.2, 3.6, 1.0, 0.9], [1.6, 5.4, 1.25, 1.1]]) {
    parts.push([new THREE.CylinderGeometry(0.025, 0.06, L, 4).translate(0, L / 2, 0).rotateZ(-tilt).rotateY(a).translate(0, h, 0), g]);
  }
  return painted(parts);
}
function geometries() {
  const brown = [0.24, 0.17, 0.11], grey = [0.42, 0.41, 0.39];
  return {
    pine: painted([[new THREE.CylinderGeometry(0.13, 0.22, 3, 6).translate(0, 1.5, 0), brown], ...[0, 1, 2, 3].map((i) => [new THREE.ConeGeometry(2.2 * (1 - i * 0.18), 2.6, 7).translate(0, 2.6 + i * 1.45, 0), [0.1 + i * 0.015, 0.2 + i * 0.025, 0.12]])]),
    leafy: painted([[new THREE.CylinderGeometry(0.16, 0.27, 4, 6).translate(0, 2, 0), brown], [new THREE.IcosahedronGeometry(2.2, 1).translate(0, 4.9, 0), W], [new THREE.IcosahedronGeometry(1.6, 1).translate(1.2, 4.2, 0.6), W], [new THREE.IcosahedronGeometry(1.5, 1).translate(-1.1, 4.4, -0.6), W]]),
    dead: deadTree(),   // v3.1.1: a forked, crooked snag with six limbs – the old two-branch one read as a utility pole
    bush: painted([[new THREE.IcosahedronGeometry(0.9, 0).translate(0, 0.6, 0), W], [new THREE.IcosahedronGeometry(0.7, 0).translate(0.6, 0.5, 0.2), W], [new THREE.IcosahedronGeometry(0.6, 0).translate(-0.5, 0.45, -0.3), W]]),
    rock: painted([[new THREE.DodecahedronGeometry(0.8, 0).scale(1.2, 0.7, 1).translate(0, 0.3, 0), grey]]),
    log: painted([[new THREE.CylinderGeometry(0.28, 0.32, 3.6, 7).rotateZ(Math.PI / 2).translate(0, 0.28, 0), [0.28, 0.21, 0.15]]]),
    crop: painted([0, 1.05, 2.1].map((a) => [new THREE.PlaneGeometry(1.3, 1.25).translate(0, 0.62, 0).rotateY(a), W])),
    bale: painted([[new THREE.CylinderGeometry(0.75, 0.75, 1.2, 10).rotateX(Math.PI / 2).translate(0, 0.75, 0), [0.7, 0.6, 0.34]]]),
    fence: painted([...[-3, 0].map((z) => [new THREE.BoxGeometry(0.12, 1.2, 0.12).translate(0, 0.6, z), [0.36, 0.28, 0.2]]), [new THREE.BoxGeometry(0.06, 0.1, 6).translate(0, 0.95, 0), [0.4, 0.32, 0.22]], [new THREE.BoxGeometry(0.06, 0.1, 6).translate(0, 0.5, 0), [0.4, 0.32, 0.22]]]),   // a 6 m run: posts every 3 m
    reed: painted([0, 0.8, 1.6, 2.4].map((a, i) => [new THREE.PlaneGeometry(0.5, 1.3 + (i % 2) * 0.3).translate(0, 0.65, 0).rotateY(a), W])),
  };
}

export class Landscape {
  /** @param {object} o { scene, controller, heightAt, seed, tier ('ultra' | 'low' | 'high'), shadows } */
  constructor(o) { Object.assign(this, o); this.meshes = []; this.count = 0; }

  build() {
    const t0 = performance.now();
    const plan = planLandscape({ seed: this.seed, tier: this.tier, heightAt: this.heightAt, keep: this.keep ?? [] });
    const G = geometries(), cast = new Set(['pine', 'leafy', 'dead']);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    const soft = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide, alphaTest: 0 });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const skip = this.tier === 'ultra' ? new Set(['dead', 'log', 'crop', 'reed']) : new Set();   // Ultra Low: 6 kinds at most → ≤ 6 draw calls in the county
    for (const k of KINDS) {
      const list = plan.items[k]; if (!list.length || skip.has(k)) continue;
      const im = new THREE.InstancedMesh(G[k], k === 'crop' || k === 'reed' ? soft : mat, list.length);
      im.name = `Landscape_${k}_NoCol`; im.castShadow = !!this.shadows && cast.has(k); im.receiveShadow = k !== 'crop' && k !== 'reed';
      const mats = [], origins = [], colors = [];
      list.forEach((it, i) => {
        const y = this.heightAt(it.x, it.z) - (k === 'rock' ? 0.25 * it.s : k === 'log' ? 0.05 : 0.15);
        const tilt = k === 'dead' || k === 'crop' || k === 'reed' ? 0.12 : 0;
        m.compose(p.set(it.x, y, it.z), q.setFromEuler(e.set((Math.random() - 0.5) * tilt, it.ry, (Math.random() - 0.5) * tilt, 'YXZ')), sc.set(it.s, it.sy ?? it.s, it.s));
        mats.push(m.clone()); origins.push(new THREE.Vector3(it.x, y, it.z));
        colors.push(it.c ? new THREE.Color(...it.c) : new THREE.Color(1, 1, 1));
        im.setMatrixAt(i, m); im.setColorAt(i, colors[i]);
      });
      im.userData.cull = { mats, origins, colors }; im.frustumCulled = false; im.count = 0; im.visible = false;
      this.scene.add(im); this.meshes.push(im); this.count += list.length;
    }
    // trunk / rock / bale / fence colliders near the roads (capped)
    const tag = 'landscape';
    for (const c of plan.cols) {
      const y = this.heightAt(c.x, c.z), cs = Math.cos(c.ry), sn = Math.sin(c.ry);
      const mx = new THREE.Matrix4().compose(p.set(c.x, y, c.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.ry), sc.set(1, 1, 1));
      const box = new THREE.Box3(new THREE.Vector3(-c.w / 2, 0, -c.d / 2), new THREE.Vector3(c.w / 2, c.h, c.d / 2));
      const reach = Math.hypot(Math.abs(cs * c.w) + Math.abs(sn * c.d), Math.abs(sn * c.w) + Math.abs(cs * c.d)) / 2 + 1;
      this.controller?.colliders?.push({ box, matrix: mx.clone(), inverse: mx.clone().invert(), top: y + c.h, bottom: y, cx: c.x, cz: c.z, reach, ramp: null, tag });
    }
    this.cols = plan.cols.length;
    this.ms = Math.round(performance.now() - t0);
    this.far = (LAND[this.tier] ?? LAND.low).far;
    return this;
  }

  /** distance rule – from main.js updateCulling with the camera and view distance (indoors: nothing) */
  cull(px, pz, view, indoor = false) {
    const far = indoor ? 0 : Math.min(view + 40, this.far);
    let n = 0; for (const im of this.meshes) n += cullInstanced(im, px, pz, im.name.includes('crop') || im.name.includes('reed') || im.name.includes('bush') ? Math.min(far, 140) : far);
    this.drawn = n; return n;
  }

  get summary() { return `landscape ${this.drawn ?? 0}/${this.count}`; }
}
