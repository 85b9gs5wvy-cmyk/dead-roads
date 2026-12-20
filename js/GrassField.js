// GrassField.js – v2.5c: mobile-safe streamed grass for the open ground outside the district.
//
// Environment.buildGrass() only ever covered the district (CITY.BOUNDS ± 25 m); the spawn farm, the meadows and the
// slopes between the towns were bare ground texture. This adds instanced clumps there, streamed round the camera:
//   • one InstancedMesh per 24 m cell, sharing Environment's clump geometry + wind material (one shader, no new textures);
//   • only cells within `radius` exist (48 m on phones, 96 m on desktop) – at most one cell is built per update, far
//     cells go back to a pool (InstancedMesh objects are reused, so no GPU buffer churn while you walk or drive);
//   • castShadow is always false, receiveShadow only on desktop tiers with a ≥ 1024 shadow map – no per-blade shadows;
//   • each cell has a real bounding sphere, so the renderer frustum-culls it; the whole field hides indoors;
//   • never on roads (+1 m verge), in crop fields, in buildings or their lots, on foundation pads, in claimed-base / landmark
//     footprints (the exclusion rects main.js builds) or inside an enterable interior – see #blocked();
//   • every clump stands on the DRAWN ground (Environment.surfaceHeight), 3 cm sunk, so none float on slopes.
// Placement is deterministic per cell (seeded by its coordinates), so a cell that streams back looks the same.
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { surfaceHeight, onFoundation } from './Environment.js';
import { fbm2D } from './ProceduralTextures.js';

export const GRASS_FIELD = { cell: 24, radiusMobile: 48, radiusDesktop: 96, verge: 1.0 };

function seeded(i, j) {   // small LCG seeded from the cell index
  let s = (Math.imul(i | 0, 73856093) ^ Math.imul(j | 0, 19349663) ^ 0x5bd1e995) >>> 0; if (!s) s = 1;
  return () => ((s = Math.imul(s, 1664525) + 1013904223 >>> 0) / 4294967296);
}

export class GrassField {
  /**
   * @param {object} o
   * @param {THREE.Scene} o.scene
   * @param {object} o.env           Environment (after buildGrass: grassGeo, grassMat, grassShadows)
   * @param {object} o.quality       Q (grass count, mobile)
   * @param {Array}  [o.exclusions]  xz rects {x0,x1,z0,z1} – buildings, crates, the safehouse yard props …
   * @param {Function} [o.footprints] () => xz rects of the enterable interiors (they stream; read when a cell builds)
   */
  constructor({ scene, env, quality = {}, exclusions = [], footprints = null }) {
    this.scene = scene; this.env = env; this.Q = quality;
    this.exclusions = exclusions; this.footprints = footprints;
    this.mobile = !!quality.mobile;
    this.radius = this.mobile ? GRASS_FIELD.radiusMobile : GRASS_FIELD.radiusDesktop;
    // clumps per 24 m cell: scales with the tier's grass budget (ultralow 1800 → 60 … high 48000 → 200)
    this.perCell = Math.round(200 * Math.min(1, Math.max(0.3, (quality.grass ?? 0) / 48000)));
    this.enabled = !!env?.grassGeo && (quality.grass ?? 0) > 0;
    this.group = new THREE.Group(); this.group.name = 'GrassField';
    this.cells = new Map();   // "i,j" -> { inst, x, z }
    this.pool = [];
    this.stats = { built: 0, live: 0, clumps: 0 };
    const D = CITY.BOUNDS;
    this.skip = { x0: D.x0 - 25, x1: D.x1 + 25, z0: D.z0 - 25, z1: D.z1 + 25 };   // buildGrass already fills this
    this.core = { x0: -400, x1: 400, z0: -400, z1: 880 };                            // the detailed ground mesh
    if (this.enabled) scene.add(this.group);
  }

  /** per frame (cheap when nothing changes): px/pz = camera, indoor hides the lot */
  update(px, pz, indoor = false) {
    if (!this.enabled) return;
    this.group.visible = !indoor;
    if (indoor) return;
    const C = GRASS_FIELD.cell, R = this.radius;
    // drop far cells
    for (const [k, c] of this.cells) if (Math.hypot(c.x - px, c.z - pz) > R + C) this.#release(k, c);
    // build the nearest missing cell (one per call)
    const ci = Math.floor(px / C), cj = Math.floor(pz / C), n = Math.ceil(R / C);
    let best = null, bd = Infinity;
    for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) {
      const k = `${i},${j}`; if (this.cells.has(k)) continue;
      const x = (i + 0.5) * C, z = (j + 0.5) * C, d = Math.hypot(x - px, z - pz);
      if (d > R + C * 0.5 || d >= bd || !this.#wanted(i, j)) continue;
      best = { i, j, k, x, z }; bd = d;
    }
    if (best) this.#build(best);
  }

  #wanted(i, j) {
    const C = GRASS_FIELD.cell, x0 = i * C, z0 = j * C, x1 = x0 + C, z1 = z0 + C, K = this.core, S = this.skip;
    if (x1 <= K.x0 || x0 >= K.x1 || z1 <= K.z0 || z0 >= K.z1) return false;
    if (x0 >= S.x0 && x1 <= S.x1 && z0 >= S.z0 && z1 <= S.z1) return false;
    return true;
  }

  /** true where no clump may grow */
  #blocked(x, z, rects, lots) {
    const S = this.skip; if (x > S.x0 && x < S.x1 && z > S.z0 && z < S.z1) return true;
    const surf = CITY.surfaceAt(x, z);
    if (surf !== 'country' && surf !== 'lot') return true;                       // street / alley / sidewalk / outside
    const v = GRASS_FIELD.verge;
    const rq = CITY.roadQuery(x, z); if (rq && rq.d <= rq.road.half + v) return true;
    if (z >= CITY.HIGHWAY.z0 && CITY.highwayDist(x, z) <= CITY.HIGHWAY.half + v) return true;
    if (CITY.FIELDS.some((f) => x > f.x0 - 0.5 && x < f.x1 + 0.5 && z > f.z0 - 0.5 && z < f.z1 + 0.5)) return true;
    if (CITY.insideBuilding(x, z, 0.4)) return true;
    for (const L of lots) if (CITY.inLot(L, x, z, 0.4)) return true;
    for (const e of rects) if (x > e.x0 && x < e.x1 && z > e.z0 && z < e.z1) return true;
    if (onFoundation(x, z, 0.5)) return true;
    return false;
  }

  #build({ i, j, k, x: cx, z: cz }) {
    const C = GRASS_FIELD.cell, x0 = i * C, z0 = j * C, pad = 2;
    const hit = (e) => e.x1 > x0 - pad && e.x0 < x0 + C + pad && e.z1 > z0 - pad && e.z0 < z0 + C + pad;
    const rects = this.exclusions.filter(hit);
    try { for (const e of this.footprints?.() ?? []) if (hit(e)) rects.push(e); } catch { /* interiors not ready */ }
    const lots = (this._lots ??= CITY.districtLots?.() ?? []).filter((L) => Math.hypot(L.x - cx, L.z - cz) < C + 30);
    const r = seeded(i, j), env = this.env;
    const inst = this.pool.pop() ?? new THREE.InstancedMesh(env.grassGeo, env.grassMat, this.perCell);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color(), green = new THREE.Color(0x6f7a3a), straw = new THREE.Color(0xa89a62), brown = new THREE.Color(0x6b5a3a);
    let n = 0;
    for (let t = 0; t < this.perCell * 3 && n < this.perCell; t++) {
      const x = x0 + r() * C, z = z0 + r() * C;
      if (r() > 0.35 + 0.65 * Math.min(1, Math.max(0, (fbm2D(x * 0.06, z * 0.06, 3, 77) - 0.25) / 0.3))) continue;   // patchy, as in the district
      if (this.#blocked(x, z, rects, lots)) continue;
      const sc = 0.55 + r() * 0.7, tall = 0.5 + r() * 0.9;
      p.set(x, surfaceHeight(x, z) - 0.03, z); q.setFromAxisAngle(up, r() * 6.28); s.set(sc, sc * tall, sc);
      inst.setMatrixAt(n, m.compose(p, q, s));
      col.copy(green).lerp(straw, Math.min(1, Math.max(0, r() * 0.7 + 0.4 * fbm2D(x * 0.04, z * 0.04, 2, 8)))).lerp(brown, r() * 0.25);
      inst.setColorAt(n, col);
      n++;
    }
    inst.count = n;
    inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = false; inst.receiveShadow = !!env.grassShadows; inst.name = 'GrassField_NoCol';
    inst.boundingSphere = null; if (n) inst.computeBoundingSphere?.();
    inst.visible = n > 0;
    this.group.add(inst);
    this.cells.set(k, { inst, x: cx, z: cz, n });
    this.stats.built++; this.stats.live = this.cells.size; this.stats.clumps += n;
  }

  #release(k, c) {
    this.group.remove(c.inst); this.pool.push(c.inst); this.cells.delete(k);
    this.stats.live = this.cells.size; this.stats.clumps -= c.n;
  }

  /** drop every cell (e.g. after a big teleport the nearest rebuild first) */
  reset() { for (const [k, c] of this.cells) this.#release(k, c); }
}
