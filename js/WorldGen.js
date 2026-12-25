// WorldGen.js – v2.7: the seeded Random world. Pure planning (no three.js); HeroSites.js calls initWorld() once, at load,
// before anything is built. Classic worlds (WorldSeed.SEED === null) never run any of this.
//
// Strict order – each stage only uses what the stages before it decided:
//   1. POWER STATION  the Riverside Power Station is placed first, on open, gently rolling land just outside the county,
//                     clear of rivers, roads, POIs, landmarks and faction camps. It is the "restore main power" target in
//                     every seed (GridSystem moves the black-start yard to its gate) and the origin of the grid.
//   2. ROADS          the new city grows from the station: two east–west and three north–south streets, the plant road
//                     out to the station's gate, and one connector from the city to the nearest existing road.
//   3. POWER GRID     service poles along every new road, each with its distance along the feeder from the station
//                     (feedD) – buildings and poles get their energising time from where they really are on the line.
//   4. EVERYTHING ELSE 24 plots along the streets get the 14 other Dead Harvest buildings, seven Dead Roads enterable
//                     buildings and three filler towers (a seeded shuffle); then H-9, the cemetery and Fort Harvest get
//                     seeded spots out in the open world. Lore pins, camps, Plague Hearts, POIs and the county towns keep
//                     their places (saves and quests point at them), and every new site keeps clear of them.
//
// Every placement is a pure function of the seed (WorldSeed.rngFor(seed, stage)), so the same seed rebuilds the same
// world and saved keys (building ids, landmark ids) never move.
import * as CITY from './CityLayout.js';
import { CAMPS, CAMP_R } from './FactionSites.js';
import { SEED, GEN_VERSION, rngFor } from './WorldSeed.js';
import { LORE_PINS } from './LorePins.js';

export const CITY_NAME = 'Harlow';             // placeholder name for the new city (change freely – nothing keys on it)
export const CITY_HALF = { x: 216, z: 132 };  // the plot grid's half-extent around its centre (m)
export const STREET = { half: 4.2, shoulder: 1.4 };
export const ROW_Z = 75;                      // the two east–west streets run at centre z ± 75
export const PLOT_X = [-165, -105, -45, 45, 105, 165];
export const SETBACK = 11;                    // street centre → building front (lane, shoulder, sidewalk, a yard)
const GAP = 22;                               // city edge → station front / connector start
const CITY_IDS = ['anchor', 'school', 'fire', 'redline', 'police', 'hospital', 'apartments', 'birch', 'hawthorne', 'maple', 'depot', 'northgate', 'cornerstore', 'willow'];
const DR_ENTER = ['corner_store', 'clinic_interior', 'diner_cafe', 'hardware_store', 'apartment_2story', 'house_2story', 'gas_station'];
const DR_NAMES = { corner_store: 'Harlow Market', clinic_interior: 'Harlow Pharmacy', diner_cafe: 'Main Street Diner', hardware_store: 'Harlow Hardware',
  apartment_2story: 'Second Street Flats', house_2story: 'The Linden House', gas_station: 'Harlow Fuel' };
const TOWERS = ['office_tower', 'apartment_tower', 'office_tower'];
const OUTLYING = ['h9', 'cemetery', 'fort'];

// ---------------------------------------------------------------------------------------------------------- geometry
/** plot-local → world, three.js rotation.y convention (same as HeroSites.heroToWorld) */
export function rot(ry, lx, lz) { const c = Math.cos(ry), s = Math.sin(ry); return [lx * c + lz * s, -lx * s + lz * c]; }
/** world AABB of a local rect turned by ry and placed at (x, z) */
export function worldRect(x, z, ry, r, m = 0) {
  const P = [[r.x0, r.z0], [r.x1, r.z0], [r.x0, r.z1], [r.x1, r.z1]].map(([a, b]) => rot(ry, a, b));
  return { x0: x + Math.min(...P.map((p) => p[0])) - m, x1: x + Math.max(...P.map((p) => p[0])) + m, z0: z + Math.min(...P.map((p) => p[1])) - m, z1: z + Math.max(...P.map((p) => p[1])) + m };
}
const overlap = (a, b, m = 0) => a.x0 - m < b.x1 && b.x0 - m < a.x1 && a.z0 - m < b.z1 && b.z0 - m < a.z1;
const inRect = (r, x, z, m = 0) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m;

/** open land? county (+80 m), rivers, existing roads, POIs, landmarks, camps and the world edge all keep away */
function landOk(R, m, extra = []) {
  const W = CITY.WORLD_BOUNDS;
  if (R.x0 < W.x0 + 260 || R.x1 > W.x1 - 260 || R.z0 < W.z0 + 260 || R.z1 > W.z1 - 260) return false;
  for (const P of CITY.POIS) if (inRect(R, P.x, P.z, m + 90)) return false;
  for (const L of CITY.OUTER_LANDMARKS) if (inRect(R, L.x, L.z, m + 60)) return false;
  for (const c of CAMPS) if (inRect(R, c.x, c.z, m + CAMP_R + 140)) return false;
  for (const o of extra) if (overlap(R, o, m)) return false;
  const st = 16;
  for (let x = R.x0 - m; x <= R.x1 + m; x += st) for (let z = R.z0 - m; z <= R.z1 + m; z += st) {
    if (CITY.outsideCounty(x, z) < 80) return false;
    if (Math.abs(z - CITY.ashZ(x)) < CITY.ASH_RIVER.half + 70 || z < CITY.ashZ(x)) return false;   // the city stays on the county side of the Ash River
    if (Math.abs(x - CITY.riverX(z)) < CITY.RIVER.half + 50) return false;
    const q = CITY.roadQuery(x, z); if (q && q.d < q.road.half + q.road.shoulder + 12) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------- the plan
/**
 * @param {number} seed
 * @param {object} sites HERO_SITES as authored (rects, doors): plant, the 14 city buildings, h9 / cemetery / fort
 * @returns the world plan (all world coordinates, metres)
 */
export function planWorld(seed, sites) {
  const plan = { seed, gen: GEN_VERSION, name: CITY_NAME, roads: [], poles: [], place: {}, lots: [], notes: [] };
  const plant = sites.plant, pdoor = plantDoorX(plant);

  // ---- 1. power station (with the city it will feed) ---------------------------------------------------------------
  const R1 = rngFor(seed, 'station');
  const SIDES = { E: { ry: -Math.PI / 2, dir: [1, 0] }, W: { ry: Math.PI / 2, dir: [-1, 0] }, N: { ry: Math.PI, dir: [0, 1] }, S: { ry: 0, dir: [0, -1] } };
  // v2.9.9 (gen 3): the city goes where the old downtown stood, so a Random world starts with streets and buildings
  // around you (gen 2 built it 1.1–1.8 km out, around a far power station). Only if no downtown spot fits: the old search.
  let found = GEN_VERSION >= 3 ? downtownSite(R1, plant, pdoor, SIDES) : null;
  if (found) plan.downtown = true;
  for (let tries = 0; tries < 600 && !found; tries++) {
    const a = R1() * Math.PI * 2, d = 700 + R1() * 900, cx = Math.round(Math.cos(a) * d), cz = Math.round(215 + Math.sin(a) * d * 1.15);
    const side = 'EWNS'[Math.floor(R1() * 4)], streetZ = R1() < 0.5 ? -ROW_Z : ROW_Z;
    const S = stationAt(cx, cz, side, streetZ, plant, pdoor, SIDES);
    const cityR = { x0: cx - CITY_HALF.x, x1: cx + CITY_HALF.x, z0: cz - CITY_HALF.z, z1: cz + CITY_HALF.z };
    if (!landOk(S.rect, 20) || !landOk(cityR, 30)) continue;
    found = { cx, cz, side, streetZ, S, cityR };
  }
  if (!found) { plan.notes.push('no open site for the station – fell back to Classic'); return null; }
  const { cx, cz, side, streetZ, S: ST, cityR } = found;
  plan.station = { id: 'plant', x: ST.x, z: ST.z, ry: ST.ry, side, gate: ST.gate, rect: ST.rect };
  plan.city = { name: CITY_NAME, x: cx, z: cz, rect: cityR, side };
  plan.place.plant = { x: ST.x, z: ST.z, ry: ST.ry };

  // ---- 2. roads ----------------------------------------------------------------------------------------------------
  const mk = (id, name, pts, o = {}) => ({ id: `nc_${id}`, name, half: STREET.half, shoulder: STREET.shoulder, gen: true, pts: pts.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]), ...o });
  const HX = CITY_HALF.x - 11, ext = GAP + 2;
  // east–west: Main Street (−75) and Second Street (+75); one of them runs on out to the station when it sits east / west
  const ew = (z) => { let x0 = cx - HX, x1 = cx + HX; if ((side === 'E' || side === 'W') && z === cz + streetZ) { if (side === 'E') x1 = ST.gate[0]; else x0 = ST.gate[0]; } return [[x0, z], [x1, z]]; };
  plan.roads.push(mk('main', 'Main Street', ew(cz - ROW_Z), { city: true }), mk('second', 'Second Street', ew(cz + ROW_Z), { city: true }));
  // north–south: West End, Centre Street (runs on to the station when it sits north / south), East End
  const ns = (x, id, name) => { let z0 = cz - ROW_Z, z1 = cz + ROW_Z; if ((side === 'N' || side === 'S') && x === cx) { if (side === 'N') z1 = ST.gate[1]; else z0 = ST.gate[1]; } return mk(id, name, [[x, z0], [x, z1]], { city: true }); };
  plan.roads.push(ns(cx - HX, 'west', 'West End'), ns(cx, 'centre', 'Centre Street'), ns(cx + HX, 'east', 'East End'));
  if (plan.downtown) plan.stubs = trimStubs(plan, cityR, mk);   // v2.9.9: old county stubs now run into the new streets
  // the connector: from the city side that faces the county, to the nearest existing road
  const R2 = rngFor(seed, 'roads');
  const toCounty = [0 - cx, 215 - cz], L = Math.hypot(...toCounty);
  const exits = { E: [cx + HX, cz - ROW_Z], W: [cx - HX, cz - ROW_Z], N: [cx, cz + ROW_Z], S: [cx, cz - ROW_Z] };   // never the station's side
  const outDir = { E: [1, 0], W: [-1, 0], N: [0, 1], S: [0, -1] };
  // try the exit sides in order of how well they face the county; keep the first whose road stays clear of the city and
  // the station (else it bends round the nearest city corner)
  const order = Object.keys(exits).filter((k) => k !== side).sort((a, b) => (outDir[b][0] * toCounty[0] + outDir[b][1] * toCounty[1]) / L - (outDir[a][0] * toCounty[0] + outDir[a][1] * toCounty[1]) / L);
  const blocked = [{ ...cityR }, ST.rect].map((r) => ({ x0: r.x0 - 8, x1: r.x1 + 8, z0: r.z0 - 8, z1: r.z1 + 8 }));
  const clearPath = (pts) => { for (let k = 1; k < pts.length; k++) { const [ax, az] = pts[k - 1], [bx, bz] = pts[k], n = Math.ceil(Math.hypot(bx - ax, bz - az) / 4); for (let i = 0; i <= n; i++) { const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n; if (blocked.some((r) => inRect(r, x, z))) return false; } } return true; };
  let conn = null;
  const amp = 10 + R2() * 22, ph = R2() * 6.28;
  const wiggle = (from, to) => {
    const out = [], dx = to[0] - from[0], dz = to[1] - from[1], len = Math.hypot(dx, dz), n = Math.max(1, Math.round(len / 110)), nx = -dz / (len || 1), nz = dx / (len || 1);
    for (let i = 1; i < n; i++) { const t = i / n, w = Math.sin(t * Math.PI) * amp * Math.sin(ph + t * 5); out.push([from[0] + dx * t + nx * w, from[1] + dz * t + nz * w]); }
    return out;
  };
  for (const ks of order) {
    const [ex, ez] = exits[ks], od = outDir[ks];
    const start = [ex, ez], lead = [ex + od[0] * (CITY_HALF.x - HX + ext), ez + od[1] * (CITY_HALF.z - ROW_Z + ext)];
    const target = nearestRoadPoint(lead[0], lead[1], plan.downtown); if (!target) continue;
    let pts = [start, lead, ...wiggle(lead, [target.x, target.z]), [target.x, target.z]];
    if (!clearPath(pts.slice(1))) {
      // bend round the city corner nearest the target, 40 m out
      const corners = [[cityR.x0 - 40, cityR.z0 - 40], [cityR.x1 + 40, cityR.z0 - 40], [cityR.x0 - 40, cityR.z1 + 40], [cityR.x1 + 40, cityR.z1 + 40]];
      const cn = corners.sort((a, b) => Math.hypot(a[0] - target.x, a[1] - target.z) - Math.hypot(b[0] - target.x, b[1] - target.z))[0];
      const elbow = Math.abs(od[0]) ? [lead[0], cn[1]] : [cn[0], lead[1]];
      pts = [start, lead, elbow, cn, ...wiggle(cn, [target.x, target.z]), [target.x, target.z]];
      if (!clearPath(pts.slice(1))) continue;
    }
    conn = pts; plan.connector = { from: start, to: [target.x, target.z], road: target.road.id, side: ks };
    break;
  }
  if (!conn) { plan.notes.push('connector: no clear route'); return null; }
  plan.roads.push(mk('link', `${CITY_NAME} Road`, conn));

  // ---- 3. power grid: poles along the new roads, distance along the feeder from the station gate ------------------
  const graph = roadGraph(plan.roads, ST.gate);
  plan.feedD = (x, z) => feedDistance(graph, x, z);
  const rects = [];   // filled in stage 4 (poles stay off building plots) – poles are placed after the plots below

  // ---- 4. everything else ----------------------------------------------------------------------------------------
  const R4 = rngFor(seed, 'plots');
  const plots = [];
  for (const [ri, row] of [[0, { s: -ROW_Z, ry: 0 }], [1, { s: -ROW_Z, ry: Math.PI }], [2, { s: ROW_Z, ry: 0 }], [3, { s: ROW_Z, ry: Math.PI }]]) {
    PLOT_X.forEach((px, i) => plots.push({ n: ri * 6 + i, px, s: row.s, ry: row.ry, central: Math.abs(px) < 60 }));
  }
  // the three towers take central plots (the modern block), the rest is a seeded shuffle
  const central = shuffle(plots.filter((p) => p.central), R4), outer = plots.filter((p) => !p.central);
  const towerPlots = central.slice(0, TOWERS.length), rest = shuffle([...central.slice(TOWERS.length), ...outer], R4);
  const items = shuffle([...CITY_IDS.map((id) => ({ kind: 'dh', id, r: sites[id].rect })), ...DR_ENTER.map((m) => ({ kind: 'dr', model: m, r: CITY.FOOT[m] }))], R4);
  const putOn = (p, r) => {   // centre of a local rect so its front edge stands SETBACK from the street, centred on the plot
    const front = r.z1, mid = (r.x0 + r.x1) / 2;
    if (p.ry === 0) return { x: cx + p.px - mid, z: cz + p.s - SETBACK - front, ry: 0 };
    return { x: cx + p.px + mid, z: cz + p.s + SETBACK + front, ry: Math.PI };
  };
  items.forEach((it, i) => {
    const p = rest[i], at = putOn(p, it.r);
    rects.push(worldRect(at.x, at.z, at.ry, it.r, 1));
    if (it.kind === 'dh') plan.place[it.id] = { ...at, plot: p.n };
    else plan.lots.push({ id: `nc_${p.n}`, model: it.model, name: DR_NAMES[it.model], x: at.x, z: at.z, ry: at.ry, enter: true, plot: p.n });
  });
  towerPlots.forEach((p, i) => { const m = TOWERS[i], at = putOn(p, CITY.FOOT[m]); rects.push(worldRect(at.x, at.z, at.ry, CITY.FOOT[m], 1)); plan.lots.push({ id: `nc_t${p.n}`, model: m, x: at.x, z: at.z, ry: at.ry, enter: false, plot: p.n, tint: i }); });

  // densify (v2.7.2): fill the gaps along each street with more buildings – a few enterable homes and shops, the rest solid
  // storefronts and houses (Districts.js filler) – fronted on the street like the plots, on the same pad, off every road
  plan.infill = infillLots(cx, cz, rects, rngFor(seed, 'infill'), ST.rect);
  for (const L of plan.infill) { plan.lots.push(L); rects.push(L.rect); }

  // poles (stage 3 output, placed now that the plots are known): every 36 m, 7 m off the centre line, off every plot
  for (const r of plan.roads) {
    const segs = r.pts; let carry = 18;
    for (let k = 0; k < segs.length - 1; k++) {
      const [ax, az] = segs[k], [bx, bz] = segs[k + 1], len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / (len || 1), uz = (bz - az) / (len || 1);
      for (let t = carry; t < len; t += 36) {
        const x = ax + ux * t - uz * 7, z = az + uz * t + ux * 7;
        if (rects.some((R) => inRect(R, x, z, 1.5)) || inRect(ST.rect, x, z, 2)) continue;
        if (plan.poles.some((q) => Math.hypot(q.x - x, q.z - z) < 14)) continue;
        plan.poles.push({ id: `nc-${plan.poles.length}`, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, ry: Math.atan2(ux, uz), d: Math.round(plan.feedD(x, z)) });
      }
      carry = Math.max(0, 36 - ((len - carry) % 36));
    }
  }

  // outlying compounds: seeded spots, square to the world, clear of everything above and of each other
  const R5 = rngFor(seed, 'outlying');
  const taken = [cityR, ST.rect];
  for (const id of OUTLYING) {
    const s = sites[id]; if (!s) continue;
    let spot = null;
    for (let tries = 0; tries < 500 && !spot; tries++) {
      const a = R5() * Math.PI * 2, d = 650 + R5() * 1400, x = Math.round(Math.cos(a) * d), z = Math.round(215 + Math.sin(a) * d * 1.2), ry = Math.floor(R5() * 4) * Math.PI / 2;
      const r = worldRect(x, z, ry, s.rect);
      if (!landOk(r, 25, taken.map((t) => ({ x0: t.x0 - 150, x1: t.x1 + 150, z0: t.z0 - 150, z1: t.z1 + 150 })))) continue;
      spot = { x, z, ry, rect: r };
    }
    if (spot) { plan.place[id] = { x: spot.x, z: spot.z, ry: spot.ry }; taken.push(spot.rect); }
    else plan.notes.push(`${id}: no open spot – kept its Classic place`);
  }
  // three Plague Hearts that stood in the old downtown move to the new city's outskirts (ids stay – saves map)
  const R6 = rngFor(seed, 'hearts'); plan.hearts = [];
  for (let tries = 0; tries < 900 && plan.hearts.length < 3; tries++) {
    const side = Math.floor(R6() * 4), t = R6() * 2 - 1, out = 45 + R6() * 45;
    const x = side < 2 ? cx + t * CITY_HALF.x : cx + (side === 2 ? 1 : -1) * (CITY_HALF.x + out), z = side < 2 ? cz + (side === 0 ? 1 : -1) * (CITY_HALF.z + out) : cz + t * CITY_HALF.z;
    const r = { x0: x - 10, x1: x + 10, z0: z - 10, z1: z + 10 };
    if (taken.some((T) => inRect(T, x, z, 30)) || plan.roads.some((rd) => rd.pts.some((p2, i) => i && segDist(rd.pts[i - 1], p2, x, z) < 20))) continue;
    if (!(plan.downtown ? townOk(r, 6) : landOk(r, 10)) || plan.hearts.some((h) => Math.hypot(h.x - x, h.z - z) < 120)) continue;   // v2.9.9: a downtown city's outskirts are inside the county
    plan.hearts.push({ x: Math.round(x), z: Math.round(z) });
  }
  // two of the parked cars that waited in the old downtown wait on Main and Second Street instead
  plan.parking = { car2: { x: cx - 120, z: cz - ROW_Z + 6.4, yaw: 0, where: `Main Street, ${CITY_NAME}` }, sportcar2: { x: cx + 120, z: cz + ROW_Z - 6.4, yaw: Math.PI, where: `Second Street, ${CITY_NAME}` } };
  plan.rects = rects;
  // every building's door path: from the middle of its front edge straight out to its street (kept clear of solid scatter)
  const doorPaths = [];
  for (const [id, at] of Object.entries(plan.place)) { if (!sites[id] || ['h9', 'cemetery', 'fort'].includes(id)) continue; const [fx, fz] = rot(at.ry, 0, sites[id].rect.z1), [dx, dz] = rot(at.ry, 0, SETBACK + 2); doorPaths.push([[at.x + fx, at.z + fz], [at.x + fx + dx, at.z + fz + dz]]); }
  for (const L of plan.lots) { const F = CITY.FOOT[L.model], [fx, fz] = rot(L.ry, CITY.DOOR_X[L.model] ?? (F.x0 + F.x1) / 2, F.z1),   /* v3.0.7b: the real door, not the middle of the front */ [dx, dz] = rot(L.ry, 0, SETBACK + 2); doorPaths.push([[L.x + fx, L.z + fz], [L.x + fx + dx, L.z + fz + dz]]); }
  plan.doorPaths = doorPaths;
  plan.scatter = planScatter(plan, cx, cz, ST, rngFor(seed, 'scatter'));   // v2.7.2: the collapsed-city layer (CityScatter.js)
  plan.paving = { bays: plan.scatter.bays ?? [], lots: plan.scatter.lots ?? [] };   // v2.9.7: kerb bays + parking lots (CityScatter)
  plan.story = planStory(plan, rngFor(seed, 'story'));   // v3.0.4: set-pieces, painted messages, notes (own rng – the rest of the seed is unchanged)
  return plan;
}

// ---------------------------------------------------------------------------------------------------------- v2.7.2 density
const ROWS = [{ s: -ROW_Z, ry: 0 }, { s: -ROW_Z, ry: Math.PI }, { s: ROW_Z, ry: 0 }, { s: ROW_Z, ry: Math.PI }];
const INFILL = { centre: ['storefront', 'storefront', 'corner_store', 'diner_cafe', 'storefront', 'hardware_store'], outer: ['suburban_house', 'house_2story', 'suburban_house', 'apartment_2story'] };
const INFILL_ENTER = new Set(['corner_store', 'diner_cafe', 'hardware_store', 'apartment_2story']);   // + every 3rd house
/** gaps ≥ 17 m along a row's frontage, between the plot buildings and clear of the cross streets, get buildings */
function infillLots(cx, cz, rects, R, stRect) {
  const out = []; let n = 0, houses = 0;
  const HX = CITY_HALF.x - 11, cross = [cx - HX, cx, cx + HX];
  ROWS.forEach((row) => {
    const front = (r) => (row.ry === 0 ? r.z1 > cz + row.s - SETBACK - 30 && r.z0 < cz + row.s : r.z0 < cz + row.s + SETBACK + 30 && r.z1 > cz + row.s);
    const taken = rects.filter(front).map((r) => [r.x0 - 3, r.x1 + 3]).concat(cross.map((x) => [x - 11, x + 11])).sort((a, b) => a[0] - b[0]);
    let x = cx - HX;
    const gaps = [];
    for (const [a, b] of taken) { if (a - x >= 17) gaps.push([x, a]); x = Math.max(x, b); }
    if (cx + HX - x >= 17) gaps.push([x, cx + HX]);
    for (const [g0, g1] of gaps) {
      let at = g0 + 1;
      while (true) {
        const central = Math.abs((at + g1) / 2 - cx) < 80, pool = central ? INFILL.centre : INFILL.outer;
        const model = pool[Math.floor(R() * pool.length)], F = CITY.FOOT[model], w = F.x1 - F.x0;
        if (at + w + 1 > g1) break;
        const px = at + w / 2 - (F.x0 + F.x1) / 2 * (row.ry === 0 ? 1 : -1);
        const z = row.ry === 0 ? cz + row.s - SETBACK - F.z1 : cz + row.s + SETBACK + F.z1;
        const r = worldRect(px, z, row.ry, F, 1);
        if (!overlap(r, stRect, 2) && !rects.some((q) => overlap(q, r, 1)) && !out.some((q) => overlap(q.rect, r, 1))) {
          const house = /house/.test(model), enter = out.filter((q) => q.enter).length < 6 && (INFILL_ENTER.has(model) || (house && houses++ % 3 === 0));   // ≤ 6 more interiors to stream
          // v2.9.9: every infill building with an interior template is enterable now – the first 6 stream as before (enter);
          // the rest (swap) keep their instanced shell and swap the full building in only when you are close
          const swap = !enter && SWAP_MODELS.has(model), street = row.s < 0 ? 'Main Street' : 'Second Street';
          const num = 2 * Math.max(1, Math.round((px - (cx - HX)) / 6)) + (row.ry === 0 ? 0 : 1);
          out.push({ id: `nc_i${n++}`, model, name: enter || swap ? infillName(model, num, street, out.filter((q) => q.model === model).length) : undefined, x: px, z, ry: row.ry, enter, ...(swap ? { swap: true } : {}), tint: Math.floor(R() * 4), rect: r });
        }
        at += w + 2 + R() * 3;
      }
    }
  });
  return out;
}
const INFILL_NAMES = { corner_store: 'Harlow Corner Grocer', diner_cafe: 'Night Owl Cafe', hardware_store: 'Westside Tool & Supply', apartment_2story: 'Linden Court Flats', suburban_house: 'A Harlow house', house_2story: 'A Harlow house' };
/** v2.9.9: models with an interior template (InteriorSystem spec via CityLayout.SPEC_OF) – storefront.glb is a solid,
 *  boarded shell and stays sealed until it has a hollow version */
export const SWAP_MODELS = new Set(['corner_store', 'diner_cafe', 'hardware_store', 'apartment_2story', 'suburban_house', 'house_2story']);
const SHOP_NAMES = { corner_store: ['Harlow Corner Grocer', 'Second Street Market', 'Main Street Foods', 'Pantry Plus'], diner_cafe: ['Night Owl Cafe', 'Blue Plate Diner', 'Harlow Grill'], hardware_store: ['Westside Tool & Supply', 'Harlow Hardware', 'Main Street Hardware'], apartment_2story: ['Linden Court Flats', 'Harlow Terrace', 'Second Street Flats', 'Mercer Court'] };
/** a unique-ish name per building: houses get a street number, shops a name from their pool (the n-th of that kind) */
function infillName(model, num, street, n) {
  if (/house/.test(model)) return `${num} ${street}`;
  const pool = SHOP_NAMES[model] ?? [INFILL_NAMES[model]]; return pool[n % pool.length];
}

/**
 * The collapsed-city scatter: a pure, seeded list of { k: kind, x, z, ry, s (scale), t (tilt), v (variant) }.
 * Driving-lane rule: nothing but flat stains on a road's inner 3.2 m either side of its centre line; parked / crashed cars
 * sit with their inner edge ≥ 3.2 m out (half on the shoulder or the kerb). Everything else stays off the asphalt and
 * shoulder, out of every building footprint, the station pad, and the 5 m in front of each building's door.
 */
function planScatter(plan, cx, cz, ST, R) {
  const out = [], streets = plan.roads.filter((r) => r.city || r.id === 'nc_link');
  const C = plan.city.rect, RH = STREET.half, RS = STREET.half + STREET.shoulder;
  const roadD = (x, z) => { let d = Infinity; for (const r of plan.roads) for (let i = 1; i < r.pts.length; i++) d = Math.min(d, segDist(r.pts[i - 1], r.pts[i], x, z)); return d; };
  const blocked = (x, z, rad) => plan.rects.some((r) => inRect(r, x, z, rad + 0.6)) || inRect(ST.rect, x, z, rad + 3);
  const atDoor = (x, z) => plan.doorPaths.some(([a, b]) => segDist(a, b, x, z) < 3.2);   // a 6.4 m wide clear path to every door
  const inCity = (x, z, m = 24) => inRect(C, x, z, m);
  const offRoad = (x, z, rad) => roadD(x, z) > RS + rad + 0.3;
  const bays = [], lots = [];   // v2.9.7: painted kerb bays and small parking lots (CityScatter paves and paints them)
  const put = (k, x, z, o = {}) => out.push({ k, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, ry: Math.round((o.ry ?? R() * 6.283) * 1000) / 1000, s: Math.round((o.s ?? 1) * 100) / 100, t: Math.round((o.t ?? 0) * 1000) / 1000, v: o.v ?? 0, ...(o.h ? { h: Math.round(o.h * 100) / 100 } : {}) });
  // 1. vehicles along every street edge: parked, nosed in, a few shoved onto the kerb; never inside the 3.2 m half-lane
  const CARS = ['rusted_car', 'pickup_truck', 'stylized_sedan1', 'stylized_car2', 'stylized_microbus4', 'police_car'];
  for (const r of streets) for (let i = 1; i < r.pts.length; i++) {
    const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
    for (let t = 16; t < L - 16; t += 9 + R() * 12) for (const side of [-1, 1]) {
      if (R() > (r.city ? 0.4 : 0.16)) continue;
      // v2.9.7: three in four park properly – square to the kerb in a painted bay on a city street; the rest are the old
      // apocalypse strays (shoved onto the kerb, skewed across the parking strip)
      const kerb = R() < 0.22, bay = r.city && !kerb && R() < 0.75, off = kerb ? RS + 0.9 : bay ? RH + 1.25 : RH + 0.55 + R() * 0.3, x = ax + ux * t - uz * off * side, z = az + uz * t + ux * off * side;
      if (plan.roads.some((q) => q !== r && q.pts.some((p2, j) => j && segDist(q.pts[j - 1], p2, x, z) < RS + 6))) continue;   // keep junctions clear
      if (blocked(x, z, 2.2)) continue;
      const yaw = Math.atan2(ux, uz) + (R() < 0.5 ? 0 : Math.PI) + (kerb ? (R() - 0.5) * 1.1 : (R() - 0.5) * (bay ? 0.04 : 0.3));
      put('car', x, z, { ry: yaw, v: Math.floor(R() * CARS.length) + (R() < (bay ? 0.12 : 0.3) ? 100 : 0) });   // v ≥ 100: burned-out shell
      if (bay) bays.push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, ry: Math.round(Math.atan2(ux, uz) * 1000) / 1000 });
    }
  }
  // 2. the open ground inside the city: sample a 3 m grid; the further from buildings and roads, the denser and wilder
  const open = [];
  for (let x = C.x0 - 16; x <= C.x1 + 16; x += 4) for (let z = C.z0 - 16; z <= C.z1 + 16; z += 4) {
    const jx = x + (R() - 0.5) * 3.4, jz = z + (R() - 0.5) * 3.4, rd = roadD(jx, jz);
    if (rd < RS + 0.5 || blocked(jx, jz, 0.4)) continue;
    const bd = Math.min(...plan.rects.map((r) => Math.hypot(Math.max(r.x0 - jx, 0, jx - r.x1), Math.max(r.z0 - jz, 0, jz - r.z1))));
    open.push({ x: jx, z: jz, rd, bd, room: Math.min(rd - RS, bd) });
  }
  for (const p of open) {
    const q = R(), wild = Math.min(1, p.room / 14), edge = !inCity(p.x, p.z, 0);
    if (p.rd < RS + 1.6) { if (q < 0.5) put('weed', p.x, p.z, { s: 0.6 + R() * 0.6 }); continue; }               // kerb-crack weeds
    if (p.bd < 1.4) { if (q < 0.35) put(R() < 0.6 ? 'weed' : 'rubble', p.x, p.z, { s: 0.7 + R() * 0.6 }); continue; }   // around foundations
    if (q < 0.04 + 0.12 * wild && p.room > 3) { const dead = R() < 0.22; put(dead ? 'deadtree' : 'tree', p.x, p.z, { s: 0.85 + R() * 0.35, t: dead && R() < 0.3 ? 0.04 + R() * 0.06 : 0, h: 0.85 + R() * 0.35, v: Math.floor(R() * 3) }); }   // v2.9.7: upright, sized like real trees, three shapes
    else if (q < 0.16 + 0.16 * wild) put('bush', p.x, p.z, { s: 0.6 + R() * 0.9 });
    else if (q < 0.58 || edge) put('grass', p.x, p.z, { s: 0.7 + R() * 0.8 });
    else if (q < 0.62 && p.room > 2 && p.bd < 9) { const k = ['barrel', 'tire', 'crate', 'trash', 'trash', 'cart', 'luggage', 'tire'][Math.floor(R() * 8)]; put(k, p.x, p.z, { s: 0.85 + R() * 0.3, t: TIPS.has(k) && R() < 0.3 ? 1.57 : 0 }); }   // v2.9.7: clutter only by the buildings, half as much
  }
  // v2.9.7: a 14 × 11 m lot facing its nearest street, 2–4 cars in 2.8 m stalls (one may be burned out)
  const lotAt = (p) => {
    let best = null; for (const r of streets) for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i], d = segDist(a, b, p.x, p.z); if (!best || d < best.d) best = { d, a, b }; }
    if (!best) return false;
    const ux = best.b[0] - best.a[0], uz = best.b[1] - best.a[1], L = Math.hypot(ux, uz) || 1, ry = Math.atan2(ux / L, uz / L);
    const cs = Math.cos(ry), sn = Math.sin(ry), at = (u, w) => [p.x + sn * u + cs * w, p.z + cs * u - sn * w];   // u along the street, w across
    for (const [u, w] of [[-7, -5.5], [7, -5.5], [-7, 5.5], [7, 5.5], [0, 0]]) { const [x, z] = at(u, w); if (blocked(x, z, 0.8) || !offRoad(x, z, 0.5) || plan.doorPaths.some(([a, b]) => segDist(a, b, x, z) < 3.4)) return false; }
    lots.push({ x: Math.round(p.x * 100) / 100, z: Math.round(p.z * 100) / 100, ry: Math.round(ry * 1000) / 1000, w: 14, d: 11 });
    const n = 2 + Math.floor(R() * 3), stalls = [-4.2, -1.4, 1.4, 4.2].sort(() => R() - 0.5).slice(0, n);
    for (const u of stalls) { const [x, z] = at(u, -2.2 + (R() < 0.5 ? 0 : 4.4)); put('car', x, z, { ry: ry + Math.PI / 2 + (R() < 0.5 ? 0 : Math.PI) + (R() - 0.5) * 0.06, v: Math.floor(R() * CARS.length) + (R() < 0.15 ? 100 : 0) }); }
    return true;
  };
  // 3. the biggest gaps: a fallen tree, a cluster of dumped cars or a camp (bedrolls, a tarp, a cooler, a fire pit)
  const big = open.filter((p) => p.room > 9).sort((a, b) => b.room - a.room);
  const used = [];
  for (const p of big) {
    if (used.some((u) => Math.hypot(u.x - p.x, u.z - p.z) < 26) || used.length >= 14) continue;
    used.push(p); const pick = used.length % 3;
    if (pick === 0) { put('campfire', p.x, p.z); for (let i = 0; i < 3; i++) { const a = R() * 6.28, d = 2.2 + R() * 1.2; put(['bedroll', 'bedroll', 'cooler'][i], p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, { ry: a }); } put('tarp', p.x + 3.5, p.z + 1, { ry: R() * 6.28 }); }
    else if (pick === 1 && lotAt(p)) { /* v2.9.7: a small parking lot, its cars nose-in to the stalls */ }
    else if (pick === 1) { for (let i = 0; i < 2 + Math.floor(R() * 2); i++) { const a = R() * 6.28, d = 3 + R() * 4; const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d; if (!blocked(x, z, 2.4) && offRoad(x, z, 2.4)) put('car', x, z, { v: Math.floor(R() * CARS.length) + (R() < 0.5 ? 100 : 0) }); } }
    else put('fallen', p.x, p.z, { s: 0.9 + R() * 0.4 });
  }
  // 4. street life: barricades and furniture on lawns, luggage and carts on the sidewalks, a few blood stains on the road
  for (const r of streets) for (let i = 1; i < r.pts.length; i++) {
    const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L;
    for (let t = 8; t < L - 8; t += 9 + R() * 14) {   // v2.9.7: sparser (was 6–16 m)
      const side = R() < 0.5 ? -1 : 1, q = R();
      if (q < 0.10) {   // v2.9.8: never on a junction (a flat dark-red disc there read as a bug), and a little smaller
        const off = (R() - 0.5) * 2 * (RH - 0.8), x = ax + ux * t - uz * off, z = az + uz * t + ux * off, sc = 0.7 + R() * 0.8;
        if (!plan.roads.some((q2) => q2 !== r && q2.pts.some((p2, j) => j && segDist(q2.pts[j - 1], p2, x, z) < RS + 10))) put('blood', x, z, { s: sc });
        continue;
      }
      const off = RS + 3.0 + R() * 1.6, x = ax + ux * t - uz * off * side, z = az + uz * t + ux * off * side;   // v3.0.7b: the yard strip past the sidewalk (was RS + 1–3.5: on it)
      if (blocked(x, z, 0.8) || roadD(x, z) < RS + 2.8) continue;
      const k = q < 0.25 ? 'barricade' : q < 0.4 ? 'luggage' : q < 0.5 ? 'cart' : q < 0.6 ? 'sofa' : q < 0.7 ? 'chair' : q < 0.8 ? 'dumpster' : 'trash';
      put(k, x, z, { ry: Math.atan2(ux, uz) + (R() - 0.5) * 1.2, t: TIPS.has(k) && R() < 0.25 ? 1.57 : 0 });   // v2.9.7: only small things lie on their side
    }
  }
  // v3.0.7b: nothing solid on a sidewalk (RS + 0.2 … RS + 2.0 of a city street) or in a parking lot / its driveway, and a
  // clear path to every door (atDoor – now aimed at the real doorway)
  const RAD = { sofa: 1.1, dumpster: 1.3, barricade: 1.3, cart: 0.7, fallen: 3, tree: 0.6, deadtree: 0.6, bush: 0.7, campfire: 1, tarp: 1.5, car: 2.2 };
  const streetD = (x, z) => { let d = Infinity; for (const r of streets) for (let i = 1; i < r.pts.length; i++) d = Math.min(d, segDist(r.pts[i - 1], r.pts[i], x, z)); return d; };
  const onWalk = (o) => { const d = streetD(o.x, o.z), rad = RAD[o.k] ?? 0.5; return d > RS - 0.3 - rad && d < RS + 2.2 + rad; };
  const lotBoxes = lots.map((L) => {   // a lot's pad + the 4 m driveway from its street-side edge to the street
    let best = null; for (const r of streets) for (let i = 1; i < r.pts.length; i++) { const a = r.pts[i - 1], b = r.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((L.x - a[0]) * dx + (L.z - a[1]) * dz) / L2)), px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(L.x - px, L.z - pz); if (!best || d < best.d) best = { d, px, pz }; }
    return { L, drive: best && best.d < 40 ? [[L.x, L.z], [best.px, best.pz]] : null };
  });
  const inLot = (o) => lotBoxes.some(({ L, drive }) => {
    const cs = Math.cos(L.ry), sn = Math.sin(L.ry), dx = o.x - L.x, dz = o.z - L.z, u = dx * sn + dz * cs, w = dx * cs - dz * sn, m = (RAD[o.k] ?? 0.5) + 0.4;
    return (Math.abs(u) < L.w / 2 + m && Math.abs(w) < L.d / 2 + m) || (drive && segDist(drive[0], drive[1], o.x, o.z) < 2 + m);
  });
  const flat = (k) => k === 'grass' || k === 'weed' || k === 'blood';
  const keep = out.filter((o) => (flat(o.k) && !(o.k !== 'blood' && inLot(o))) || (o.k === 'car' ? !atDoor(o.x, o.z) : !atDoor(o.x, o.z) && !onWalk(o) && !inLot(o)));
  keep.bays = bays; keep.lots = lots;   // v2.9.7 (array props – the scatter list itself stays the same shape)
  return keep;
}
/**
 * v3.0.4 (Phase C1): the story a Random city tells without words. Appends props to plan.scatter and returns
 * { pieces: [{ kind, x, z }], paint: [{ text, x, z, ry, w, col }], pins: [lore pins] }.
 *  - an evacuation checkpoint where the road from home meets the city: sandbags, tents, body bags, a cruiser, one lane
 *    barricaded (the other stays open), "EVACUATION POINT — CLOSED" painted on the road, a clipboard note;
 *  - a pile-up on another road in: cars nose to tail across one lane and the shoulder, one burned out, luggage, blood;
 *  - a last stand at one enterable house: barricades and a tipped sofa beside the porch (the door stays clear), blood,
 *    a message painted on the street out front, a note nailed to the door;
 *  - three more messages sprayed on the streets.
 * Pure and seeded; roads stay drivable (nothing in the open lane), doors stay clear.
 */
export function planStory(plan, R) {
  const out = { pieces: [], paint: [], pins: [] }, sc = plan.scatter, RS = STREET.half + STREET.shoulder, RH = STREET.half;
  if (!sc || !plan.roads?.length) return out;
  // v3.0.8b: a story prop clears the ordinary clutter it would overlap (bushes, junk, parked cars) – the scene wins
  const SR = { tent: 2.4, sandbag: 1.25, bodybag: 1.0, car: 2.4, crate: 0.5, barrel: 0.45, luggage: 0.45, barricade: 1.4, sofa: 1.1, blood: 0 };
  const OR = { tree: 0.9, deadtree: 0.8, bush: 0.8, car: 2.3, dumpster: 1.3, sofa: 1.1, barricade: 1.3, cart: 0.7, fallen: 3, tarp: 1.5, campfire: 1 };
  const walks = plan.roads.filter((r) => r.city || r.id === 'nc_link' || /^nc_s_/.test(r.id));
  const onWalk = (x, z, rad) => { for (const r of walks) for (let i = 1; i < r.pts.length; i++) { const d = segDist(r.pts[i - 1], r.pts[i], x, z); if (d > RS - 0.3 - rad && d < RS + 2.2 + rad) return true; } return false; };
  const put = (k, x, z, o = {}) => {
    const r = SR[k] ?? 0.5;
    if (!['car', 'barricade', 'blood', 'luggage'].includes(k) && onWalk(x, z, r * 0.6)) return;   // v3.0.8b: never on any sidewalk (a checkpoint by a junction met the cross street's)
    if (r > 0) for (let i = sc.length - 1; i >= 0; i--) { const q = sc[i]; if (q.story || q.k === 'grass' || q.k === 'weed' || q.k === 'blood') continue; if (Math.hypot(q.x - x, q.z - z) < r + (OR[q.k] ?? 0.5)) sc.splice(i, 1); }
    sc.push({ k, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, ry: Math.round((o.ry ?? R() * 6.283) * 1000) / 1000, s: o.s ?? 1, t: o.t ?? 0, v: o.v ?? 0, story: true });
  };
  const bad = (x, z, rad) => (plan.rects ?? []).some((r) => inRect(r, x, z, rad + 0.6)) || (plan.station && inRect(plan.station.rect, x, z, rad + 3)) || (plan.doorPaths ?? []).some(([a, b]) => segDist(a, b, x, z) < 2.6);
  const at = (road, f) => {   // a point f (0..1) along a road + its direction and left normal
    const P = road.pts; let L = 0; for (let i = 1; i < P.length; i++) L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    let want = f * L; for (let i = 1; i < P.length; i++) { const [ax, az] = P[i - 1], [bx, bz] = P[i], l = Math.hypot(bx - ax, bz - az); if (want <= l || i === P.length - 1) { const t = Math.min(1, want / (l || 1)), ux = (bx - ax) / (l || 1), uz = (bz - az) / (l || 1); return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, ux, uz, nx: -uz, nz: ux, ry: Math.atan2(ux, uz), L }; } want -= l; }
    return null;
  };
  const off = (p, along, side) => ({ x: p.x + p.ux * along + p.nx * side, z: p.z + p.uz * along + p.nz * side });
  const pin = (k, x, z, title, note) => out.pins.push({ id: `story_${plan.seed}_${k}`, x: Math.round(x), z: Math.round(z), r: 10, title, sector: plan.name ?? 'The city', note });
  const roadsIn = ['nc_s_southlink', 'nc_link', 'nc_s_west', 'nc_s_east', 'nc_s_south'].map((id) => plan.roads.find((r) => r.id === id)).filter(Boolean);

  // 1. the evacuation checkpoint – where the first road in meets the city
  const r1 = roadsIn[0];
  if (r1) {
    const fromCity = r1.id === 'nc_s_southlink' ? 0.18 : 0.3, p = at(r1, r1.pts[0][1] > r1.pts[r1.pts.length - 1][1] ? fromCity : 1 - fromCity);
    if (p && p.L > 40) {
      out.pieces.push({ kind: 'checkpoint', x: p.x, z: p.z });
      for (const a of [-3.2, 0, 3.2]) { const q = off(p, a, RH * 0.5); put('barricade', q.x, q.z, { ry: p.ry + Math.PI / 2 }); }   // one lane shut, the other open
      for (const side of [-1, 1]) for (let a = -7; a <= 7; a += 2.5) { const q = off(p, a, side * (RS + 2.7)); if (!bad(q.x, q.z, 0.6)) put('sandbag', q.x, q.z, { ry: p.ry }); }   // v3.0.8b: just past the sidewalk (was RS + 1.3: on it)
      for (const [a, sd] of [[-4, -(RS + 9)], [4, -(RS + 9)]]) { const q = off(p, a, sd); if (!bad(q.x, q.z, 2)) put('tent', q.x, q.z, { ry: p.ry + Math.PI / 4 }); }
      for (let i = 0; i < 4; i++) { const q = off(p, -6 + i * 1.3, RS + 5); if (!bad(q.x, q.z, 0.6)) put('bodybag', q.x, q.z, { ry: p.ry + Math.PI / 2 + (R() - 0.5) * 0.2 }); }
      { const q = off(p, 9, RS + 3.2); if (!bad(q.x, q.z, 2.2)) put('car', q.x, q.z, { ry: p.ry + 0.1, v: 5 }); }   // the cruiser
      for (let i = 0; i < 3; i++) { const q = off(p, -2 + i * 1.1, -(RS + 4.5)); if (!bad(q.x, q.z, 0.5)) put(i === 2 ? 'barrel' : 'crate', q.x, q.z); }
      { const q = off(p, -9, -RH * 0.5); out.paint.push({ text: 'EVACUATION POINT — CLOSED', x: q.x, z: q.z, ry: p.ry, w: 6.5, col: '#e8e2d0' }); }
      { const q = off(p, 0, -(RS + 6)); pin('evac', q.x, q.z, 'Evacuation checkpoint', 'Clipboard on a folding table: "Day 3. No more buses. Told the line to wait for the next one. They waited." The last forty names have no tick beside them.'); }
    }
  }
  // 2. the pile-up – on the next road in (or further along the first)
  const r2 = roadsIn[1] ?? r1;
  if (r2) {
    const p = at(r2, r2 === r1 ? 0.65 : 0.55);
    if (p && p.L > 60) {
      out.pieces.push({ kind: 'pileup', x: p.x, z: p.z });
      for (let i = 0; i < 5; i++) { const q = off(p, -12 + i * 6 + (R() - 0.5) * 0.8, RH * 0.55 + R() * 1.6); put('car', q.x, q.z, { ry: p.ry + (R() - 0.5) * 0.9, v: Math.floor(R() * 5) + (i === 2 ? 100 : 0) }); }   // v3.0.8b: 6 m apart, less twist – no two cars inside each other
      for (let i = 0; i < 3; i++) { const q = off(p, -9 + i * 6 + (R() - 0.5), RH * 0.25 + R() * RH * 0.5); put('luggage', q.x, q.z); }   // v3.0.8b: spilled on the road between the cars (was on the sidewalk)
      for (let i = 0; i < 3; i++) { const q = off(p, -6 + R() * 12, RH * 0.3 + R() * 1.5); put('blood', q.x, q.z, { s: 0.8 + R() * 0.6 }); }
      pin('pileup', p.x + p.nx * (RS + 2), p.z + p.nz * (RS + 2), 'The pile-up', 'Every car is pointed out of the city. Keys still in most of them. One windshield has a child\'s drawing taped inside: a house, a sun, four stick people.');
    }
  }
  // 3. the last stand – an enterable house near the middle
  const houses = (plan.infill ?? []).filter((l) => (l.enter || l.swap) && /house/.test(l.model)).sort((a, b) => Math.hypot(a.x - plan.city.x, a.z - plan.city.z) - Math.hypot(b.x - plan.city.x, b.z - plan.city.z));
  const H = houses[Math.floor(R() * Math.min(3, houses.length))];
  const door = H && (plan.doorPaths ?? []).map(([a, b]) => ({ a, b, d: Math.hypot(a[0] - H.x, a[1] - H.z) })).sort((u, v) => u.d - v.d)[0];
  if (door && door.d < 14) {
    const [ax, az] = door.a, dx = door.b[0] - ax, dz = door.b[1] - az, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, nx = -uz, nz = ux;
    out.pieces.push({ kind: 'laststand', x: ax, z: az, id: H.id });
    for (const sd of [-1, 1]) put('barricade', ax + ux * 1.6 + nx * sd * 3.2, az + uz * 1.6 + nz * sd * 3.2, { ry: Math.atan2(ux, uz) + Math.PI / 2 });
    put('sofa', ax + ux * 2.2 + nx * 4.8, az + uz * 2.2 + nz * 4.8, { ry: Math.atan2(ux, uz) + 0.4 });
    for (let i = 0; i < 2; i++) put('crate', ax + ux * 1.2 - nx * (4.2 + i * 0.9), az + uz * 1.2 - nz * (4.2 + i * 0.9));
    for (let i = 0; i < 3; i++) put('blood', ax + ux * (2 + R() * 3) + nx * (R() - 0.5) * 5, az + uz * (2 + R() * 3) + nz * (R() - 0.5) * 5, { s: 0.6 + R() * 0.6 });
    // the message on the street in front (the street is past the walkway)
    const sx = ax + ux * (l - 1.5), sz = az + uz * (l - 1.5);
    out.paint.push({ text: '3 OF US INSIDE — STILL HERE', x: sx, z: sz, ry: Math.atan2(nx, nz), w: 6, col: '#d24a3a' });
    pin('laststand', ax + ux * 0.8, az + uz * 0.8, `Note on the door of ${H.name ?? 'a house'}`, 'Nailed to the door: "Day 6. Out of shells. Marla\'s fever broke this morning. If you\'re reading this we\'re still in here. Knock twice." The ink has run in the rain.');
  }
  // 4. three more messages on the streets
  const streets = plan.roads.filter((r) => r.city), words = [['WE WENT NORTH', '#e8e2d0'], ['DON\'T TRUST THE RADIO', '#e8e2d0'], ['HOSPITAL OVERRUN — STAY AWAY', '#d24a3a'], ['NO MORE ROOM', '#e8e2d0'], ['GOD ISN\'T HERE', '#d24a3a']];
  for (let i = 0; i < 3 && streets.length; i++) {
    const r = streets[Math.floor(R() * streets.length)], p = at(r, 0.2 + R() * 0.6), [text, col] = words.splice(Math.floor(R() * words.length), 1)[0];
    if (p && !out.paint.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 25)) out.paint.push({ text, x: p.x, z: p.z, ry: p.ry, w: 5.5, col });
  }
  return out;
}

const TIPS = new Set(['barrel', 'crate', 'cart', 'chair', 'trash', 'luggage']);   // v2.9.7: what may lie on its side
function segDist(a, b, x, z) { const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); }

/** where on the plant's front its gate (the shutter / main door) is: Dead Harvest door spec, or the front centre */
function plantDoorX() { return 0; }   // the plant's forecourt opens at its front centre (Dead Harvest rect z1 = the forecourt edge)

/** station centre for a city at (cx, cz): its gate faces the city across the GAP, on the street line */
/** v2.9.9: county roads a Random world keeps (initWorld removes the old downtown's city / lot / cul-de-sac streets) */
const KEPT = (r) => !r.gen && !(r.city || r.lots || r.bulb);
/** spots the downtown city must leave alone: the Route 9 Garage (the starter job) and the safehouse yard */
const DOWNTOWN_KEEP = [{ x: 16, z: -72, r: 36 }, { x: -33, z: -378, r: 70 }];
/** is R (a world rect) free for the downtown city / its station? Old-downtown buildings, pins and streets don't count –
 *  they are cleared – but the kept county roads, the rivers, outer places and the keep spots do. Inside the county is fine. */
/** county stubs that only fed the old downtown streets – the downtown city may sit over their inner ends (they are
 *  trimmed to run into its streets: trimStubs) */
const DOWNTOWN_STUBS = new Set(['south', 'east', 'west']);
function townOk(R, m, stubsOk = false) {
  const W = CITY.WORLD_BOUNDS;
  if (R.x0 < W.x0 + 60 || R.x1 > W.x1 - 60 || R.z0 < W.z0 + 60 || R.z1 > W.z1 - 60) return false;
  for (const k of DOWNTOWN_KEEP) if (inRect(R, k.x, k.z, k.r)) return false;
  for (const P of CITY.POIS) if (!CITY.inOldDowntown(P.x, P.z, 4) && inRect(R, P.x, P.z, m + 30)) return false;
  for (const L of CITY.OUTER_LANDMARKS) if (!(L.dist && L.dist !== 'nc') && !CITY.inOldDowntown(L.x, L.z, 4) && inRect(R, L.x, L.z, m + 24)) return false;
  for (const c of CAMPS) if (inRect(R, c.x, c.z, m + CAMP_R + 40)) return false;
  for (const r of CITY.ROADS) { if (!KEPT(r) || !r.samples || (stubsOk && DOWNTOWN_STUBS.has(r.id))) continue; const w = r.half + r.shoulder + m; for (const [x, z] of r.samples) if (inRect(R, x, z, w)) return false; }
  for (let x = R.x0 - m; x <= R.x1 + m; x += 24) for (let z = R.z0 - m; z <= R.z1 + m; z += 24) {
    if (Math.abs(z - CITY.ashZ(x)) < CITY.ASH_RIVER.half + 70 || z < CITY.ashZ(x)) return false;
    if (Math.abs(x - CITY.riverX(z)) < CITY.RIVER.half + 40) return false;
    if (CITY.inMillbrook(x, z, 30) || CITY.inOakridge(x, z, 30) || CITY.inTown(x, z, 30)) return false;
  }
  return true;
}
/** v2.9.9: the downtown site – every city centre on a 12 m grid over the old downtown whose rect is mostly old downtown
 *  (≥ 60 %) and free (townOk), with a station side that fits too; the seed picks among the best-covering ones */
function downtownSite(R, plant, pdoor, SIDES) {
  const all = [...CITY.ZONES, ...CITY.CITY_DISTRICTS];
  const B = { x0: Math.min(...all.map((z) => z.x0)), x1: Math.max(...all.map((z) => z.x1)), z0: Math.min(...all.map((z) => z.z0)), z1: Math.max(...all.map((z) => z.z1)) };
  const cover = (r) => { let n = 0, k = 0; for (let x = r.x0 + 12; x < r.x1; x += 24) for (let z = r.z0 + 12; z < r.z1; z += 24) { n++; if (CITY.inOldDowntown(x, z)) k++; } return k / n; };
  const cands = [];
  for (let cx = B.x0; cx <= B.x1; cx += 12) for (let cz = B.z0; cz <= B.z1; cz += 12) {
    const cityR = { x0: cx - CITY_HALF.x, x1: cx + CITY_HALF.x, z0: cz - CITY_HALF.z, z1: cz + CITY_HALF.z }, c = cover(cityR);
    if (c < 0.6 || !townOk(cityR, 10, true)) continue;
    for (const side of 'NWES') for (const streetZ of [-ROW_Z, ROW_Z]) {
      if ((side === 'N' || side === 'S') && streetZ === ROW_Z) continue;   // streetZ only matters for an east / west station
      const S = stationAt(cx, cz, side, streetZ, plant, pdoor, SIDES);
      if (townOk(S.rect, 8)) cands.push({ cx, cz, side, streetZ, S, cityR, c });
    }
  }
  if (!cands.length) return null;
  const best = Math.max(...cands.map((q) => q.c)), pool = cands.filter((q) => q.c >= best - 0.06);
  return pool[Math.floor(R() * pool.length) % pool.length];
}

/** v2.9.9: each downtown stub the city now covers keeps only its outer run, joined to the nearest point of the new
 *  streets – it becomes another way into the city (a generated road `nc_s_<id>`; initWorld removes the original) */
function trimStubs(plan, cityR, mk) {
  const out = [], g = { x0: cityR.x0 - 6, x1: cityR.x1 + 6, z0: cityR.z0 - 6, z1: cityR.z1 + 6 };
  const streets = plan.roads.filter((r) => r.city);
  for (const r of CITY.ROADS) {
    if (!DOWNTOWN_STUBS.has(r.id) || !r.samples?.some(([x, z]) => inRect(g, x, z))) continue;
    const S = r.samples, ins = S.map(([x, z]) => inRect(g, x, z));
    let a = 0, b = S.length - 1;   // the outer run: from the last inside sample to the far end (stubs run downtown → out)
    const lastIn = ins.lastIndexOf(true), firstIn = ins.indexOf(true);
    if (lastIn < S.length - 1 && (firstIn > 0 ? S.length - 1 - lastIn >= firstIn : true)) a = lastIn + 1; else b = firstIn - 1;
    if (b - a < 4) { out.push({ id: r.id, gone: true }); continue; }
    const run = S.slice(a, b + 1), end = a > 0 ? run[0] : run[run.length - 1];
    let best = null; for (const q of streets) for (let i = 1; i < q.pts.length; i++) { const [ax, az] = q.pts[i - 1], [bx, bz] = q.pts[i], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((end[0] - ax) * dx + (end[1] - az) * dz) / L2)), px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - end[0], pz - end[1]); if (!best || d < best.d) best = { d, p: [px, pz] }; }
    const pts = (a > 0 ? [best.p, ...run] : [...run, best.p]).filter((p, i, A) => i % 3 === 0 || i === A.length - 1);   // every 3rd sample (they are 2 m apart)
    plan.roads.push(mk(`s_${r.id}`, r.name, pts, { stub: r.id }));
    out.push({ id: r.id, gone: false });
  }
  // the south stub (from the safehouse's highway) stopped at the old downtown's edge: carry it on to the nearer city
  // corner on Main Street, down the outside of the plot grid – the road from home now leads straight into the city
  const so = CITY.ROADS.find((r) => r.id === 'south' && !out.some((q) => q.id === 'south'));
  if (so) {
    const end = so.pts[0], cz = (cityR.z0 + cityR.z1) / 2, HX = CITY_HALF.x - 11, cx = (cityR.x0 + cityR.x1) / 2;
    const corner = [[cx - HX, cz - ROW_Z], [cx + HX, cz - ROW_Z]].sort((p1, p2) => Math.hypot(p1[0] - end[0], p1[1] - end[1]) - Math.hypot(p2[0] - end[0], p2[1] - end[1]))[0];
    if (end[1] < cityR.z0) plan.roads.push(mk('s_southlink', `${CITY_NAME} South Road`, [corner, [corner[0], cityR.z0 - 8], [end[0], end[1]]]));
  }
  return out;
}

function stationAt(cx, cz, side, streetZ, plant, doorX, SIDES) {
  const { ry, dir } = SIDES[side], r = plant.rect;
  const gateW = side === 'E' || side === 'W' ? [cx + dir[0] * (CITY_HALF.x + GAP), cz + streetZ] : [cx, cz + dir[1] * (CITY_HALF.z + GAP)];
  const [fx, fz] = rot(ry, doorX, r.z1);   // the front-centre point, turned
  const x = gateW[0] - fx, z = gateW[1] - fz;
  return { x, z, ry, gate: gateW, rect: worldRect(x, z, ry, r) };
}

/** nearest point on an existing (non-generated) road · kept = only the county roads a Random world keeps (gen 3) */
function nearestRoadPoint(x, z, kept = false) {
  let best = null;
  for (const r of CITY.ROADS) {
    if (r.gen || !r.samples || (kept && !KEPT(r))) continue;
    for (let i = 0; i < r.samples.length; i += 4) { const [sx, sz] = r.samples[i], d = (sx - x) ** 2 + (sz - z) ** 2; if (!best || d < best.d) best = { d, x: sx, z: sz, road: r }; }
  }
  return best;
}

/** junction graph of the new roads: Dijkstra from the station gate; feedDistance(x, z) = metres along the line */
function roadGraph(roads, gate) {
  const segs = [];
  for (const r of roads) { let s = 0; for (let k = 0; k < r.pts.length - 1; k++) { const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1], len = Math.hypot(bx - ax, bz - az); segs.push({ r, ax, az, bx, bz, len, s0: s }); s += len; } }
  const proj = (x, z) => { let best = null; for (const g of segs) { const dx = g.bx - g.ax, dz = g.bz - g.az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - g.ax) * dx + (z - g.az) * dz) / L2)), px = g.ax + dx * t, pz = g.az + dz * t, d = Math.hypot(x - px, z - pz); if (!best || d < best.d) best = { d, r: g.r, s: g.s0 + g.len * t, x: px, z: pz }; } return best; };
  // nodes: every road end, plus where an end meets another road; each node sits on one or two roads
  const nodes = [];
  for (const r of roads) for (const e of [r.pts[0], r.pts[r.pts.length - 1]]) {
    const on = []; for (const q of roads) { const p = projOn(segs, q, e[0], e[1]); if (p && p.d < 2) on.push({ r: q, s: p.s }); }
    nodes.push({ x: e[0], z: e[1], on, D: Infinity });
  }
  const g0 = proj(gate[0], gate[1]); const src = { x: gate[0], z: gate[1], on: [{ r: g0.r, s: g0.s }], D: 0 }; nodes.push(src);
  // Dijkstra over nodes connected along shared roads
  const done = new Set();
  while (true) {
    let u = null; for (const n of nodes) if (!done.has(n) && n.D < Infinity && (!u || n.D < u.D)) u = n;
    if (!u) break; done.add(u);
    for (const v of nodes) { if (done.has(v)) continue; for (const a of u.on) for (const b of v.on) if (a.r === b.r) { const D = u.D + Math.abs(a.s - b.s); if (D < v.D) v.D = D; } }
  }
  return { segs, nodes, proj };
}
function projOn(segs, road, x, z) { let best = null; for (const g of segs) { if (g.r !== road) continue; const dx = g.bx - g.ax, dz = g.bz - g.az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - g.ax) * dx + (z - g.az) * dz) / L2)), d = Math.hypot(x - g.ax - dx * t, z - g.az - dz * t); if (!best || d < best.d) best = { d, s: g.s0 + g.len * t }; } return best; }
function feedDistance(G, x, z) {
  const p = G.proj(x, z); let best = Infinity;
  for (const n of G.nodes) for (const a of n.on) if (a.r === p.r && n.D < Infinity) best = Math.min(best, n.D + Math.abs(a.s - p.s));
  if (!Number.isFinite(best)) best = Math.hypot(x - G.nodes[G.nodes.length - 1].x, z - G.nodes[G.nodes.length - 1].z) * 1.25;
  return best + p.d * 1.25;   // off the line: the service drop
}
function shuffle(a, R) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

// ---------------------------------------------------------------------------------------------------------- the world
let WORLD = null;
/**
 * Called once by HeroSites.js at load (it owns the sites the plan moves). Classic → null, nothing changes.
 * Random → the plan, with its roads added to the county network and its Dead Roads buildings to the streamed lots.
 */
export function initWorld(sites) {
  if (WORLD !== null || SEED === null) return WORLD;
  const plan = planWorld(SEED, sites);
  if (!plan) { console.warn('WorldGen: no plan for seed', SEED); return (WORLD = null); }
  // v2.7: only the new city remains – the old downtown's streets, district lots (their streamed enterables and filler
  // blocks), lore pins and parked cars go; its hand-placed buildings, props and street meshes are taken out after boot
  // (main.js clearOldDowntown). The county towns, the rail yard, the strip, the safehouse and the Route 9 Garage stay.
  plan.removed = { roads: CITY.removeRoads((r) => !r.gen && (r.city || r.lots || r.bulb || plan.stubs?.some((q) => q.id === r.id))) };   // v2.9.9: + the trimmed stubs
  const lots = CITY.districtLots(); for (let i = lots.length - 1; i >= 0; i--) if (lots[i].dist !== 'nc') lots.splice(i, 1);
  const L = CITY.OUTER_LANDMARKS; for (let i = L.length - 1; i >= 0; i--) if (L[i].dist && L[i].dist !== 'nc') L.splice(i, 1);
  for (let i = LORE_PINS.length - 1; i >= 0; i--) if (CITY.inOldDowntown(LORE_PINS[i].x, LORE_PINS[i].z, 4)) LORE_PINS.splice(i, 1);
  for (const p of plan.story?.pins ?? []) LORE_PINS.push(p);   // v3.0.4: the city's notes (checkpoint, pile-up, last stand)
  Object.assign(CITY.STYLIZED_SPOTS, plan.parking);
  CITY.addRoads(plan.roads);
  CITY.addCityLots(plan.lots);
  // v2.9.9: a downtown city levels its ground like the old districts did – a flat zone over the city and the station
  // (main.js then skips the wide round pad an outlying city needs, which would sink Oakridge's shelf)
  if (plan.downtown) for (const [id, r] of [['nc_city', plan.city.rect], ['nc_station', plan.station.rect]]) CITY.FLAT_ZONES.push({ id, name: id === 'nc_city' ? plan.city.name : 'Riverside Power Station', x0: r.x0 - 4, x1: r.x1 + 4, z0: r.z0 - 4, z1: r.z1 + 4, blend: 24, gen: true });
  WORLD = plan;
  return WORLD;
}
export function getWorld() { return WORLD; }
export const CITY_BUILDING_IDS = CITY_IDS;
