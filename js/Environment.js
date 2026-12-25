// Environment.js
// Rural apocalyptic street: rolling terrain, cracked asphalt road, dirt shoulders,
// overgrown wind-blown grass, telephone poles + sagging wires, dead trees,
// distant pine line, broken fence, a smoke column and drifting dust.
// v1.5.7: cullView() – skyline, pines, dead trees and grass cells past the render distance get visible = false;
// indoors the grass, pines, skyline and smoke go entirely. Grass is built as ~40 m cells (one InstancedMesh each,
// shared geometry + material) so far / off-screen cells are skipped. On Low / Medium only trees, fence and poles
// within ~25 m cast shadows.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PT from './ProceduralTextures.js';
import * as CITY from './CityLayout.js';   // v1.1 urban district
import { packInstances, makeShadowTwin, cullInstanced } from './Culling.js';
import { heroKeepOut } from './HeroSites.js';   // v2.6.2.1: hero plots keep their flat pads under the road shaping

const GRASS_CELL = 40;   // v1.5.7: metres per grass chunk

const { fbm2D, smoothstep, rng } = PT;

// -------------------------------------------------------------------------------------
// Terrain height (shared by meshes, props and the player controller)
// -------------------------------------------------------------------------------------
const pads = []; // flattened building pads {x, z, r0, r1}
export function addFlatPad(x, z, r0, r1, y = 0) { pads.push({ x, z, r0, r1, y }); }   // v1.7: y = level to flatten to
/** v3.0.8b: a building's exact footprint (local rect F, rotated ry, +0.5 m) kept level at y, blending out over `blend` m.
 *  Applied AFTER the road cut / fill in terrainHeight – a round pad was re-sloped by the road blend within 18 m of a road,
 *  so a gas station's forecourt corners hung up to 1.25 m over the falling ground. */
const footPads = [];
export function addFootPad(x, z, ry, F, y, blend = 3) { footPads.push({ x, z, c: Math.cos(ry), s: Math.sin(ry), x0: F.x0 - 0.5, x1: F.x1 + 0.5, z0: F.z0 - 0.5, z1: F.z1 + 0.5, y, b: blend, R: Math.hypot(Math.max(-F.x0, F.x1), Math.max(-F.z0, F.z1)) + blend + 1 }); }

// v1.7 countryside: rolling hills north of downtown, the valley under the lookout, gentler fields, and Route 9 graded
// into the slopes (a smoothed height profile along the centre line, blended out over ~14 m either side)
function countryRaw(x, z) {
  let h = (fbm2D(x * 0.0085, z * 0.0085, 4, 11) - 0.45) * 24 * smoothstep(252, 320, z);
  const V = CITY.VALLEY, dv = Math.hypot(x - V.x, z - V.z);
  h -= V.depth * Math.exp(-(dv * dv) / (2 * V.r * V.r));                                  // the valley east of the lookout
  for (const f of CITY.FIELDS) {                                                           // fields: hills flattened to a third
    const dx = Math.max(f.x0 - x, 0, x - f.x1), dz = Math.max(f.z0 - z, 0, z - f.z1);
    h *= 0.35 + 0.65 * smoothstep(0, 18, Math.hypot(dx, dz));
  }
  return h;
}
let _roadY = null;   // [z0, step, heights] – built once
function roadProfile() {
  if (_roadY) return _roadY;
  const z0 = CITY.HIGHWAY.z0 - 20, step = 2, n = Math.ceil((CITY.COUNTRY.z1 + 20 - z0) / step) + 1;
  let ys = new Float32Array(n);
  for (let i = 0; i < n; i++) { const z = z0 + i * step; ys[i] = countryRaw(CITY.highwayX(z), z) * (1 - CITY.cityMask(CITY.highwayX(z), z)); }
  const it = Math.round((CITY.PINE_CREEK.z0 - 12 - z0) / step);                           // v1.7: Pine Creek is level
  for (let i = it + 1; i < n; i++) ys[i] = ys[it];
  for (let pass = 0; pass < 3; pass++) {                                                   // ±16 m moving average, three times
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = -8; k <= 8; k++) { const j = i + k; if (j >= 0 && j < n) { s += ys[j]; c++; } } out[i] = s / c; }
    ys = out;
  }
  for (let i = 0; i < n; i++) ys[i] *= smoothstep(CITY.HIGHWAY.z0, CITY.HIGHWAY.z0 + 24, z0 + i * step);   // level with Main Avenue
  { const iz = Math.round((CITY.PINE_CREEK.z0 - 16 - z0) / step), F = ys[iz];               // v1.9: the road is already at town level where Pine Creek's
    for (let i = iz; i < n; i++) ys[i] = F; }                                                //       levelling starts – no ramp into town
  const G = 0.075 * step;                                                                  // grade limit (~7.5 %), both ways
  for (let r = 0; r < 4; r++) {
    for (let i = 1; i < n; i++) ys[i] = Math.min(ys[i - 1] + G, Math.max(ys[i - 1] - G, ys[i]));
    for (let i = n - 2; i >= 0; i--) ys[i] = Math.min(ys[i + 1] + G, Math.max(ys[i + 1] - G, ys[i]));
  }
  return (_roadY = { z0, step, ys });
}
export function roadHeight(z) {
  const R = roadProfile(), f = (z - R.z0) / R.step, i = Math.max(0, Math.min(R.ys.length - 2, Math.floor(f))), t = Math.min(1, Math.max(0, f - i));
  return R.ys[i] * (1 - t) + R.ys[i + 1] * t;
}

/** v1.7: the level Pine Creek is built on */
export function townY() { return roadHeight(CITY.PINE_CREEK.z0 + 40); }

let _rawMill = false, _millY, _rawOak = false, _oakY;
/** v2.0: the level Oakridge is built on (up in the ridges) */
export function oakY() {
  if (_oakY === undefined) { _rawOak = true; const P = CITY.OAKRIDGE; let a = 0, c = 0; for (let x = P.x0; x <= P.x1; x += 12) for (let z = P.z0; z <= P.z1; z += 12) { a += baseHeight(x, z); c++; } _oakY = Math.min(13.5, a / c); _rawOak = false; }   // cut into the ridge: low enough for an 8 % climb from Maple Heights
  return _oakY;
}
/** v2.0: the level Millbrook is built on (the average of the land there) */
export function millY() {
  if (_millY === undefined) { _rawMill = true; const P = CITY.MILLBROOK; let a = 0, c = 0; for (let x = P.x0; x <= P.x1; x += 14) for (let z = P.z0; z <= P.z1; z += 13) { a += baseHeight(x, z); c++; } _millY = a / c; _rawMill = false; }
  return _millY;
}
/** v1.4 ground tint (straw patches, city dirt) – v2.1: shared by the core grid and the far-terrain chunks */
export function groundColor(x, z, out, o) {
  const dry = smoothstep(0.45, 0.7, fbm2D(x * 0.025, z * 0.025, 4, 51));
  const city = CITY.cityMask(x, z, 6);
  const v = 0.85 + 0.3 * fbm2D(x * 0.12, z * 0.12, 3, 61);
  let r = 1 + 0.25 * dry, g = 1 + 0.08 * dry, b = 1 - 0.15 * dry;
  r -= 0.12 * city; g -= 0.28 * city; b -= 0.2 * city;
  const far = smoothstep(0, 400, CITY.outsideCounty(x, z));                 // v2.1: greener meadows, darker on the pine ridges
  if (far > 0) { const ridge = ridgeMask(x, z) * far; r -= 0.08 * far + 0.18 * ridge; g += 0.04 * far - 0.06 * ridge; b -= 0.05 * far + 0.08 * ridge; }
  out[o] = r * v; out[o + 1] = g * v; out[o + 2] = b * v;
}
/** v2.1: 0…1 – where the far land rises into pine ridges */
export function ridgeMask(x, z) { return smoothstep(0.52, 0.72, fbm2D(x * 0.0011 + 7.3, z * 0.0011 - 2.1, 3, 83)); }
let _noPads = false;
// v2.5c: the core ground mesh, as drawn (see #ground)
let _mesh = null;
const _bin = (a, v) => { let lo = 0, hi = a.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m; else hi = m; } return lo; };
/**
 * v2.5c: the height of the RENDERED core ground at (x, z) – exact on its triangles (split b–c, as #ground indexes them).
 * terrainHeight() is the analytic surface; between grid vertices it differs from the drawn triangles by up to 0.2 m in the
 * country and (before v2.5c's finer south rows) 0.56 m round the spawn farm – small cards set on it floated on the
 * convex side of every slope. Outside the core (or before #ground) it falls back to groundHeight().
 */
export function surfaceHeight(x, z) {
  const M = _mesh; if (!M || x < M.xs[0] || x > M.xs[M.xs.length - 1] || z < M.zs[0] || z > M.zs[M.zs.length - 1]) return groundHeight(x, z);
  const i = _bin(M.xs, x), j = _bin(M.zs, z), n = M.nx;
  const u = (x - M.xs[i]) / (M.xs[i + 1] - M.xs[i]), v = (z - M.zs[j]) / (M.zs[j + 1] - M.zs[j]);
  const a = M.y[j * n + i], b = M.y[j * n + i + 1], c = M.y[(j + 1) * n + i], d = M.y[(j + 1) * n + i + 1];
  return u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d);
}
/** v2.5c: inside a building foundation pad (the flattened core of a POI / outpost / heart, not a farm's whole yard) */
export function onFoundation(x, z, m = 0) { for (const p of pads) if (p.r0 <= 16 && Math.hypot(x - p.x, z - p.z) < p.r0 + m) return true; return false; }
/** v2.1: the natural ground height at (x, z), ignoring flat pads – what a POI pad should level to */
export function levelHere(x, z) { _noPads = true; const h = baseHeight(x, z); _noPads = false; return h; }
/** v2.1 far land: broad meadows, rolling hills and pine ridges, faded in over 300 m outside the county (the county itself is untouched) */
function farLand(x, z) {
  const w = smoothstep(0, 300, CITY.outsideCounty(x, z)); if (w <= 0) return 0;
  const rolling = 14 * (fbm2D(x * 0.0016, z * 0.0016, 4, 91) - 0.5) + 7 * (fbm2D(x * 0.006, z * 0.006, 3, 92) - 0.5);
  const rm = ridgeMask(x, z), ridge = 1 - Math.abs(fbm2D(x * 0.0035, z * 0.0035, 3, 93) * 2 - 1);
  return w * (rolling + rm * (18 + 26 * ridge * ridge));
}
function ashCut(x, z) {
  const A = CITY.ASH_RIVER, d = Math.abs(z - CITY.ashZ(x)); if (d > A.half + 26) return 0;
  return A.depth * (1 - smoothstep(A.half, A.half + 26, d)) * smoothstep(0, 200, CITY.outsideCounty(x, z));
}
/** v2.1: the Ash River's water level at x */
export function ashWaterY(x) { const z = CITY.ashZ(x); return baseHeight(x, z) - CITY.ASH_RIVER.depth + 1.4; }

/** v2.0: terrain before the river and the county roads cut into it */
function baseHeight(x, z) {
  const ax = Math.abs(x);
  let h = 0;
  h += (fbm2D(x * 0.011, z * 0.011, 4, 3) - 0.45) * 18 * smoothstep(40, 110, ax) * (1 - smoothstep(250, 300, z));  // hills beyond the city
  h += (fbm2D(x * 0.17, z * 0.17, 3, 9) - 0.5) * 0.28;                              // lumpy ground
  if (z > 246) h += countryRaw(x, z);                                                // v1.7 countryside
  h *= 1 - CITY.cityMask(x, z);                                                      // v1.1: the district is flat
  if (z > CITY.HIGHWAY.z0 - 10) {                                                    // v1.7: Route 9 cut into the hills
    const d = CITY.highwayDist(x, z), w = 1 - smoothstep(CITY.HIGHWAY.half + CITY.HIGHWAY.shoulder, 18, d);
    if (w > 0) h = h * (1 - w) + roadHeight(z) * w;
    const L = CITY.LOOKOUT, dl = Math.hypot(x - L.x, z - L.z);                       // the lookout pull-off sits level with the road
    if (dl < L.r + 8) { const k = 1 - smoothstep(L.r, L.r + 8, dl); h = h * (1 - k) + roadHeight(L.z) * k; }
  }
  if (CITY.inTown(x, z, 16)) {                                                       // v1.7 Pine Creek: level ground
    const P = CITY.PINE_CREEK, d = Math.hypot(Math.max(P.x0 - x, 0, x - P.x1), Math.max(P.z0 - z, 0, z - P.z1));
    const k = 1 - smoothstep(0, 16, d); h = h * (1 - k) + townY() * k;
  }
  if (!_rawMill && CITY.inMillbrook(x, z, 16)) {                                    // v2.0 Millbrook: level ground
    const P = CITY.MILLBROOK, d = Math.hypot(Math.max(P.x0 - x, 0, x - P.x1), Math.max(P.z0 - z, 0, z - P.z1));
    const k = 1 - smoothstep(0, 16, d); h = h * (1 - k) + millY() * k;
  }
  let flat = 1;                                                                      // v2.1 Stage D: how far out of every level district
  for (const Z of CITY.FLAT_ZONES) { const B = Z.blend ?? 16; if (CITY.inZone(Z, x, z, B)) {   // v2.0 Stage D: industrial yard / commercial strip; v2.1: the new districts – level with the city
    const d = Math.hypot(Math.max(Z.x0 - x, 0, x - Z.x1), Math.max(Z.z0 - z, 0, z - Z.z1)), k = smoothstep(0, B, d); h *= k; flat = Math.min(flat, k);
  } }
  if (x < -200) h += 26 * smoothstep(-200, -330, x) * (0.55 + 0.45 * fbm2D(x * 0.012, z * 0.012, 3, 41)) * (1 - CITY.cityMask(x, z)) * flat;   // v2.0: Oakridge pine ridges
  if (!_rawOak && CITY.inOakridge(x, z, 16)) {                                       // v2.0 Oakridge: a level shelf in the ridges
    const P = CITY.OAKRIDGE, d = Math.hypot(Math.max(P.x0 - x, 0, x - P.x1), Math.max(P.z0 - z, 0, z - P.z1));
    const k = 1 - smoothstep(0, 16, d); h = h * (1 - k) + oakY() * k;
  }
  h += farLand(x, z);                                                             // v2.1 the open world
  if (_noPads) return h;
  for (const p of pads) { const f = smoothstep(p.r0, p.r1, Math.hypot(x - p.x, z - p.z)); if (f < 1) h = p.y + (h - p.y) * f; }
  return h;
}

// ---- v2.0 county roads: each road gets a smoothed, grade-limited height profile from the uncut terrain; the ground is
// blended toward it within 18 m of the centre line. Bridge spans keep the river valley underneath (the deck is the profile).
function roadProfile2(r) {
  if (r.prof) return r.prof;
  const S = r.samples, n = S.length; let ys = new Float32Array(n);
  for (let i = 0; i < n; i++) ys[i] = baseHeight(S[i][0], S[i][1]);
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let a = 0, c = 0; for (let k = -8; k <= 8; k++) { const j = i + k; if (j >= 0 && j < n) { a += ys[j]; c++; } } out[i] = a / c; }
    ys = out;
  }
  // ends: a connector meeting another road takes that road's height there (no step at the junction); otherwise the ground's
  const pin = [0, n - 1].map((e) => {
    if (!r.loop) for (const o of CITY.ROADS) {
      if (o === r || !(o.loop || CITY.ROADS.indexOf(o) < CITY.ROADS.indexOf(r))) continue;   // loops, or a road defined earlier
      let bi = -1, bd = 6; o.samples.forEach((p, k) => { const d = Math.hypot(p[0] - S[e][0], p[1] - S[e][1]); if (d < bd) { bd = d; bi = k; } });
      if (bi >= 0) return roadProfile2(o)[bi];
    }
    return baseHeight(S[e][0], S[e][1]);
  });
  ys[0] = pin[0]; ys[n - 1] = pin[1];
  for (const b of r.bridges) {   // a level deck across the river, between the profile heights at its two ends
    const i0 = Math.max(0, b.i - Math.ceil(b.span / 4) - 2), i1 = Math.min(n - 1, b.i + Math.ceil(b.span / 4) + 2), y = Math.max(ys[i0], ys[i1]);
    for (let i = i0; i <= i1; i++) ys[i] = y;
  }
  // through a levelled town the road is exactly at town level (locked); the grade limiter works around those samples
  const lock = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const k = levelK(S[i][0], S[i][1]); if (k >= 0.999) { ys[i] = townLevelAt(S[i][0], S[i][1]); lock[i] = 1; } else if (k > 0) ys[i] = ys[i] * (1 - k) + townLevelAt(S[i][0], S[i][1]) * k; }
  lock[0] = lock[n - 1] = 1;
  // grade limit per metre of real spacing (corner smoothing pulls samples closer than 2 m) – v2.1: dirt tracks may climb 12 %
  const grade = r.dirt ? 0.115 : 0.078, gap = (i) => grade * Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1]);
  for (let rep = 0; rep < 4; rep++) {   // ends and town samples held
    for (let i = 1; i < n; i++) if (!lock[i]) { const G = gap(i); ys[i] = Math.min(ys[i - 1] + G, Math.max(ys[i - 1] - G, ys[i])); }
    for (let i = n - 2; i >= 0; i--) if (!lock[i]) { const G = gap(i + 1); ys[i] = Math.min(ys[i + 1] + G, Math.max(ys[i + 1] - G, ys[i])); }
  }
  return (r.prof = ys);
}
/** profile height of the county road under a roadQuery() result */
export function roadQueryHeight(q) { const P = roadProfile2(q.road), i = q.i; return P[i] + (P[Math.min(P.length - 1, i + 1)] - P[i]) * q.t; }
export function countyRoadHeight(road, i) { return roadProfile2(road)[i]; }
/** v2.0: 1 inside a levelled town (Pine Creek, Millbrook), fading to 0 over 16 m outside it */
function levelK(x, z) {
  const k = (P) => { const d = Math.hypot(Math.max(P.x0 - x, 0, x - P.x1), Math.max(P.z0 - z, 0, z - P.z1)); return 1 - smoothstep(0, P.blend ?? 16, d); };
  return Math.max(k(CITY.MILLBROOK), k(CITY.PINE_CREEK), k(CITY.OAKRIDGE), ...CITY.FLAT_ZONES.map(k));
}
function townLevelAt(x, z) { return CITY.inMillbrook(x, z, 16) ? millY() : CITY.inOakridge(x, z, 16) ? oakY() : CITY.FLAT_ZONES.some((Z) => CITY.inZone(Z, x, z, Z.blend ?? 16)) ? 0 : townY(); }
function inSpan(q, pad = 0) { return q.road.bridges.some((b) => Math.abs(q.s - b.s) < b.span / 2 + pad); }
function riverCut(x, z) {
  const R = CITY.RIVER, d = Math.abs(x - CITY.riverX(z));
  return d > R.half + 24 ? 0 : R.depth * (1 - smoothstep(R.half, R.half + 24, d));
}
/** v2.0: the river's water level at z (≈ 1.6 m above the bed) */
export function riverWaterY(z) {
  const R = CITY.RIVER, x = CITY.riverX(z), bed = baseHeight(x, z) - R.depth;
  const bank = Math.min(...[-1, 1].map((s) => baseHeight(x + s * (R.half + 3), z) - riverCut(x + s * (R.half + 3), z)));
  return Math.max(bed + 0.4, Math.min(bed + 1.6, bank - 0.5));   // never spills over the lower bank
}

export function terrainHeight(x, z) {
  const heroPad = !!heroKeepOut(x, z, 0.5);   // v2.6.2.1: hero plot footprint (+0.5 m rim) – kept level
  let h = baseHeight(x, z) - riverCut(x, z) * (1 - levelK(x, z)) - (heroPad ? 0 : ashCut(x, z));   // the river bank stops at a town's edge (v2.6.2.1: the Ash River bank no longer dips into the Riverside plant pad)
  const q = heroPad ? null : CITY.roadQuery(x, z);   // v2.6.2.1: no road cut / fill inside a hero plot footprint +0.5 m rim (it re-sloped the flattened pads)
  if (q && q.d < 18 && !inSpan(q, -1)) {
    const w = 1 - smoothstep(q.road.half + q.road.shoulder, 18, q.d);
    if (w > 0) h = h * (1 - w) + roadQueryHeight(q) * w;
  }
  for (const P of footPads) {   // v3.0.8b: building footprints stay level, after the road blend
    const dx = x - P.x, dz = z - P.z; if (Math.abs(dx) > P.R || Math.abs(dz) > P.R) continue;
    const lx = P.c * dx - P.s * dz, lz = P.s * dx + P.c * dz;
    const d = Math.hypot(Math.max(P.x0 - lx, 0, lx - P.x1), Math.max(P.z0 - lz, 0, lz - P.z1));
    if (d < P.b) h = P.y + (h - P.y) * smoothstep(0, P.b, d);
  }
  return h;
}

/** v2.0: true when (x, z) is at least m metres off every county road and out of the river */
export function clearOfRoads(x, z, m = 8) {
  if (CITY.districtAt(x, z, m * 0.5)) return false;   // v2.1 Stage D: nothing wild grows in the new districts
  if (CITY.nearStartHome?.(x, z, m)) return false;     // v2.2: the safehouse yard stays clear
  const q = CITY.roadQuery(x, z); if (q && q.d < q.road.half + q.road.shoulder + m) return false;
  if (Math.abs(x - CITY.riverX(z)) < CITY.RIVER.half + m * 0.6) return false;
  return CITY.highwayDist(x, z) > CITY.HIGHWAY.half + m || z < CITY.HIGHWAY.z0 - 4;
}

/** v2.5c Step 2: off every road (+ its shoulder + m), the river and Route 9 – clearOfRoads WITHOUT its district / safehouse-yard
 *  bans, for things deliberately built in the safehouse yard (PerimeterSystem, FarmYards.homePlot) */
export function offRoads(x, z, m = 1) {
  const q = CITY.roadQuery(x, z); if (q && q.d < q.road.half + q.road.shoulder + m) return false;
  if (Math.abs(x - CITY.riverX(z)) < CITY.RIVER.half + m * 0.6) return false;
  return CITY.highwayDist(x, z) > CITY.HIGHWAY.half + m || z < CITY.HIGHWAY.z0 - 4;
}

// v1.1: streets / alleys sit 3 cm above the base ground, sidewalks are raised 15 cm (curbs)
export const ROAD_HALF = CITY.AVENUE.x1;
export function groundHeight(x, z) {
  if (CITY.dockAt(x, z)) return millY() + 0.15;   // v2.0 Millbrook pier
  if (CITY.quayAt(x, z)) return 0.15;              // v2.1 Stage D: the rail-yard quay and pier
  const q = CITY.roadQuery(x, z);   // v2.0: bridge decks
  if (q && q.d <= q.road.half + q.road.shoulder + 0.3 && inSpan(q)) return roadQueryHeight(q) + 0.03;
  return terrainHeight(x, z) + CITY.surfaceLift(x, z);
}

// -------------------------------------------------------------------------------------
export class Environment {
  constructor(scene, { quality, anisotropy = 8, onStatus = () => {}, shadowSplit = false, shadowNear = 25 } = {}) {
    this.scene = scene;
    this.shadowSplit = shadowSplit; this.shadowNear = shadowNear;
    // v1.5.7: what cullView() works on
    this._cull = { skyline: null, pines: null, trees: [], poles: [], fence: null, smoke: null, grass: [], terrain: [] };
    this.quality = quality;
    this.aniso = anisotropy;
    this.onStatus = onStatus;
    this.updatables = [];
    this.colliderRoots = []; // objects the player should collide with
    this.exclusions = [];    // xz rects where grass must not grow
    this.lightLevel = 1;     // Phase 3: 1 = day, 0 = pitch-black night (set by DayNightCycle)
  }

  async build() {
    const tick = () => new Promise((r) => requestAnimationFrame(r));
    const tex = this.quality.texSize;
    this.onStatus('Generating asphalt…'); await tick();
    this.tex = {};
    this.tex.asphalt = PT.asphalt(tex, 7, { anisotropy: this.aniso, repeat: [1, 1] });   // v1.1: streets use world-space UVs (one tile = 7.2 m)
    this.onStatus('Generating dirt & gravel…'); await tick();
    this.tex.dirt = PT.dirt(tex / 2, 3, { anisotropy: this.aniso });
    this.onStatus('Generating meadow…'); await tick();
    this.tex.grass = PT.grassGround(tex, 5, { anisotropy: this.aniso });
    this.onStatus('Generating bark & wood…'); await tick();
    this.tex.bark = PT.bark(512, 9, { anisotropy: this.aniso, repeat: [2, 3] });
    this.tex.pole = PT.bark(512, 19, { tint: [0.24, 0.20, 0.17], anisotropy: this.aniso, repeat: [1, 8] });
    this.tex.fence = PT.bark(512, 29, { tint: [0.46, 0.44, 0.40], anisotropy: this.aniso, repeat: [1, 1] });

    this.tex.concrete = PT.dirt(tex / 2, 21, { anisotropy: this.aniso });   // re-tinted below for sidewalks
    this.onStatus('Building terrain…'); await tick();
    this.#ground();
    this.onStatus('Paving the city streets…'); await tick();
    this.#streets();
    this.#sidewalks();
    this.#markings();
    this.onStatus('Wiring streetlights…'); await tick();
    this.#streetlights();
    this.#skyline();
    this.#deadTrees();
    this.#pines();
    this.#fence();
    this.#smoke();
    this.#dust();
  }

  update(dt, t, camera) { for (const u of this.updatables) u(dt, t, camera); }

  // -----------------------------------------------------------------------------------
  #mat(set, extra = {}) {
    return new THREE.MeshStandardMaterial({
      map: set.map, roughnessMap: set.roughnessMap, bumpMap: set.bumpMap, bumpScale: 1.2,
      roughness: 1, metalness: 0, ...extra,
    });
  }

  #ground() {
    // non-uniform grid: dense near the road and play area, coarse at the horizon
    const axis = (limit, fine, fineStep, coarseStep) => {
      const v = [];
      for (let x = -limit; x < -fine; x += coarseStep) v.push(x);
      for (let x = -fine; x < fine; x += fineStep) v.push(x);
      for (let x = fine; x < limit - 0.01; x += coarseStep) v.push(x);
      v.push(limit);
      return v;
    };
    // v2.1: the detailed core is exactly x −400…400, z −400…880 so the streamed far-terrain chunks (160 m) meet it edge to edge
    const xs = axis(400, 92, 1.25, 5);   // v1.4: fine grid over the district and downtown
    const zs = []; for (let z = -400; z < -225; z += 2.5) zs.push(z); for (let z = -225; z < 268; z += 1.5) zs.push(z); for (let z = 268; z <= 880; z += 4) zs.push(z);   // v1.7: out past Pine Creek
    const nx = xs.length, nz = zs.length;
    const pos = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2), col = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j], k = j * nx + i;
      const surf = CITY.surfaceAt(x, z), paved = surf === 'street' || surf === 'alley';
      const y = terrainHeight(x, z) - (paved ? 0.05 : 0);
      pos.set([x, y, z], k * 3); uv.set([x / 7, -z / 7], k * 2);
      groundColor(x, z, col, k * 3);
    }
    // v2.5c: keep the grid so small scatter (grass, flowers, crops) can sit on the triangles actually drawn
    _mesh = { xs: Float64Array.from(xs), zs: Float64Array.from(zs), nx, y: new Float32Array(nx * nz) };
    for (let k = 0; k < nx * nz; k++) _mesh.y[k] = pos[k * 3 + 1];
    const idx = [];
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();

    const mat = this.#mat(this.tex.grass, { vertexColors: true, bumpScale: 1.5 });
    this.groundMat = mat;   // v2.1: shared with the streamed far-terrain chunks
    // break up tiling: blend in a second, rotated & larger sample of the same texture
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 tA = texture2D( map, vMapUv );
          vec2 uvB = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.31 + vec2(0.37, 0.11);
          vec4 tB = texture2D( map, uvB );
          float m = smoothstep(0.2, 0.8, texture2D( map, vMapUv * 0.043 ).g * 2.6);
          diffuseColor *= mix(tA, tB, 0.35 + 0.3 * m);
        #endif`);
    };
    // v1.7: the ground is cut into ~70 × 70-vertex tiles (normals computed on the whole grid first, so no seams).
    // The renderer frustum-culls each tile and cullView() hides tiles past the view distance – with the countryside the
    // single mesh would have been ~280k triangles drawn every frame.
    const N = geo.attributes.normal.array, group = new THREE.Group(); group.name = 'TerrainTiles';
    const CH = 70;
    for (let j0 = 0; j0 < nz - 1; j0 += CH) for (let i0 = 0; i0 < nx - 1; i0 += CH) {
      const j1 = Math.min(nz - 1, j0 + CH), i1 = Math.min(nx - 1, i0 + CH), w = i1 - i0 + 1, hgt = j1 - j0 + 1;
      const P = new Float32Array(w * hgt * 3), U = new Float32Array(w * hgt * 2), C = new Float32Array(w * hgt * 3), NN = new Float32Array(w * hgt * 3);
      for (let j = 0; j < hgt; j++) for (let i = 0; i < w; i++) {
        const src = (j0 + j) * nx + (i0 + i), dst = j * w + i;
        for (let k = 0; k < 3; k++) { P[dst * 3 + k] = pos[src * 3 + k]; C[dst * 3 + k] = col[src * 3 + k]; NN[dst * 3 + k] = N[src * 3 + k]; }
        U[dst * 2] = uv[src * 2]; U[dst * 2 + 1] = uv[src * 2 + 1];
      }
      const ix = [];
      for (let j = 0; j < hgt - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i, b = a + 1, c = a + w, d = c + 1; ix.push(a, c, b, b, c, d); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
      g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('normal', new THREE.BufferAttribute(NN, 3));
      g.setIndex(ix); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true; mesh.name = 'Terrain';   // WeatherSystem finds the shared material by name
      group.add(mesh);
      this._cull.terrain.push({ mesh, x: g.boundingSphere.center.x, z: g.boundingSphere.center.z, r: g.boundingSphere.radius });
    }
    geo.dispose();
    this.scene.add(group);
  }

  // ---- v1.1 Urban district: streets, sidewalks, markings ----------------------------------
  /** flat quad list → BufferGeometry with world-space UVs (u = x / tile, v = −z / tile) */
  #quads(rects, yOf, tile = 7.2) {
    const pos = [], uv = [], idx = [];
    for (const r of rects) {
      const n = pos.length / 3;
      const y = yOf(r);
      for (const [x, z] of [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]]) { pos.push(x, y, z); uv.push(x / tile, -z / tile); }
      idx.push(n, n + 3, n + 1, n + 1, n + 3, n + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  #streets() {
    const rects = CITY.roadRects();   // v1.4: all avenues, streets and alleys
    const mat = this.#mat(this.tex.asphalt, { bumpScale: 1.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const road = new THREE.Mesh(this.#quads(rects, () => CITY.ROAD_LIFT), mat);
    road.receiveShadow = true; road.name = 'Road';
    this.scene.add(road);
    for (const r of rects) this.exclusions.push({ x0: r.x0 + 0.2, x1: r.x1 - 0.2, z0: r.z0 + 0.2, z1: r.z1 - 0.2 });
  }

  /** raised concrete sidewalks with curb faces (15 cm) */
  #sidewalks() {
    const H = CITY.CURB;
    const strips = CITY.sidewalkRects().map((r) => ({ ...r }));   // v1.4: generic (every avenue and street)
    const pos = [], uv = [], idx = [];
    const quad = (pts, uvs) => { const n = pos.length / 3; pts.forEach((p) => pos.push(...p)); uvs.forEach((u) => uv.push(...u)); idx.push(n, n + 1, n + 2, n, n + 2, n + 3); };
    const T = 2.0;
    for (const r of strips) {
      const y1 = H, y0 = -0.1;
      quad([[r.x0, y1, r.z1], [r.x1, y1, r.z1], [r.x1, y1, r.z0], [r.x0, y1, r.z0]], [[r.x0 / T, -r.z1 / T], [r.x1 / T, -r.z1 / T], [r.x1 / T, -r.z0 / T], [r.x0 / T, -r.z0 / T]]);   // top
      quad([[r.x0, y0, r.z1], [r.x1, y0, r.z1], [r.x1, y1, r.z1], [r.x0, y1, r.z1]], [[r.x0 / T, 0], [r.x1 / T, 0], [r.x1 / T, 0.12], [r.x0 / T, 0.12]]);                            // +z face
      quad([[r.x1, y0, r.z0], [r.x0, y0, r.z0], [r.x0, y1, r.z0], [r.x1, y1, r.z0]], [[r.x1 / T, 0], [r.x0 / T, 0], [r.x0 / T, 0.12], [r.x1 / T, 0.12]]);                            // −z face
      quad([[r.x1, y0, r.z1], [r.x1, y0, r.z0], [r.x1, y1, r.z0], [r.x1, y1, r.z1]], [[r.z1 / T, 0], [r.z0 / T, 0], [r.z0 / T, 0.12], [r.z1 / T, 0.12]]);                            // +x face
      quad([[r.x0, y0, r.z0], [r.x0, y0, r.z1], [r.x0, y1, r.z1], [r.x0, y1, r.z0]], [[r.z0 / T, 0], [r.z1 / T, 0], [r.z1 / T, 0.12], [r.z0 / T, 0.12]]);                            // −x face
      this.exclusions.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1, keep: 0.05 });   // weeds in the cracks only
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const mat = this.#mat(this.tex.concrete, { color: new THREE.Color(0x9a958c), bumpScale: 0.8 });
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.name = 'Sidewalks_NoCol';
    this.scene.add(m);
    this.sidewalkStrips = strips;
  }

  /** lane lines, centre lines, stop lines and zebra crosswalks – one merged, vertex-coloured mesh */
  #markings() {
    const pos = [], col = [], idx = [];
    const Y = CITY.ROAD_LIFT + 0.012;
    const WHITE = [0.78, 0.77, 0.72], YELLOW = [0.78, 0.6, 0.16];
    const rect = (x0, x1, z0, z1, c, worn = 0.25) => {
      const n = pos.length / 3, f = 1 - Math.random() * worn;
      for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) { pos.push(x, Y, z); col.push(c[0] * f, c[1] * f, c[2] * f); }
      idx.push(n, n + 3, n + 1, n + 1, n + 3, n + 2);
    };
    const inCross = (z, m = 0) => CITY.STREETS.some((s) => Math.abs(z - s.z) < s.half + CITY.SIDEWALK + m);
    // avenue: double yellow centre line, dashed white lane lines
    for (const A of CITY.AVENUES) {
      const cx = (A.x0 + A.x1) / 2, four = A === CITY.AVENUE;
      for (let z = A.z0 + 2; z < A.z1 - 2; z += 9) {
        if (inCross(z, 1) || inCross(z + 3, 1) || inCross(z + 9, 1)) continue;
        for (const x of [-0.18, 0.06]) rect(cx + x, cx + x + 0.12, z, z + 9.01, YELLOW, 0.35);
        if (four) for (const x of [-3.66, 3.54]) rect(x, x + 0.12, z, z + 3, WHITE);
      }
    }
    const inAve = (x) => CITY.AVENUES.some((A) => x > A.x0 - CITY.SIDEWALK - 1 && x < A.x1 + CITY.SIDEWALK + 1);
    // cross streets: dashed yellow centre line
    for (const s of CITY.STREETS) for (let x = s.x0 + 2; x < s.x1 - 2; x += 6) {
      if (inAve(x) || inAve(x + 3)) continue;
      rect(x, x + 3, s.z - 0.06, s.z + 0.06, YELLOW, 0.4);
    }
    // zebra crosswalks + stop lines
    for (const c of CITY.crosswalks()) {
      if (c.across === 'x') {
        for (let x = c.x0 + 0.4; x < c.x1 - 0.4; x += 1.1) rect(x, x + 0.55, c.z0 + 0.3, c.z1 - 0.3, WHITE, 0.45);
        const stopZ = c.side < 0 ? c.z0 - 0.6 : c.z1 + 0.25;
        rect(c.x0 + 0.2, c.x1 - 0.2, stopZ, stopZ + 0.35, WHITE, 0.4);
      } else {
        for (let z = c.z0 + 0.4; z < c.z1 - 0.4; z += 1.1) rect(c.x0 + 0.3, c.x1 - 0.3, z, z + 0.55, WHITE, 0.45);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.name = 'RoadMarkings_NoCol';
    this.scene.add(m);
  }

  /** Ribbon along z with per-vertex alpha fade (dirt shoulders, driveway). */
  #ribbon(fnX, z0, z1, dz, cols, { alpha, uvScale = 3, lift = 0.02 }) {
    const rows = Math.ceil((z1 - z0) / dz) + 1;
    const pos = [], uv = [], col = [], idx = [];
    for (let j = 0; j < rows; j++) {
      const z = z0 + j * dz;
      for (let i = 0; i <= cols; i++) {
        const t = i / cols; const [x, zz] = fnX(t, z);
        pos.push(x, terrainHeight(x, zz) + lift, zz); uv.push(x / uvScale, -zz / uvScale);
        col.push(1, 1, 1, alpha(t, z));
      }
    }
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx); g.computeVertexNormals();
    // make winding face up regardless of direction
    const n = g.attributes.normal; if (n.getY(0) < 0) { g.setIndex(idx.map((v, k) => idx[k - (k % 3) + 2 - (k % 3)])); g.computeVertexNormals(); }
    return g;
  }

  /** Dirt driveway from the road to a point (e.g. the porch steps). */
  addDriveway(x0, x1, zc, halfW = 1.3) {
    const mat = this.#mat(this.tex.dirt, { vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const len = Math.abs(x1 - x0), dir = Math.sign(x1 - x0);
    const geo = this.#ribbon((t, s) => {
      const x = x0 + dir * s; const w = halfW * (0.9 + 0.3 * fbm2D(s * 0.3, 7, 2, 3));
      return [x, zc + (t - 0.5) * 2 * w];
    }, 0, len, 0.5, 8, { alpha: (t, s) => (1 - smoothstep(0.65, 1, Math.abs(t - 0.5) * 2)) * smoothstep(0, 1.5, s) * smoothstep(len, len - 0.8, s), uvScale: 3, lift: 0.025 });
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = 1;
    this.scene.add(m);
    this.exclusions.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: zc - halfW * 0.7, z1: zc + halfW * 0.7 });
  }

  // -----------------------------------------------------------------------------------
  // ---- v1.1: streetlights (some dead, some flickering) + blinking traffic signals -------------
  #streetlights() {
    const r = rng(42);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b3d40, roughness: 0.55, metalness: 0.6 });
    // pole + curved arm reaching over the road (local +x), lamp head at the tip
    const pole = new THREE.CylinderGeometry(0.08, 0.13, 7.6, 8); pole.translate(0, 3.8, 0);
    const arm = new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6); arm.rotateZ(Math.PI / 2); arm.translate(1.15, 7.45, 0);
    const base = new THREE.CylinderGeometry(0.2, 0.24, 0.5, 8); base.translate(0, 0.25, 0);
    const poleGeo = mergeGeometries([pole, arm, base]);
    const headGeo = new THREE.BoxGeometry(0.75, 0.14, 0.32); headGeo.translate(2.3, 7.36, 0);
    const lensGeo = new THREE.BoxGeometry(0.6, 0.03, 0.24); lensGeo.translate(2.3, 7.28, 0);
    const spots = CITY.streetlightStates();              // v1.5.1: deterministic on / flicker / off + tint + head position
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
    const heads = new THREE.InstancedMesh(headGeo, poleMat, spots.length);
    const lensMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
    const lenses = new THREE.InstancedMesh(lensGeo, lensMat, spots.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), E = new THREE.Euler();
    const states = [];
    spots.forEach((sp, i) => {
      const yaw = sp.facing !== undefined ? (sp.facing > 0 ? 0 : Math.PI) : (sp.facingZ > 0 ? -Math.PI / 2 : Math.PI / 2);
      r(); r(); Q.setFromEuler(E.set(0, yaw, 0));   // v2.9.7: poles stand straight (the random lean read as crooked); rng draws kept so the rest stays the same
      M.compose(P.set(sp.x, groundHeight(sp.x, sp.z), sp.z), Q, S);
      poles.setMatrixAt(i, M); heads.setMatrixAt(i, M); lenses.setMatrixAt(i, M);
      r();
      states.push({ dead: sp.state === 'off', flicker: sp.state === 'flicker', phase: sp.phase, white: sp.white, sp, k: 0,
        gy: groundHeight(sp.head.x, sp.head.z), hy: groundHeight(sp.x, sp.z) + sp.head.y });
      lenses.setColorAt(i, new THREE.Color(0.1, 0.1, 0.1));
    });
    for (const m of [poles, heads, lenses]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
    poles.castShadow = true; poles.receiveShadow = true; poles.name = 'StreetLights_NoCol'; heads.name = 'LampHeads_NoCol'; lenses.name = 'LampLenses_NoCol';
    this.scene.add(poles, heads, lenses);
    // traffic signals: pole + mast arm + housing; amber lenses all blink together (dead grid, backup batteries)
    const tl = CITY.trafficLightSpots();
    const tPole = new THREE.CylinderGeometry(0.1, 0.12, 5.4, 8); tPole.translate(0, 2.7, 0);
    const tArm = new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6); tArm.rotateZ(Math.PI / 2); tArm.translate(1.8, 5.2, 0);
    const tBox = new THREE.BoxGeometry(0.34, 0.95, 0.3); tBox.translate(3.3, 4.65, 0);
    const tGeo = mergeGeometries([tPole, tArm, tBox]);
    const tLens = new THREE.CircleGeometry(0.1, 10); tLens.translate(3.3, 4.65, 0.16);
    const tLensMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const tPoles = new THREE.InstancedMesh(tGeo, poleMat, tl.length), tLenses = new THREE.InstancedMesh(tLens, tLensMat, tl.length * 2);
    tl.forEach((t, i) => {
      // arm points into the intersection along x; lenses face oncoming traffic along z
      const yaw = t.xs < 0 ? 0 : Math.PI;
      M.compose(P.set(t.x, groundHeight(t.x, t.z), t.z), Q.setFromAxisAngle(up, yaw), S);
      tPoles.setMatrixAt(i, M);
      for (const [k, face] of [[0, 1], [1, -1]]) {
        const L = new THREE.Matrix4().compose(new THREE.Vector3(0, 0, 0), new THREE.Quaternion().setFromAxisAngle(up, face > 0 ? 0 : Math.PI), S);
        const off = new THREE.Matrix4().makeTranslation(face > 0 ? 0 : 6.6, 0, 0);
        tLenses.setMatrixAt(i * 2 + k, M.clone().multiply(off).multiply(L));
      }
    });
    for (const m of [tPoles, tLenses]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
    tPoles.castShadow = true; tPoles.name = 'TrafficLights_NoCol'; tLenses.name = 'TrafficLenses_NoCol';
    this.scene.add(tPoles, tLenses);
    if (this.shadowSplit) for (const m of [poles, tPoles]) {   // v1.5.7: every pole drawn, only the near ones cast
      packInstances(m); const tw = makeShadowTwin(m); if (tw) { this.scene.add(tw); this._cull.poles.push(m); }
    }
    // colliders: thin poles so you can't walk through them
    for (const sp of [...spots, ...tl]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6, 0.3), new THREE.MeshBasicMaterial());
      c.position.set(sp.x, groundHeight(sp.x, sp.z) + 3, sp.z); c.visible = false; c.name = 'PoleCollider';
      this.scene.add(c); this.colliderRoots.push(c);
    }
    this.#lampGlow(states, lenses, tLensMat);
  }

  /**
   * v1.5.1: streetlights at night. Lit / shorting lamps get a glowing head (HDR → bloom), a soft additive light pool on
   * the asphalt (every quality, no shadows, one draw call) and, on Medium / High, a faint light cone. A pool of 5
   * non-shadow PointLights hops to the nearest active lamps within 35 m so cars, zombies and facades catch real light.
   * A shorting lamp buzzes and crackles when you stand under it.
   */
  #lampGlow(states, lenses, tLensMat) {
    const Q = this.quality ?? {};
    const SODIUM = new THREE.Color(1.0, 0.62, 0.3), LED = new THREE.Color(0.82, 0.9, 1.0);
    const live = states.filter((st) => !st.dead);
    // radial falloff texture shared by the pools and the cones
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'); const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,.55)'); grd.addColorStop(0.7, 'rgba(255,255,255,.14)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(cv); glowTex.colorSpace = THREE.SRGBColorSpace;
    const poolMat = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, toneMapped: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const poolGeo = new THREE.PlaneGeometry(1, 1); poolGeo.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, Math.max(1, live.length));
    const M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3();
    live.forEach((st, j) => {
      const R = st.white ? 16 : 18;   // v2.9.7: wider pools (12 / 13.5 left dark gaps between lamps)
      M.compose(P.set(st.sp.head.x, st.gy + 0.045, st.sp.head.z), Qn, S.set(R, 1, R)); pools.setMatrixAt(j, M);
      pools.setColorAt(j, new THREE.Color(0, 0, 0));
    });
    pools.instanceMatrix.needsUpdate = true; pools.computeBoundingSphere(); pools.name = 'LampPools_NoCol'; pools.renderOrder = 2; pools.frustumCulled = false;
    this.scene.add(pools);
    let cones = null;
    if (Q.lampCones !== false && live.length) {
      // faint haze under the head: open cone, brightest at the lamp, fading to nothing at the ground
      const cg = new THREE.ConeGeometry(1, 1, 18, 1, true); cg.translate(0, -0.5, 0);
      const cc = document.createElement('canvas'); cc.width = 4; cc.height = 64;
      const g2 = cc.getContext('2d'); const lg = g2.createLinearGradient(0, 0, 0, 64);
      lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.55, 'rgba(255,255,255,.25)'); lg.addColorStop(1, 'rgba(255,255,255,1)');
      g2.fillStyle = lg; g2.fillRect(0, 0, 4, 64);
      const coneMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true, side: THREE.DoubleSide });
      cones = new THREE.InstancedMesh(cg, coneMat, live.length);
      live.forEach((st, j) => {
        const h = st.hy - st.gy - 0.1;
        M.compose(P.set(st.sp.head.x, st.hy - 0.08, st.sp.head.z), Qn, S.set(3.4, h, 3.4)); cones.setMatrixAt(j, M);
        cones.setColorAt(j, new THREE.Color(0, 0, 0));
      });
      cones.instanceMatrix.needsUpdate = true; cones.computeBoundingSphere(); cones.name = 'LampCones_NoCol'; cones.renderOrder = 3; cones.frustumCulled = false;
      this.scene.add(cones);
    }
    // the dynamic light pool (Medium / High): constant light count → no shader recompiles while you walk
    const NL = Q.streetLights ?? 5;
    const lights = [];
    for (let k = 0; k < NL; k++) {
      const L = new THREE.PointLight(0xffa860, 0, 28, 1.35); L.castShadow = false; L.name = 'StreetLamp'; L.position.set(0, -100, 0);
      this.scene.add(L); lights.push({ L, st: null, cur: 0 });
    }
    this.lampLights = lights;

    // ---- per-frame
    const col = new THREE.Color(), cam = new THREE.Vector3();
    let acc = 0, assignT = 0, buzzOn = false;
    const flick = (st, t) => {   // 0..1 brightness of a shorting lamp: stutters, brown-outs and dead spells
      const a = Math.sin(t * 23 + st.phase) * Math.sin(t * 7.3 + st.phase * 3);
      if (Math.sin(t * 0.37 + st.phase) > 0.86) return 0.04;                          // a few seconds out
      if (a > 0.5) return 0.05 + 0.1 * Math.random();                                  // dropout
      if (Math.sin(t * 1.9 + st.phase * 2) > 0.7) return 0.45 + 0.5 * Math.random();  // brown-out stutter
      return 1;
    };
    const step = (dt, t, camera) => {
      const night = smoothstep(0.25, 0.75, 1 - this.lightLevel);   // dusk ramp → full at night
      // lens heads + flicker levels
      // v2.5e: with the county grid wired (GridVisuals sets lampPower) a lamp burns only while mains power reaches it –
      // steady, dark when the grid is down, dipping only in the 30 s surge warning; the random "shorting" lamps are gone.
      const P = this.lampPower;
      states.forEach((st, i) => {
        const pw = st.dead ? 0 : P ? P(st.sp.head.x, st.sp.head.z) : (st.flicker ? flick(st, t) : 1);
        let k = st.dead || pw <= 0 ? 0.015 : 0.06 + 3.4 * night;
        st.k = st.dead ? 0 : pw * night;
        if (!st.dead && pw > 0 && pw < 1) k *= Math.max(0.05, pw);
        lenses.setColorAt(i, col.copy(st.white ? LED : SODIUM).multiplyScalar(k));
      });
      lenses.instanceColor.needsUpdate = true;
      live.forEach((st, j) => {
        pools.setColorAt(j, col.copy(st.white ? LED : SODIUM).multiplyScalar(0.62 * st.k));   // v2.9.7: 0.42 → 0.62 – the road under a lamp now reads as lit
        cones?.setColorAt(j, col.copy(st.white ? LED : SODIUM).multiplyScalar(0.07 * st.k));
      });
      pools.instanceColor.needsUpdate = true; if (cones) cones.instanceColor.needsUpdate = true;
      pools.visible = night > 0.01; if (cones) cones.visible = night > 0.01;
      const blink = Math.sin(t * Math.PI * 1.1) > 0 ? 1 : 0;
      tLensMat.color.setRGB(1.6 * blink, 0.7 * blink, 0.05 * blink);
      if (!camera) return;
      camera.getWorldPosition(cam);
      // re-pick the nearest active lamps a few times a second
      assignT -= dt;
      if (lights.length && (assignT <= 0 || this._lampForce)) {
        assignT = 0.25; this._lampForce = false;
        const near = live.map((st) => ({ st, d: Math.hypot(st.sp.head.x - cam.x, st.sp.head.z - cam.z) })).filter((o) => o.d < 35 && !o.st.dead).sort((a, b) => a.d - b.d).slice(0, lights.length);
        const keep = new Set(near.map((o) => o.st));
        for (const l of lights) if (l.st && !keep.has(l.st)) l.st = null;
        for (const o of near) if (!lights.some((l) => l.st === o.st)) { const free = lights.find((l) => !l.st); if (free) { free.st = o.st; free.cur = 0; free.L.position.set(o.st.sp.head.x, o.st.hy - 0.35, o.st.sp.head.z); free.L.color.copy(o.st.white ? LED : SODIUM); } }
      }
      for (const l of lights) {
        let want = 0;
        if (l.st && night > 0.01) {
          const d = Math.hypot(l.st.sp.head.x - cam.x, l.st.sp.head.z - cam.z);
          want = 26 * l.st.k * smoothstep(0, 9, 35 - d);            // fades in / out at the 35 m edge
        }
        l.cur += (want - l.cur) * Math.min(1, dt * ((this.lampPower ? this.lampSurge : l.st?.flicker) ? 30 : 6));
        l.L.intensity = l.cur < 0.02 ? 0 : l.cur;
      }
      // electrical buzz under a shorting lamp
      let best = null, bd = 7;
      // v2.5e: with the grid wired the buzz is the surge warning only
      for (const st of live) { if (this.lampPower ? !(this.lampSurge && st.k > 0) : !st.flicker) continue; const d = Math.hypot(st.sp.head.x - cam.x, st.sp.head.z - cam.z, (st.hy - cam.y) * 0.5); if (d < bd) { bd = d; best = st; } }
      const lvl = best && night > 0.2 ? (1 - bd / 7) * night : 0;
      if (lvl > 0.01 || buzzOn) { this.audio?.lampBuzz?.(lvl, best ? best.k < 0.3 : false); buzzOn = lvl > 0.01; }
    };
    let last = 0;
    this.updatables.push((dt, t, camera) => {
      acc += dt; last = t; if (acc < 1 / 30 && !this._lampForce) return;
      const d = acc; acc = 0; step(d, t, camera);
    });
    /** cheat / time skip: update the lamps and the light pool right now */
    /** v2.8: switch street lamps off for good (their poles were taken out – a Random world's cleared downtown) */
    this.dropLamps = (pred) => { let n = 0; for (const st of states) if (!st.dead && pred(st.sp.x, st.sp.z)) { st.dead = true; st.k = 0; n++; } for (const l of lights) if (l.st?.dead) { l.st = null; l.L.intensity = 0; l.cur = 0; } return n; };
    this.refreshStreetlights = (camera) => { this._lampForce = true; step(1, last, camera); for (const l of lights) l.cur = l.L.intensity; };
  }

  /** distant city skyline outside the district – silhouettes in the fog (one draw call) */
  #skyline() {
    const r = rng(311), D = CITY.BOUNDS;
    const boxes = [];
    for (let i = 0; i < 200; i++) {
      const side = r() < 0.5 ? -1 : 1, alongX = r() < 0.35;
      let x, z;
      // v2.0: the county is open land now – the far skyline stands beyond its edge, silhouettes in the fog
      const Wb = CITY.WORLD_BOUNDS;
      if (alongX) { x = (r() - 0.5) * 900; z = side < 0 ? Wb.z0 - 20 - r() * 120 : Wb.z1 + 20 + r() * 120; }
      else { x = side * (Wb.x1 + 20 + r() ** 0.7 * 140); z = Wb.z0 - 60 + r() * (Wb.z1 - Wb.z0 + 120); }
      if (CITY.inCountry(x, z, 12)) { i--; continue; }   // v1.4: never inside (or hugging) the playable city; v1.7: nor the countryside
      const w = 10 + r() * 22, d = 10 + r() * 22, h = 12 + r() ** 1.6 * 60;
      boxes.push([x, z, w, d, h]);
    }
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x2d2a28, roughness: 0.95, metalness: 0 });
    const inst = new THREE.InstancedMesh(geo, mat, boxes.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), c = new THREE.Color();
    boxes.forEach(([x, z, w, d, h], i) => {
      inst.setMatrixAt(i, M.compose(P.set(x, terrainHeight(x, z) - 1, z), Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (r() - 0.5) * 0.3), S.set(w, h, d)));
      inst.setColorAt(i, c.setHSL(0.07, 0.08, 0.1 + r() * 0.08));
    });
    inst.instanceMatrix.needsUpdate = true; inst.computeBoundingSphere(); inst.name = 'Skyline_NoCol';
    this.scene.add(inst);
    packInstances(inst); this._cull.skyline = inst;
  }

  #deadTrees() {
    // Phase 8: three branching tree shapes drawn as InstancedMeshes (3 draw calls instead of one per tree)
    const r = rng(7);
    const mat = this.#mat(this.tex.bark, { bumpScale: 2.5 });
    const spots = [[-24.6, -20.5], [-13.5, -21.2], [23, -40], [-23.2, 28], [23.4, -150], [-23.5, -118], [24.4, -84], [23.6, -182], [-40, -146], [22.8, 48], [-24.6, -86]];   // v1.2: [-23,-70] moved – the clinic's back wall is there now   // v1.1: lots & back yards
    const group = new THREE.Group(); group.name = 'DeadTrees';
    const makeTree = () => {
      const geos = [];
      const branch = (start, dir, len, rad, depth) => {
        const g = new THREE.CylinderGeometry(rad * 0.62, rad, len, depth > 2 ? 7 : 5, 1, true);
        g.translate(0, len / 2, 0);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        g.applyMatrix4(new THREE.Matrix4().compose(start, q, new THREE.Vector3(1, 1, 1)));
        geos.push(g);
        if (depth === 0 || rad < 0.015) return;
        const end = start.clone().addScaledVector(dir, len);
        const n = depth > 2 ? 2 + (r() < 0.5 ? 1 : 0) : 2 + (r() < 0.3 ? 1 : 0);
        for (let k = 0; k < n; k++) {
          const axis = new THREE.Vector3(r() - 0.5, 0, r() - 0.5).normalize();
          const nd = dir.clone().applyAxisAngle(axis, 0.35 + r() * 0.6);
          nd.y += 0.15; nd.normalize();
          const at = k === 0 ? end : start.clone().addScaledVector(dir, len * (0.55 + r() * 0.4));
          branch(at, nd, len * (0.62 + r() * 0.15), rad * 0.62, depth - 1);
        }
      };
      branch(new THREE.Vector3(0, 0, 0), new THREE.Vector3((r() - 0.5) * 0.15, 1, (r() - 0.5) * 0.15).normalize(), 3.5 + r() * 2.5, 0.2 + r() * 0.12, 5);
      const g = mergeGeometries(geos); geos.forEach((x) => x.dispose());
      return g;
    };
    const VARIANTS = 3;
    const meshes = Array.from({ length: VARIANTS }, () => {
      const m = new THREE.InstancedMesh(makeTree(), mat, Math.ceil(spots.length / VARIANTS));
      m.castShadow = m.receiveShadow = true; m.count = 0; m.name = 'DeadTree_NoCol';
      return m;
    });
    const M = new THREE.Matrix4(), Qn = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    spots.forEach(([x, z], i) => {
      const h0 = terrainHeight(x, z) - 0.2, inst = meshes[i % VARIANTS], sc = 0.85 + r() * 0.3;
      inst.setMatrixAt(inst.count++, M.compose(P.set(x, h0, z), Qn.setFromAxisAngle(up, r() * 6.28), S.set(sc, sc, sc)));
      this.exclusions.push({ x0: x - 0.4, x1: x + 0.4, z0: z - 0.4, z1: z + 0.4 });
      // only the trunk should block the player
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 3, 6), new THREE.MeshBasicMaterial());
      trunk.position.set(x, h0 + 1.5, z); trunk.visible = false; trunk.name = 'TrunkCollider';
      group.add(trunk); this.colliderRoots.push(trunk);
    });
    for (const m of meshes) {
      m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); group.add(m);
      packInstances(m); this._cull.trees.push(m);
      if (this.shadowSplit) { const tw = makeShadowTwin(m); if (tw) group.add(tw); }
    }
    this.scene.add(group);
  }

  #pines() {
    const r = rng(99);
    const parts = [];
    const trunk = new THREE.CylinderGeometry(0.12, 0.22, 3, 6); trunk.translate(0, 1.5, 0);
    parts.push([trunk, new THREE.Color(0x2a2119)]);
    const layers = 6;
    for (let i = 0; i < layers; i++) {
      const t = i / layers;
      const cone = new THREE.ConeGeometry(2.6 * (1 - t * 0.8), 3.2 - t, 9, 1);
      const p = cone.attributes.position;
      for (let k = 0; k < p.count; k++) if (p.getY(k) < 0) { const f = 1 + (r() - 0.5) * 0.35; p.setX(k, p.getX(k) * f); p.setZ(k, p.getZ(k) * f); p.setY(k, p.getY(k) - r() * 0.4); }
      cone.translate(0, 2.4 + i * 1.55, 0);
      parts.push([cone, new THREE.Color().setHSL(0.27, 0.25, 0.08 + t * 0.06)]);
    }
    const geos = parts.map(([g, c]) => {
      g = g.toNonIndexed();
      const n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) { const v = 0.8 + r() * 0.4; col.set([c.r * v, c.g * v, c.b * v], k * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv');
      return g;
    });
    const geo = mergeGeometries(geos); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    const count = this.quality.pines;
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 40) {
      tries++;
      const x = (r() < 0.5 ? -1 : 1) * (75 + r() ** 0.7 * 200), z = (r() - 0.5) * 560;   // v1.1: out past the city edge
      if (CITY.cityMask(x, z, 20) > 0) continue;                                            // v1.4: not in downtown
      if (!clearOfRoads(x, z, 9)) continue;                                                 // v2.0: not on the county roads / in the river
      if (fbm2D(x * 0.018, z * 0.018, 3, 5) < 0.47) continue; // forest patches
      const sc = 0.8 + r() * 0.9;
      p.set(x, terrainHeight(x, z) - 0.3, z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28); s.set(sc, sc * (0.85 + r() * 0.4), sc);
      inst.setMatrixAt(placed++, m.compose(p, q, s));
    }
    inst.count = placed; inst.receiveShadow = true; inst.name = 'PineLine_NoCol';
    this.scene.add(inst);
    packInstances(inst); this._cull.pines = inst;
  }

  #fence() {
    // weathered split-rail fence along the yard, gap for the driveway, some rails down
    // Phase 8: posts and rails are two InstancedMeshes; each run gets one invisible box collider
    const r = rng(5);
    const X = -10.2;
    const mat = this.#mat(this.tex.fence, { bumpScale: 2 });
    const runs = [[-24, -14], [-6.0, -1.6]];   // v1.1: safehouse yard along the sidewalk, gate in the middle
    const group = new THREE.Group(); group.name = 'Fence';
    const postM = [], railM = [];
    const M = new THREE.Matrix4(), E = new THREE.Euler(), Qn = new THREE.Quaternion(), P = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
    for (const [z0, z1] of runs) {
      let hMin = Infinity, hMax = -Infinity;
      for (let z = z0; z <= z1 + 0.01; z += 2.4) {
        const h = terrainHeight(X, z); hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
        postM.push(M.compose(P.set(X, h + 0.55, z), Qn.setFromEuler(E.set(0, r(), (r() - 0.5) * 0.12, 'ZYX')), ONE).clone());
        if (z + 2.4 > z1 + 0.01) break;
        for (const y of [0.5, 1.0]) {
          const fallen = r() < 0.12;
          if (fallen) railM.push(M.compose(P.set(X + 0.12, h + 0.25, z + 1.2), Qn.setFromEuler(E.set(0.35 * (r() < 0.5 ? 1 : -1), 0, 0)), ONE).clone());
          else railM.push(M.compose(P.set(X, h + y, z + 1.2), Qn.setFromEuler(E.set((r() - 0.5) * 0.05, 0, 0)), ONE).clone());
        }
      }
      // collider for the whole run (same footprint the merged mesh used to have)
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.42, hMax - hMin + 1.3, z1 - z0 + 0.15), new THREE.MeshBasicMaterial());
      col.position.set(X + 0.05, (hMin + hMax) / 2 + 0.6, (z0 + z1) / 2); col.visible = false; col.name = 'FenceCollider';
      group.add(col); this.colliderRoots.push(col);
    }
    const parts = [];
    const inst = (geo, list, name) => {
      const m = new THREE.InstancedMesh(geo, mat, list.length); m.name = name;
      list.forEach((mm, i) => m.setMatrixAt(i, mm)); m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere();
      m.castShadow = m.receiveShadow = true; group.add(m); parts.push(m);
    };
    inst(new THREE.BoxGeometry(0.13, 1.35, 0.13), postM, 'FencePosts_NoCol');
    inst(new THREE.BoxGeometry(0.08, 0.11, 2.55), railM, 'FenceRails_NoCol');
    this.scene.add(group);
    const zs = runs.flat();
    this._cull.fence = { group, parts, x: X, z: (Math.min(...zs) + Math.max(...zs)) / 2, r: (Math.max(...zs) - Math.min(...zs)) / 2 + 1, shadow: true };
  }

  #smoke() {
    // distant burning-town smoke column (cheap sprite stack, slowly rising & drifting)
    const tex = PT.smokePuff(128, 4);
    const base = new THREE.Vector3(-170, terrainHeight(-170, -260) + 5, -260);
    const puffs = [];
    const smokeGroup = new THREE.Group(); smokeGroup.name = 'Smoke'; this.scene.add(smokeGroup); this._cull.smoke = smokeGroup;
    const N = 46, life = 70, r = rng(3);
    for (let i = 0; i < N; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: new THREE.Color(0x3e3833), transparent: true, depthWrite: false, fog: false, opacity: 0.5 });
      const s = new THREE.Sprite(mat); s.material.rotation = r() * 6.28;
      puffs.push({ s, t0: (i / N) * life, jitter: new THREE.Vector3((r() - 0.5) * 6, 0, (r() - 0.5) * 6) });
      smokeGroup.add(s);
    }
    this.updatables.push((dt, t) => {
      if (!smokeGroup.visible) return;
      for (const p of puffs) {
        const a = ((t + p.t0) % life) / life;
        const y = a * 140;
        p.s.position.set(base.x + p.jitter.x + y * 0.55 + Math.sin(t * 0.05 + p.t0) * 3, base.y + y, base.z + p.jitter.z - y * 0.15);
        const sc = 12 + a * 55; p.s.scale.set(sc, sc, 1);
        p.s.material.opacity = smoothstep(0, 0.08, a) * (1 - a) * 0.55;
        const lit = (0.24 + 0.5 * a) * (0.06 + 0.94 * this.lightLevel); p.s.material.color.setRGB(lit * 0.9, lit * 0.82, lit * 0.74);
      }
    });
  }

  #dust() {
    const N = this.quality.dust ?? 900, R = 14, H = 7;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N), r = rng(77);
    for (let i = 0; i < N; i++) { pos.set([(r() - 0.5) * 2 * R, r() * H, (r() - 0.5) * 2 * R], i * 3); seed[i] = r(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ map: PT.softDot(64), size: 0.035, color: 0xffe0b0, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.name = 'Dust';
    this.scene.add(pts);
    this.updatables.push((dt, t, cam) => {
      mat.opacity = 0.08 + 0.47 * this.lightLevel;   // motes only catch light during the day
      const a = g.attributes.position;
      for (let i = 0; i < N; i++) {
        let x = a.getX(i) + (0.15 + Math.sin(t * 0.3 + seed[i] * 20) * 0.1) * dt;
        let y = a.getY(i) + Math.sin(t * 0.7 + seed[i] * 40) * 0.05 * dt;
        let z = a.getZ(i) + Math.cos(t * 0.25 + seed[i] * 30) * 0.08 * dt;
        // wrap around the camera
        const cx = cam.position.x, cy = cam.position.y - 2, cz = cam.position.z;
        if (x - cx > R) x -= 2 * R; else if (x - cx < -R) x += 2 * R;
        if (z - cz > R) z -= 2 * R; else if (z - cz < -R) z += 2 * R;
        if (y - cy > H) y -= H; else if (y - cy < 0) y += H;
        a.setXYZ(i, x, y, z);
      }
      a.needsUpdate = true;
    });
  }

  // -----------------------------------------------------------------------------------
  /**
   * v1.5.7 visibility: hide what lies past `view` metres of (px, pz). `indoor` (the player is inside an enclosed
   * building): grass, pines, skyline and the smoke column go completely; trees / fence only within the short indoor
   * radius main.js passes as `view`. Shadow split: only trees / fence / poles within shadowNear cast.
   * @returns {number} instanced copies left on screen (rough budget figure for the perf overlay)
   */
  cullView(px, pz, { view = Infinity, indoor = false } = {}) {
    const C = this._cull, near = this.shadowSplit ? this.shadowNear : 0;
    let drawn = 0;
    const hide = (im) => { if (!im) return; im.count = 0; im.visible = false; };
    if (C.skyline) { if (indoor) hide(C.skyline); else drawn += cullInstanced(C.skyline, px, pz, view + 15); }   // +15: box half-width
    if (C.pines) { if (indoor) hide(C.pines); else drawn += cullInstanced(C.pines, px, pz, view + 3); }
    for (const m of C.trees) drawn += cullInstanced(m, px, pz, view + 3, near);
    if (this.shadowSplit) for (const m of C.poles) cullInstanced(m, px, pz, Infinity, near);
    if (C.smoke) C.smoke.visible = !indoor;
    if (C.fence) {
      const f = C.fence, d = Math.max(0, Math.hypot(px - f.x, pz - f.z) - f.r);
      f.group.visible = d <= view;
      const sh = !this.shadowSplit || d <= near;
      if (sh !== f.shadow) { f.shadow = sh; for (const m of f.parts) m.castShadow = sh; }
    }
    for (const t of C.terrain) {   // v1.7 ground tiles (never hidden indoors: it's what you see out of the windows)
      const v = Math.hypot(px - t.x, pz - t.z) - t.r <= Math.max(view, 40) + 40;
      if (t.mesh.visible !== v) t.mesh.visible = v;
    }
    for (const g of C.grass) {
      const v = !indoor && Math.hypot(px - g.x, pz - g.z) - g.r <= view;
      if (g.inst.visible !== v) g.inst.visible = v;
      if (v) drawn += g.inst.count;
    }
    return drawn;
  }

  // -----------------------------------------------------------------------------------
  /** Instanced, wind-animated grass clumps. Call after models are placed (uses exclusions). */
  buildGrass(extraExclusions = []) {
    const excl = [...this.exclusions, ...extraExclusions];
    const r = rng(2024);
    // clump geometry: curved tapered blades
    const blades = 6, segs = 3;
    const pos = [], nor = [], col = [], idx = [];
    for (let b = 0; b < blades; b++) {
      const ang = r() * Math.PI * 2, rad = r() * 0.22;
      const ox = Math.cos(ang) * rad, oz = Math.sin(ang) * rad;
      const face = r() * Math.PI * 2, lean = 0.15 + r() * 0.45, h = 0.65 + r() * 0.35, w = 0.03 + r() * 0.02;
      const fx = Math.cos(face), fz = Math.sin(face);
      const base = pos.length / 3;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs, bend = lean * t * t;
        const cx = ox + fz * bend * h, cz = oz - fx * bend * h, cy = h * t;
        const hw = w * (1 - t * 0.92);
        pos.push(cx - fx * hw, cy, cz - fz * hw, cx + fx * hw, cy, cz + fz * hw);
        const up = 0.65; nor.push(fz * (1 - up), up, -fx * (1 - up), fz * (1 - up), up, -fx * (1 - up));
        const c = 0.28 + 0.72 * t; col.push(c, c, c, c, c, c);
      }
      for (let s = 0; s < segs; s++) { const a = base + s * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx); geo.normalizeNormals();

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0, envMapIntensity: 0.5 });
    const uniforms = { uTime: { value: 0 }, uWind: { value: 1 } };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = 'uniform float uTime;\nuniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #else
          vec2 ip = vec2(0.0);
        #endif
        float hh = position.y * position.y;
        float gust = sin(uTime * 0.6 + ip.x * 0.05) * 0.5 + 0.5;
        float sway = sin(uTime * 1.9 + ip.x * 0.37 + ip.y * 0.21) * 0.6 + sin(uTime * 3.7 + ip.x * 1.3 + ip.y) * 0.25;
        transformed.x += (sway * 0.12 + gust * 0.18) * hh * uWind;
        transformed.z += (sway * 0.06) * hh * uWind;`);
    };
    this.updatables.push((dt, t) => { uniforms.uTime.value = t; });
    this.grassGeo = geo; this.grassMat = mat;   // v2.5c: shared with GrassField (the streamed countryside grass)
    this.grassShadows = !this.quality.mobile && (this.quality.shadow ?? 0) >= 1024;

    const count = this.quality.grass;
    const cells = new Map();   // v1.5.7: "cx,cz" -> { mats, cols }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color(), green = new THREE.Color(0x6f7a3a), straw = new THREE.Color(0xa89a62), brown = new THREE.Color(0x6b5a3a);
    // v1.1: lots, back yards and the fields just outside the district; never on the street or inside buildings
    for (const sl of CITY.buildingSlots()) { const q = CITY.slotRect(sl); excl.push({ x0: q.x0 - 0.2, x1: q.x1 + 0.2, z0: q.z0 - 0.2, z1: q.z1 + 0.2 }); }
    const D = CITY.BOUNDS;
    let placed = 0, tries = 0;
    while (placed < count && tries < count * 25) {
      tries++;
      const x = D.x0 - 25 + r() * (D.x1 - D.x0 + 50), z = D.z0 - 25 + r() * (D.z1 - D.z0 + 50);
      const surf = CITY.surfaceAt(x, z);
      if (surf === 'street' || surf === 'alley') continue;
      let d = surf === 'sidewalk' ? 0.05 : surf === 'outside' ? 0.55 : 1;
      d *= 0.35 + 0.65 * smoothstep(0.25, 0.55, fbm2D(x * 0.06, z * 0.06, 3, 77));
      const ax = Math.abs(x);
      if (r() > d) continue;
      let blocked = false;
      for (const e of excl) if (x > e.x0 && x < e.x1 && z > e.z0 && z < e.z1 && !(e.keep && r() < e.keep)) { blocked = true; break; }
      if (blocked) continue;
      const sc = 0.55 + r() * 0.7, tall = 0.5 + r() * 0.9 * (surf === 'sidewalk' ? 0.4 : 1);
      p.set(x, (surf === 'sidewalk' ? groundHeight(x, z) : surfaceHeight(x, z)) - 0.03, z); q.setFromAxisAngle(up, r() * 6.28); s.set(sc, sc * tall, sc);   // v2.5c: on the drawn ground
      const key = `${Math.floor(x / GRASS_CELL)},${Math.floor(z / GRASS_CELL)}`;
      let cell = cells.get(key); if (!cell) cells.set(key, (cell = { mats: [], cols: [] }));
      cell.mats.push(m.compose(p, q, s).clone());
      const k = r(); c.copy(green).lerp(straw, smoothstep(0.2, 0.9, k + 0.4 * fbm2D(x * 0.04, z * 0.04, 2, 8))).lerp(brown, r() * 0.25);
      cell.cols.push(c.clone());
      placed++;
    }
    // v1.5.7: one InstancedMesh per ~40 m cell (shared geometry / material → one shader) with real bounds, so the
    // renderer frustum-culls off-screen cells and cullView() hides far ones; a single city-wide mesh could do neither.
    const group = new THREE.Group(); group.name = 'Grass';
    for (const [key, cell] of cells) {
      const [cx, cz] = key.split(',').map(Number);
      const inst = new THREE.InstancedMesh(geo, mat, cell.mats.length);
      cell.mats.forEach((mm, i) => inst.setMatrixAt(i, mm));
      cell.cols.forEach((cc, i) => inst.setColorAt(i, cc));
      inst.receiveShadow = this.grassShadows; inst.castShadow = false; inst.name = 'Grass_NoCol';   // v2.5c: never casts; receives only on desktop tiers
      inst.instanceMatrix.needsUpdate = true; if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere?.();
      group.add(inst);
      this._cull.grass.push({ inst, x: (cx + 0.5) * GRASS_CELL, z: (cz + 0.5) * GRASS_CELL, r: GRASS_CELL * 0.7072 });
    }
    this.scene.add(group);
    this.grassGroup = group;
    return placed;
  }
}


// =====================================================================================
// Phase 3 – Day → Dusk → Night cycle
// =====================================================================================
/**
 * v1.5.6: multiplier on the day-cycle fog so the world dissolves before `camera.far`.
 * At the desktop default (240 m) this is 1, so existing quality fog looks unchanged.
 */
export function renderFogScale(metres) {
  const d = Math.max(30, Number(metres) || 240);
  return 240 / d;
}
const C = (hex) => new THREE.Color(hex);
const MOON_SKY = new THREE.Color(0x56637d), MOON_GND = new THREE.Color(0x1d1f25), MOON_FOG = new THREE.Color(0x0d1119);   // v1.5.1 night floor
// keyframes by clock hour; colours are sRGB hex (converted to linear by THREE.Color)
const SKY_KEYS = [
  { h: 0.0,  sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
  { h: 5.0,  sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
  { h: 6.0,  sun: 1.1,  sunCol: C(0xff9e6a), elev: 2,  hemi: 0.35, hemiSky: C(0x6c6f80), hemiGnd: C(0x2c2622), fog: C(0x4a4550), den: 0.016, zen: C(0x2a3140), hor: C(0x8a6a62), glow: [1.0, 0.5, 0.35], env: 0.2, cloud: 0.55 },
  { h: 8.5,  sun: 3.3,  sunCol: C(0xffe2c0), elev: 22, hemi: 0.85, hemiSky: C(0xaebccb), hemiGnd: C(0x4a3f33), fog: C(0x8a8a86), den: 0.0105, zen: C(0x52637a), hor: C(0xa9a59a), glow: [1.0, 0.8, 0.6], env: 0.5, cloud: 0.5 },
  { h: 13.0, sun: 3.8,  sunCol: C(0xfff0dc), elev: 38, hemi: 1.0,  hemiSky: C(0xb7c3cf), hemiGnd: C(0x4a3f33), fog: C(0x8f8e88), den: 0.0095, zen: C(0x4f6680), hor: C(0xb0aca0), glow: [1.0, 0.85, 0.7], env: 0.6, cloud: 0.5 },
  { h: 17.5, sun: 4.2,  sunCol: C(0xffcf9a), elev: 14, hemi: 0.9,  hemiSky: C(0xb7c3cf), hemiGnd: C(0x4a3f33), fog: C(0x9c8a79), den: 0.0105, zen: C(0x4e5866), hor: C(0xc79f7c), glow: [1.0, 0.62, 0.33], env: 0.55, cloud: 0.52 },
  { h: 19.3, sun: 0.9,  sunCol: C(0xff7a45), elev: 3,  hemi: 0.3,  hemiSky: C(0x5a5466), hemiGnd: C(0x231c18), fog: C(0x4b3a37), den: 0.015, zen: C(0x232838), hor: C(0x7a4a3a), glow: [1.0, 0.4, 0.2], env: 0.16, cloud: 0.55 },
  { h: 20.6, sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
  { h: 24.0, sun: 0.06, sunCol: C(0x8fa4d8), elev: 28, hemi: 0.03, hemiSky: C(0x2a3550), hemiGnd: C(0x0a0a0c), fog: C(0x05070b), den: 0.034, zen: C(0x010208), hor: C(0x05080f), glow: [0.10, 0.12, 0.2], env: 0.015, cloud: 0.6 },
];

/**
 * Drives sun, hemisphere light, fog, sky shader and IBL intensity through a full day.
 * Events: 'newDay' (at 06:00, detail = day number), 'phase' (detail = 'Day'|'Dusk'|'Night'|'Dawn').
 */
export class DayNightCycle extends EventTarget {
  constructor({ scene, sun, hemi, sky, sunDir, env = null, lengthSec = 600, startHour = 16.5, densityMul = 1, hemiMul = 1 }) {
    super();
    Object.assign(this, { scene, sun, hemi, sky, sunDir, env, lengthSec, densityMul, hemiMul });
    this.hour = startHour;
    this.day = 1;
    this.paused = false;
    this.speedMul = 1;   // v2.6: Pause → Display "Day / night speed" (only the clock – siege, surge and quest timers run on real time)
    const flat = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
    this.azimuth = Math.atan2(flat.x, flat.z);
    this.phase = this.#phaseOf(this.hour);
    this._c = new THREE.Color();
    this.apply();
  }

  get daylight() { return THREE.MathUtils.clamp(this.sun.intensity / 3.5, 0, 1); }
  /** 0 by day, 1 in full darkness */
  get night() { return 1 - smoothstep(0.02, 0.35, this.daylight); }
  get clock() {
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  #phaseOf(h) {
    if (h >= 5 && h < 7) return 'Dawn';
    if (h >= 7 && h < 18.5) return 'Day';
    if (h >= 18.5 && h < 20.6) return 'Dusk';
    return 'Night';
  }

  /** Jump the clock forward (debug key / sleeping). */
  skip(hours) { this.#advance(hours); this.apply(); }

  update(dt) {
    if (this.paused) return;
    const k = Number.isFinite(this.speedMul) ? Math.min(4, Math.max(0.25, this.speedMul)) : 1;
    this.#advance((Math.min(dt, 0.25) * k / this.lengthSec) * 24);   // a long frame never skips a phase or a dawn
    this.apply();
  }

  #advance(hours) {
    const before = this.hour;
    this.hour += hours;
    while (this.hour >= 24) this.hour -= 24;
    // new day at dawn (06:00): one full day/night cycle has passed
    const crossed = (before < 6 && (this.hour >= 6 || this.hour < before)) || (before >= 6 && this.hour >= 6 && this.hour < before);
    if (crossed) { this.day++; this.dispatchEvent(new CustomEvent('newDay', { detail: this.day })); }
    const ph = this.#phaseOf(this.hour);
    if (ph !== this.phase) { this.phase = ph; this.dispatchEvent(new CustomEvent('phase', { detail: ph })); }
  }

  apply() {
    const h = this.hour;
    let i = 0; while (i < SKY_KEYS.length - 2 && SKY_KEYS[i + 1].h <= h) i++;
    const a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    const t = smoothstep(0, 1, (h - a.h) / Math.max(1e-6, b.h - a.h));
    const L = (x, y) => x + (y - x) * t;

    this.sun.intensity = L(a.sun, b.sun);
    this.sun.color.copy(a.sunCol).lerp(b.sunCol, t);
    const el = THREE.MathUtils.degToRad(L(a.elev, b.elev));
    this.sunDir.set(Math.cos(el) * Math.sin(this.azimuth), Math.sin(el), Math.cos(el) * Math.cos(this.azimuth)).normalize();

    this.hemi.intensity = L(a.hemi, b.hemi) * this.hemiMul;
    this.hemi.color.copy(a.hemiSky).lerp(b.hemiSky, t);
    this.hemi.groundColor.copy(a.hemiGnd).lerp(b.hemiGnd, t);

    const fog = this.scene.fog;
    fog.color.copy(a.fog).lerp(b.fog, t);   // the sky shader shares this Color object
    fog.density = L(a.den, b.den) * this.densityMul;   // Phase 4: low quality pulls the fog in

    const u = this.sky.material.uniforms;
    u.zenith.value.copy(a.zen).lerp(b.zen, t);
    u.horizon.value.copy(a.hor).lerp(b.hor, t);
    u.sunColor.value.setRGB(L(a.glow[0], b.glow[0]), L(a.glow[1], b.glow[1]), L(a.glow[2], b.glow[2]));
    u.cloudCover.value = L(a.cloud, b.cloud);
    this.scene.environmentIntensity = L(a.env, b.env);
    // v1.5.1: a readable night floor – cool moonlight on the hemisphere, a touch more moon and IBL, the fog lifted a
    // little – so road edges, cars and zombie silhouettes read without a flashlight. InteriorSystem.applyLighting takes
    // this floor back out indoors, so unpowered interiors stay as dark as they were.
    const n = 1 - smoothstep(0.02, 0.3, this.sun.intensity / 3.5);
    this.nightFloor = { n, hemi: 0.2 * n, sun: 0.06 * n, env: 0.03 * n };
    if (n > 0.001) {
      this.hemi.intensity += this.nightFloor.hemi;
      this.hemi.color.lerp(MOON_SKY, 0.65 * n); this.hemi.groundColor.lerp(MOON_GND, 0.6 * n);
      this.sun.intensity += this.nightFloor.sun;
      this.scene.environmentIntensity += this.nightFloor.env;
      fog.color.lerp(MOON_FOG, 0.5 * n); fog.density *= 1 - 0.12 * n;
    }
    if (this.env) this.env.lightLevel = this.daylight;
    this.post?.();   // Phase 5: WeatherSystem layers clouds / rain / lightning on top
  }
}

// =====================================================================================
// v1.5.2  PROCEDURAL IBL: a city reflection probe, re-filtered through PMREMGenerator as the light changes
// =====================================================================================
// A dome shader paints what a street-level reflection should contain: the live sky (gradient, sun, clouds and
// storm cover, copied from the visible sky), a ring of building silhouettes with lit windows after dark, wet
// asphalt that mirrors the sky in the rain, and sodium-amber streetlight pools along the horizon at night.
// PMREMGenerator turns it into a pre-filtered cube UV map for scene.environment, so metal slides, car paint and
// glass, wet roads and slimy flesh catch matching reflections at every roughness. It only re-filters when the
// look has really changed (day <-> dusk <-> storm <-> night), throttled per quality preset, never mid-lightning.
const PROBE_VS = /* glsl */`
  varying vec3 vDir;
  void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const PROBE_FS = /* glsl */`
  uniform vec3 sunDir, zenith, horizon, fogColor, sunColor;
  uniform float cloudCover, night, storm, rain, lamps;
  varying vec3 vDir;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
  vec3 skyCol(vec3 d) {
    float h = clamp(d.y, 0.0, 1.0), sd = max(dot(d, sunDir), 0.0);
    vec3 col = mix(horizon, zenith, pow(h, 0.5));
    col += sunColor * (pow(sd, 5.0) * 0.45 + pow(sd, 48.0) * 0.8);
    if (d.y > 0.0) {
      float n = fbm(d.xz / (d.y + 0.1) * 1.1);
      float cover = smoothstep(cloudCover - 0.16, cloudCover + 0.24, n) * smoothstep(0.0, 0.1, d.y);
      vec3 cloud = mix(vec3(0.17, 0.155, 0.15), vec3(0.78, 0.6, 0.46), 0.5) * (0.55 + 0.45 * h) * (1.0 - 0.6 * storm);
      col = mix(col, cloud * (1.0 - 0.85 * night), cover);
      col += sunColor * smoothstep(0.9993, 0.9997, sd) * 8.0 * (1.0 - cover);       // capped disc: no fireflies
    }
    return col;
  }
  void main() {
    vec3 d = normalize(vDir);
    float az = atan(d.z, d.x);
    // skyline: 72 slabs of hashed height, a taller downtown cluster to the north (+Z)
    float seg = floor((az + 3.14159) / 6.28318 * 72.0);
    float tall = 0.05 + 0.22 * hash(vec2(seg, 3.0)) + 0.25 * smoothstep(0.6, 1.0, sin(az)) * hash(vec2(seg, 7.0));
    vec3 col;
    if (d.y > tall) {
      col = skyCol(d);
    } else if (d.y > -0.015) {
      vec3 facade = mix(fogColor * 0.55, horizon * 0.32, 0.5) * (0.65 + 0.35 * hash(vec2(seg, 11.0)));
      facade *= 1.0 - 0.75 * night;
      vec2 cell = vec2(floor(az * 160.0), floor(d.y * 90.0));
      float lit = step(0.72, hash(cell + seg)) * step(0.3, fract(az * 160.0)) * step(0.35, fract(d.y * 90.0));
      facade += vec3(1.0, 0.72, 0.42) * lit * night * 0.55 * lamps;
      col = mix(facade, fogColor, 0.35 * (1.0 - smoothstep(0.0, tall, d.y)));      // aerial haze at the base
    } else {
      vec3 asphalt = horizon * 0.16 * (1.0 - 0.85 * night) + vec3(0.006);
      vec3 mirror = skyCol(reflect(d, vec3(0.0, 1.0, 0.0))) * 0.55;
      col = mix(asphalt, mirror, 0.15 + 0.55 * rain);                               // wet streets mirror the sky
    }
    // streetlight pools + amber haze along the horizon after dark
    float k = (az + 3.14159) / 6.28318 * 14.0;
    float pole = exp(-pow((fract(k) - 0.5) * 9.0, 2.0)) * step(0.35, hash(vec2(floor(k), 5.0)));
    float band = exp(-pow((d.y - 0.03) * 22.0, 2.0));
    float pool = exp(-pow((d.y + 0.06) * 14.0, 2.0)) * exp(-pow((fract(k) - 0.5) * 4.0, 2.0));
    col += vec3(1.0, 0.56, 0.22) * night * lamps * (pole * band * 2.6 + pool * 0.55 + exp(-abs(d.y) * 9.0) * 0.06);
    gl_FragColor = vec4(col, 1.0);
  }`;

export class ReflectionProbe {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} scene          receives scene.environment
   * @param {object} opts { size: cube face size (64 / 128 / 256), interval: min seconds between re-filters }
   */
  constructor(renderer, scene, { size = 256, interval = 1.5 } = {}) {
    this.renderer = renderer; this.scene = scene; this.size = size; this.interval = interval;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.uniforms = {
      sunDir: { value: new THREE.Vector3(0.5, 0.3, -0.8).normalize() }, zenith: { value: new THREE.Color(0x4e5866) },
      horizon: { value: new THREE.Color(0xc79f7c) }, fogColor: { value: new THREE.Color(0x9c8a79) }, sunColor: { value: new THREE.Color(1, 0.62, 0.33) },
      cloudCover: { value: 0.55 }, night: { value: 0 }, storm: { value: 0 }, rain: { value: 0 }, lamps: { value: 1 },
    };
    this.envScene = new THREE.Scene();
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: PROBE_VS, fragmentShader: PROBE_FS, side: THREE.BackSide, depthWrite: false }));
    this.envScene.add(this.dome);
    this.target = null; this._t = 0; this._sig = ''; this.refreshes = 0;
  }

  /** copy the live look; re-filter when it changed enough. state: { sky, dayNight, weather, lamps, force } */
  update(dt, { sky, dayNight, weather, lamps = 1, force = false } = {}) {
    this._t -= dt;
    if (!force && (this._t > 0 || (weather?.flashLevel ?? 0) > 0.02)) return false;   // never bake a lightning flash
    const u = this.uniforms, su = sky?.material?.uniforms;
    if (su) {
      u.sunDir.value.copy(su.sunDir.value); u.zenith.value.copy(su.zenith.value); u.horizon.value.copy(su.horizon.value);
      u.fogColor.value.copy(su.fogColor.value); u.sunColor.value.copy(su.sunColor.value); u.cloudCover.value = su.cloudCover.value;
    }
    u.night.value = dayNight?.night ?? 0; u.storm.value = weather?.cur?.storm ?? 0; u.rain.value = weather?.cur?.rain ?? 0; u.lamps.value = lamps;
    const q = (x) => Math.round(x * 24);
    const c = u.horizon.value, z = u.zenith.value;
    const sig = [q(c.r), q(c.g), q(c.b), q(z.r), q(z.g), q(z.b), q(u.cloudCover.value), q(u.night.value), q(u.storm.value), q(u.rain.value), q(u.sunDir.value.y)].join(',');
    this._t = this.interval;
    if (!force && sig === this._sig) return false;
    this._sig = sig;
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 100, { size: this.size });
    const old = this.target; this.target = rt;
    this.scene.environment = rt.texture;
    old?.dispose();
    this.refreshes++;
    return true;
  }

  dispose() { this.target?.dispose(); this.pmrem.dispose(); this.dome.geometry.dispose(); this.dome.material.dispose(); }
}
