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

const PLANT_COLS = [[0,0,17,11],[-20.5,21.5,14.5,0.3],[8,21.5,2,0.3],[15.4,21.5,4.1,0.3],[-19.25,-42,15.75,0.3],[11.5,-42,8,0.3],[19.5,-22,0.3,20],[19.5,2.1,0.3,2.9],[19.5,16,0.3,5.5],[-35,-25.5,0.3,16.5],[-35,9.25,0.3,12.25],[3,21.5,3,0.3],[-35,-6,0.3,3],[0,-42,3.5,0.35],[-32,18.5,1.7,1.7],[16.5,18.5,1.7,1.7],[16.5,-39,1.7,1.7],[-32,-39,1.7,1.7],[-24,-20,4.25,4.25],[-24,-30,4.25,4.25],[13,-15.5,2.8,1.3],[-13,-15.5,2.3,1.3],[-1.6,-12.8,2.5,0.6],[15,-6,1.4,2.8],[5,18.6,2.1,0.3],[22.6,7.8,6,1.4],[13.2,7.3,3,0.15],[-12.05,-7.55,2.7,0.06],[-6.35,-9,0.06,1.45],[-15.28,-4.33,0.08,4.67],[-15.28,5.35,0.08,3.65],[8.25,-21.55,3.95,0.08],[5.8,-18.25,1.5,0.08],[10.65,-18.25,1.55,0.08],[4.3,-19.9,0.08,1.65],[12.2,-19.9,0.08,1.65],[-11.75,-22.05,3.2,0.07],[-13.72,-18.85,1.22,0.07],[-9.68,-18.85,1.13,0.07],[-14.95,-20.45,0.07,1.6],[-8.55,-20.45,0.07,1.6],[-33,-38,1.2,1.2],[-32.2,-16.3,1.2,0.9],[-13,16.85,2.9,0.06],[-14.6,13.15,1.3,0.06],[-15.9,15,0.06,1.85],[-10.1,15,0.06,1.85],[-13.81,-29.42,0.69,0.69],[-2.92,-36.6,14.75,0.15],[-23.5,3.9,0.15,10.5],[2.69,-26.99,0.92,1.31],[24.52,-1.87,1.22,1.1],[-1.54,-25.34,0.65,0.65],[12.29,-25.85,0.64,1.35]];   // DH boxes ≥ 0.2 m² (or ≥ 2 m long) – the plot's walls, halls, tanks, fences

export const HERO_SITES = {
  anchor: {
    id: 'anchor', name: 'The Rusty Anchor', sub: 'Bar & Music Hall · Route 9 roadhouse', model: './models/dh_rusty_anchor.glb',
    x: 1.1, z: 362, ry: Math.PI / 2,                    // front (+Z) faces east, onto Route 9
    rect: { x0: -16.5, x1: 12.2, z0: -12.4, z1: 17 },   // footprint incl. deck, porch and forecourt
    pad: { r0: 26, r1: 36 }, view: 320,
    cols: [[0, 0, 11, 9]],                              // Dead Harvest's hull box (the bar is not enterable here)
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
export const HERO_IDS = Object.keys(HERO_SITES);

/** plot-local → world (three.js rotation.y convention) */
export function heroToWorld(S, lx, lz) { const c = Math.cos(S.ry), s = Math.sin(S.ry); return { x: S.x + lx * c + lz * s, z: S.z - lx * s + lz * c }; }
/** world → plot-local */
export function heroToLocal(S, x, z) { const c = Math.cos(S.ry), s = Math.sin(S.ry), dx = x - S.x, dz = z - S.z; return { lx: dx * c - dz * s, lz: dx * s + dz * c }; }
/** the hero site whose footprint (+ m) contains (x, z), or null – FarTerrain flora, Countryside flowers / crates, grass */
export function heroKeepOut(x, z, m = 0) {
  for (const S of Object.values(HERO_SITES)) {
    if (Math.abs(x - S.x) > 140 || Math.abs(z - S.z) > 140) continue;
    const { lx, lz } = heroToLocal(S, x, z);
    if (lx > S.rect.x0 - m && lx < S.rect.x1 + m && lz > S.rect.z0 - m && lz < S.rect.z1 + m) return S;
  }
  return null;
}
/** world-space AABBs of every footprint (for exclusion lists) */
export function heroRects(m = 0) {
  return Object.values(HERO_SITES).map((S) => {
    const pts = [[S.rect.x0, S.rect.z0], [S.rect.x1, S.rect.z0], [S.rect.x0, S.rect.z1], [S.rect.x1, S.rect.z1]].map(([a, b]) => heroToWorld(S, a, b));
    return { x0: Math.min(...pts.map((p) => p.x)) - m, x1: Math.max(...pts.map((p) => p.x)) + m, z0: Math.min(...pts.map((p) => p.z)) - m, z1: Math.max(...pts.map((p) => p.z)) + m, id: S.id };
  });
}
/** a collider box in world space: { x, z, hw, hd } (exact for ry = k·π/2) */
export function heroBox(S, [lx, lz, hw, hd]) {
  const w = heroToWorld(S, lx, lz), q = Math.abs(Math.round(S.ry / (Math.PI / 2))) % 2 === 1;
  return { x: w.x, z: w.z, hw: q ? hd : hw, hd: q ? hw : hd };
}
