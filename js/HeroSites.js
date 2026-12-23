// HeroSites.js – v2.5f Step 4 (Dead Harvest stage 2): where the Dead Harvest hero plots stand in the Dead Roads county.
// Pure data + geometry helpers (no three.js) so FarTerrain / Countryside / GrassField / tests can keep out of them.
//
//   anchor  The Rusty Anchor (Bar & Music Hall) – a Route 9 roadhouse on the west verge north of the city, porch facing
//           the highway. models/dh_rusty_anchor.glb (20 k tris, 10 primitives, one 1024×256 atlas).
//   plant   Riverside Power Station – beside Highway 12, 80 m north of the Ash River: the plant that feeds the county
//           substation. models/dh_riverside_power.glb (57 k tris, 15 primitives, one 1024² atlas).
// Both are baked 1:1 from the running Dead Harvest game (staging/dead-harvest/tools/dump-hero.py + bake-hero.py). The
// frame is the plot's own (origin on the ground at the plot centre, front = +Z); `ry` turns it onto the county.
// Colliders are Dead Harvest's own `boxes` for the plot (axis-aligned in the plot frame, kept only where baked geometry
// stands – a box from a neighbouring Dead Harvest plot is dropped); the sites are placed with ry a multiple of π/2, so
// they stay exact axis-aligned boxes in the world.
// Sites were picked clear of roads, fields, woods, the river, POIs (≥ 60 m), Plague Hearts (≥ 70 m) and every claimable
// base (SafeZones) – heroSitesTest checks it.

import { DH_SITES } from './HeroSitesDH.js';   // v2.6.2: 16 more Dead Harvest buildings and compounds
import { initWorld } from './WorldGen.js';      // v2.7: the seeded Random world (null in Classic – nothing below moves)

const PLANT_COLS = [[0,0,17,11],[-20.5,21.5,14.5,0.3],[8,21.5,2,0.3],[15.4,21.5,4.1,0.3],[-19.25,-42,15.75,0.3],[11.5,-42,8,0.3],[19.5,-22,0.3,20],[19.5,2.1,0.3,2.9],[19.5,16,0.3,5.5],[-35,-25.5,0.3,16.5],[-35,9.25,0.3,12.25],[3,21.5,3,0.3],[-35,-6,0.3,3],[0,-42,3.5,0.35],[-32,18.5,1.7,1.7],[16.5,18.5,1.7,1.7],[16.5,-39,1.7,1.7],[-32,-39,1.7,1.7],[-24,-20,4.25,4.25],[-24,-30,4.25,4.25],[13,-15.5,2.8,1.3],[-13,-15.5,2.3,1.3],[-1.6,-12.8,2.5,0.6],[15,-6,1.4,2.8],[5,18.6,2.1,0.3],[22.6,7.8,6,1.4],[13.2,7.3,3,0.15],[-12.05,-7.55,2.7,0.06],[-6.35,-9,0.06,1.45],[-15.28,-4.33,0.08,4.67],[-15.28,5.35,0.08,3.65],[8.25,-21.55,3.95,0.08],[5.8,-18.25,1.5,0.08],[10.65,-18.25,1.55,0.08],[4.3,-19.9,0.08,1.65],[12.2,-19.9,0.08,1.65],[-11.75,-22.05,3.2,0.07],[-13.72,-18.85,1.22,0.07],[-9.68,-18.85,1.13,0.07],[-14.95,-20.45,0.07,1.6],[-8.55,-20.45,0.07,1.6],[-33,-38,1.2,1.2],[-32.2,-16.3,1.2,0.9],[-13,16.85,2.9,0.06],[-14.6,13.15,1.3,0.06],[-15.9,15,0.06,1.85],[-10.1,15,0.06,1.85],[-13.81,-29.42,0.69,0.69],[-2.92,-36.6,14.75,0.15],[-23.5,3.9,0.15,10.5],[2.69,-26.99,0.92,1.31],[24.52,-1.87,1.22,1.1],[-1.54,-25.34,0.65,0.65],[12.29,-25.85,0.64,1.35],
  [-29.55,-6,0.46,6.01],[-24.6,-6,0.31,6.01],[-23.2,-9,0.18,0.26],[-21.49,-9,0.49,0.26],[-21.49,-1.7,0.49,0.56],[-21.8,-5.5,0.18,0.26],[-22.75,-6.35,0.08,0.23],   // v2.6.2.1: west yard walls / fences
  [-11.39,-20.52,1.9,0.54],[9,-22.54,0.76,0.47],[-9,-22.86,0.61,0.15],[8.84,-20.48,0.67,0.53],[-16.17,-23.22,0.4,0.4],[-2.6,-23.22,0.4,0.4],[1.83,-23.22,0.4,0.4],[15.4,-23.22,0.4,0.4],[-4.56,-40.94,0.52,0.42],[13.04,-13.35,0.32,0.18],
  [18.76,-1.41,0.24,0.21],[-23.63,-15.33,0.16,0.05],[-5.02,15.84,0.1,0.27],[-18.6,-5.2,0.46,0.26],[-5.73,-12.25,0.06,0.55],[-6.82,-12.25,0.05,0.55],[-19,-12,0.06,0.06],[-31,-12,0.06,0.06],[-19,2,0.06,0.06],[-31,2,0.06,0.06],[-18.4,-9.2,0.26,0.26],[-18.4,-1.4,0.26,0.26],[-28.68,-29.8,0.05,0.16],[-2.6,-37.16,0.05,0.05],[-15.4,-37.16,0.05,0.05],[2.6,-37.16,0.05,0.05],[16.07,-36.4,0.11,0.05],[-23.8,-25.32,0.16,0.05],   // v2.6.2.1: remaining fence posts / wall ends
  [-20.75,20.63,13.3,0.13],[7.8,20.63,1.13,0.13],[13.2,20.63,1.03,0.13],[18.8,20.63,0.06,0.13],[-32.3,20.66,1.75,0.1],[15.85,20.66,0.35,0.1],[17.7,20.66,0.05,0.1]];   // v2.6.2.1: north fence line (z ≈ 20.6)   // v2.6.2.1: south yard walls / equipment   // DH boxes ≥ 0.2 m² (or ≥ 2 m long) – the plot's walls, halls, tanks, fences

export const HERO_SITES = {
  anchor: {
    id: 'anchor', name: 'The Rusty Anchor', sub: 'Bar & Music Hall · Route 9 roadhouse', model: './models/dh_rusty_anchor.glb',
    x: 1.1, z: 362, ry: Math.PI / 2,                    // front (+Z) faces east, onto Route 9
    rect: { x0: -16.5, x1: 12.2, z0: -12.4, z1: 17 },   // footprint incl. deck, porch and forecourt
    pad: { r0: 26, r1: 36 }, view: 320,
    cols: [[0, 0, 11, 9],                              // Dead Harvest's hull box (the bar is not enterable here)
      [-4.17, 13.24, 2.32, 2.83], [-8.5, 14.77, 0.28, 1.3], [3.68, 13.11, 1.83, 1.02],   // v2.6.2.1: front porch / deck furniture and posts
      [2.31, -10.79, 2.1, 0.87]],                       // v2.6.2.1: back porch
    dress: { sawhorse: [[-7, 15.5, 0.1], [7.5, 15.8, -0.15]], pole: [[-14, 15.5, 0]] },
  },
  plant: {
    id: 'plant', name: 'Riverside Power Station', sub: 'feeds the County Substation', model: './models/dh_riverside_power.glb',
    x: 91.1, z: -1220, ry: -Math.PI / 2,                // front (+Z) faces west, onto Highway 12
    rect: { x0: -43, x1: 32, z0: -50, z1: 54 },
    pad: { r0: 76, r1: 100 }, view: 520,
    cols: PLANT_COLS,
    dress: { sawhorse: [[-6, 58, 0], [6, 58, 0]], pole: [] },
  },
};
Object.assign(HERO_SITES, DH_SITES);   // v2.6.2
// v2.7 step 2: the 15 buildings of the new city were re-baked from the running Dead Harvest game
// (staging/dead-harvest/tools/dump-city.py + bake-city.py), each as TWO files in the same plot frame:
//   S.model   the shell – facade, windows, roof, porch, yard (≤ 16 primitives, one atlas; it keeps its old path)
//   S.inside  the furnished inside – floors, rooms, stairs, fittings – loaded by HeroPlots only near the building
// models/dh_<name>.json holds Dead Harvest's doors, room doorways, stairs, floor-by-floor colliders, lamps and breaker
// spot for the enterable pass. Doors and the breaker are baked in closed (the buildings are still sealed for now).
// H-9, the cemetery and Fort Harvest are not city buildings and keep their v2.6.2 files.
export const CITY_BUILDINGS = ['anchor', 'plant', 'school', 'fire', 'redline', 'police', 'hospital', 'apartments', 'birch', 'hawthorne', 'maple', 'depot', 'northgate', 'cornerstore', 'willow'];
for (const id of CITY_BUILDINGS) HERO_SITES[id].inside = HERO_SITES[id].model.replace(/\.glb$/, '_in.glb');
// v2.7: a Random world – the plan is made once, here, from the sites as authored; then the station (plant), the 14 city
// buildings and the three outlying compounds move to where the seed put them. Classic: WORLD is null and nothing moves.
export const WORLD = initWorld(HERO_SITES);
if (WORLD) for (const [id, at] of Object.entries(WORLD.place)) if (HERO_SITES[id]) Object.assign(HERO_SITES[id], { x: at.x, z: at.z, ry: at.ry, city: id !== 'h9' && id !== 'cemetery' && id !== 'fort' });
export const HERO_IDS = Object.keys(HERO_SITES);

/** plot-local → world (three.js rotation.y convention) */
export function heroToWorld(S, lx, lz) { const c = Math.cos(S.ry), s = Math.sin(S.ry); return { x: S.x + lx * c + lz * s, z: S.z - lx * s + lz * c }; }
/** world → plot-local */
export function heroToLocal(S, x, z) { const c = Math.cos(S.ry), s = Math.sin(S.ry), dx = x - S.x, dz = z - S.z; return { lx: dx * c - dz * s, lz: dx * s + dz * c }; }
/** the hero site whose footprint (+ m) contains (x, z), or null – FarTerrain flora, Countryside flowers / crates, grass */
export function heroKeepOut(x, z, m = 0) {
  if (WORLD) { const R = WORLD.city.rect; if (x > R.x0 - m && x < R.x1 + m && z > R.z0 - m && z < R.z1 + m) return CITY_SITE; }   // v2.7: the whole new city
  for (const S of Object.values(HERO_SITES)) {
    if (Math.abs(x - S.x) > 140 || Math.abs(z - S.z) > 140) continue;
    const { lx, lz } = heroToLocal(S, x, z);
    if (lx > S.rect.x0 - m && lx < S.rect.x1 + m && lz > S.rect.z0 - m && lz < S.rect.z1 + m) return S;
  }
  return null;
}
/** world-space AABBs of every footprint (for exclusion lists) */
export function heroRects(m = 0) {
  const city = WORLD ? [{ x0: WORLD.city.rect.x0 - m, x1: WORLD.city.rect.x1 + m, z0: WORLD.city.rect.z0 - m, z1: WORLD.city.rect.z1 + m, id: 'city' }] : [];   // v2.7
  return [...city, ...Object.values(HERO_SITES).map((S) => {
    const pts = [[S.rect.x0, S.rect.z0], [S.rect.x1, S.rect.z0], [S.rect.x0, S.rect.z1], [S.rect.x1, S.rect.z1]].map(([a, b]) => heroToWorld(S, a, b));
    return { x0: Math.min(...pts.map((p) => p.x)) - m, x1: Math.max(...pts.map((p) => p.x)) + m, z0: Math.min(...pts.map((p) => p.z)) - m, z1: Math.max(...pts.map((p) => p.z)) + m, id: S.id };
  })];
}
/** v2.7: what heroKeepOut returns inside the new city (callers only test it for truth) */
const CITY_SITE = { id: 'city', name: 'new city' };
/** a collider box in world space: { x, z, hw, hd } (exact for ry = k·π/2) */
export function heroBox(S, [lx, lz, hw, hd]) {
  const w = heroToWorld(S, lx, lz), q = Math.abs(Math.round(S.ry / (Math.PI / 2))) % 2 === 1;
  return { x: w.x, z: w.z, hw: q ? hd : hw, hd: q ? hw : hd };
}
