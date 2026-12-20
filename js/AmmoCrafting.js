// AmmoCrafting.js – v2.5c Step 2: ammo recipes for the reloading bench (home) and outpost workbenches. Pure – no Three.js.
//
// Dead Roads keeps ONE Ammo stockpile (game.resources.ammo); each gun draws a per-class number of Ammo per round
// (Arsenal CLASS_COST: handgun / magnum / SMG / rifle / LMG / minigun 1 · marksman / sniper 2 · shotgun 3 – the pump
// shotgun's shellCost is 3 too). A recipe makes `rounds` of its classes, so it adds rounds × CLASS_COST[class] Ammo –
// six shells are 18 Ammo, exactly what firing those six shells costs. Changing a class cost in Arsenal.js changes the
// yield here automatically; ammoCraftTest checks every recipe's classes share one cost.
import { CLASS_COST, CLASS_LABEL } from './Arsenal.js';

export const AMMO_RECIPES = {
  pistol:   { name: 'Pistol & SMG rounds', classes: ['handgun', 'magnum', 'smg'], rounds: 15, cost: { materials: 2 }, bench: 1 },
  shells:   { name: 'Shotgun shells', classes: ['shotgun'], rounds: 6, cost: { materials: 2, fuel: 1 }, bench: 1 },
  rifle:    { name: 'Rifle & LMG rounds', classes: ['rifle', 'lmg', 'minigun'], rounds: 20, cost: { materials: 3, fuel: 1 }, bench: 2 },
  marksman: { name: 'Marksman & sniper rounds', classes: ['marksman', 'sniper'], rounds: 6, cost: { materials: 4, fuel: 1 }, bench: 3 },
};
export const AMMO_IDS = Object.keys(AMMO_RECIPES);

/** Ammo per round of this recipe (all its classes cost the same) */
export function perRound(id) { return CLASS_COST[AMMO_RECIPES[id]?.classes[0]] ?? 1; }

/** Ammo one batch adds at this bench tier (tier 3: +25 %, rounded down to whole rounds) */
export function ammoYield(id, benchTier) {
  const R = AMMO_RECIPES[id]; if (!R) return 0;
  const rounds = Math.floor(R.rounds * (benchTier >= 3 ? 1.25 : 1));
  return rounds * perRound(id);
}
export function roundsYield(id, benchTier) { return Math.floor(ammoYield(id, benchTier) / perRound(id)); }

/** for the menus: "AK-47, M16A4 …" – the classes as labels */
export function recipeFor(id) { return (AMMO_RECIPES[id]?.classes ?? []).map((c) => CLASS_LABEL[c] ?? c).join(' · '); }

/** ctx: { benchTier, resources, where: 'home' | outpost name } */
export function canCraftAmmo(id, { benchTier = 0, resources = {}, cheats = null } = {}) {
  const R = AMMO_RECIPES[id]; if (!R) return { ok: false, why: 'Unknown recipe' };
  if (benchTier <= 0) return { ok: false, why: 'Needs a reloading bench (or an outpost workbench)' };
  if (benchTier < R.bench) return { ok: false, why: `Needs a tier-${R.bench} bench` };
  if (cheats?.infAmmo) return { ok: false, why: 'Infinite ammo is on' };
  for (const [k, n] of Object.entries(R.cost)) if ((resources[k] ?? 0) < n) return { ok: false, why: `Needs ${n} ${k[0].toUpperCase() + k.slice(1)}` };
  return { ok: true };
}

/** takes the cost from game.resources and adds the Ammo. Returns { ok, ammo, rounds } */
export function craftAmmo(id, game, benchTier) {
  const c = canCraftAmmo(id, { benchTier, resources: game.resources, cheats: game.cheats }); if (!c.ok) return c;
  for (const [k, n] of Object.entries(AMMO_RECIPES[id].cost)) game.addResource(k, -n);
  const ammo = ammoYield(id, benchTier);
  game.addResource('ammo', ammo);
  return { ok: true, ammo, rounds: roundsYield(id, benchTier) };
}
