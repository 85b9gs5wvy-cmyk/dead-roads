// FactionSites.js – v2.5g (Step 5): the three faction camps (Black Pine's raider camps / outposts, pass B) and the rule
// that says what each one is to you right now. Pure: placements, layout, garrisons, state. FactionSystem builds them.
//
//   Sites were picked by a county sweep (nemesistest re-checks them): ≥ 90 m from every claimable base (so well outside
//   SafeZones' SAFE.heart 55 / SAFE.wave 40 and any outpost's claimed radius), ≥ 70 m from POIs, ≥ 90 m from Plague
//   Hearts, ≥ 140 m from the hero plots, ≥ 80 m from side-quest spots; footprint off roads, rivers, buildings,
//   landmarks, fields and woods; < 3 m of slope; a road 26–29 m in front (ry turns the camp's +Z toward it).
//
//   State (campState): cleared → 'cleared' (retaken after RETAKE_DAYS); faction hostile → 'hostile' for factions that
//   start hostile (the Ash Reavers), 'traitor' for one that started friendly or neutral and turned on you (looting
//   their stores, shooting their people); otherwise Black Pine's attitude: wary / neutral / friendly / allied.

export const RETAKE_DAYS = 2;
export const CAMP_R = 18;               // footprint radius (pads, keep-outs, "inside the camp")

// posts: camp-local [x, z] (front = +Z, toward the road); role captain → the camp's named captain stands there
export const CAMPS = [
  { id: 'ash', fid: 'reav', n: 'Ash Reaver camp', x: 340, z: -320, ry: 5.70, posts: [
    { role: 'captain', at: [0, -1], gun: 'ak' }, { role: 'marksman', at: [-7, -5], gun: 'rifle' },
    { role: 'assault', at: [5, 4], gun: 'smg' }, { role: 'assault', at: [-4, 6], gun: 'pump' }] },
  { id: 'green', fid: 'ward', n: 'Greenline checkpoint', x: -360, z: 0, ry: 1.20, posts: [
    { role: 'captain', at: [0, -1], gun: 'sar' }, { role: 'marksman', at: [-7, -5], gun: 'rifle' }, { role: 'assault', at: [4, 5], gun: 'sar' }] },
  { id: 'iron', fid: 'trade', n: 'Ironroad caravan stop', x: 300, z: 520, ry: 1.65, posts: [
    { role: 'captain', at: [0, -1], gun: 'shotgun' }, { role: 'assault', at: [4, 4], gun: 'revolver' }] },
];
// props, camp-local: shed at the back, two barricades and a wreck for cover, the stores crate, the banner by the road
export const CAMP_LAYOUT = {
  shed: { at: [0, -8], ry: 0, url: './models/outpost_shed.glb' },
  cover: [{ at: [-5, 8], ry: 0, url: './models/street_barricade.glb' }, { at: [5, 8], ry: 0, url: './models/street_barricade.glb' }, { at: [-10, 0], ry: Math.PI / 2, url: './models/rusted_car.glb' }],
  crate: { at: [3, -4], ry: 0.3, url: './models/supply_crate.glb' },
  banner: { at: [0, 11] },
};
export const STORES = { ammo: 18, materials: 6, meds: 2 };   // the stores crate (once per clear / theft)

export function campToWorld(c, lx, lz) { const s = Math.sin(c.ry), k = Math.cos(c.ry); return { x: c.x + lx * k + lz * s, z: c.z - lx * s + lz * k }; }
export const campAt = (x, z, m = 0) => CAMPS.find((c) => Math.hypot(x - c.x, z - c.z) < CAMP_R + m) ?? null;
/** grass / flower / tree keep-out */
export const campKeepOut = (x, z, m = 0) => !!campAt(x, z, m);
export const campRects = (m = 0) => CAMPS.map((c) => ({ x0: c.x - CAMP_R - m, x1: c.x + CAMP_R + m, z0: c.z - CAMP_R - m, z1: c.z + CAMP_R + m }));

/** what the camp is to you now. M = makeNemesisRules(DR_TABLES) instance, s = { cd (cleared day) } */
export function campState(c, s, M) {
  if (s?.cd != null) return 'cleared';
  if (M.hostile(c.fid)) return M.defs[c.fid].base > -25 ? 'traitor' : 'hostile';
  return M.att(c.fid);
}
export const STATE_COL = { hostile: '#e0452f', traitor: '#ff3b6b', wary: '#e0a526', neutral: '#aab3ba', friendly: '#7cc4ff', allied: '#58bf72', cleared: '#6b7580' };
export const STATE_LABEL = { hostile: 'hostile', traitor: 'TRAITOR — hostile', wary: 'wary', neutral: 'neutral', friendly: 'friendly', allied: 'allied', cleared: 'cleared' };
export const isHostileState = (st) => st === 'hostile' || st === 'traitor';
