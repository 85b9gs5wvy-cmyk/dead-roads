// BaseUpgrades.js – v2.5c Step 2: tiered, Materials-driven yard & plot upgrades (pure data + a small state object, no Three.js).
//
//   Safehouse yard (built AT the starting safehouse – the walls are around that house):
//     walls       perimeter wall round the yard – zombies must climb it (PerimeterSystem: real colliders + climb timer)
//     gate        a gate in the wall where Safehouse Drive comes in – opens for you / the truck, shuts on zombies
//     barricades  obstacles 3 m outside the wall – slow (and at tier 3 cut) anything wading through
//     plots       garden plots behind the house (FarmYards.homePlot) – Food every dawn
//   Home (whichever base is home):
//     bench       reloading bench – unlocks ammo recipes (AmmoCrafting.js); tier 3 yields +25 %
//   Outposts (each claimed outpost, OutpostSystem.utility):
//     OUTPOST_UTILITY  rain barrels → workbench (ammo crafting there) → generator & mast
//
// costs[i] = Materials to go from tier i to tier i + 1 · crew[i] = people needed for that job (CommunityManager.workforce():
// the living survivors at home + you – followers are out). Every tier is saved as a plain number; untouched lines are
// omitted from the save (delta), so a save from before Step 2 has none of this and loads as all-zero.

export const YARD = {
  walls: {
    name: 'Perimeter wall', where: 'safehouse', costs: [8, 14, 22], crew: [1, 2, 3],
    tiers: ['No wall', 'Scrap-panel fence', 'Timber palisade', 'Sheet-steel wall'],
    climb: [0, 2.5, 5, 9],   // seconds a zombie needs to get over
    desc: ['The yard is open on every side', 'Rusty panels on posts · a zombie needs ~2.5 s to climb over',
      'Sharpened logs, 2.2 m · ~5 s to climb', 'Welded sheet steel, 2.6 m · ~9 s to climb'],
  },
  gate: {
    name: 'Yard gate', where: 'safehouse', costs: [5, 9, 14], crew: [1, 1, 2], needs: 'walls',   // gate tier ≤ wall tier
    tiers: ['Open gap', 'Chain-link gate', 'Barred gate', 'Steel gate'],
    climb: [0, 3, 6, 10],
    desc: ['The drive comes in through an open 6.5 m gap', 'Swings open for you and the truck · ~3 s to climb',
      'Barred steel · ~6 s to climb', 'Plate steel · ~10 s to climb · stays shut during a siege unless you are at it'],
  },
  barricades: {
    name: 'Road barricades', where: 'safehouse', costs: [6, 10, 15], crew: [1, 1, 2],
    tiers: ['None', 'Car-wreck chicanes', 'Sandbag lines', 'Razor wire'],
    slow: [1, 0.7, 0.55, 0.4], dps: [0, 0, 3, 8],
    desc: ['Nothing slows them before the wall', 'Wrecks round the yard · zombies wading by slow to 70 %',
      'Sandbag lines · slow to 55 % · 3 damage/s', 'Razor wire on the sandbags · slow to 40 % · 8 damage/s'],
  },
  plots: {
    name: 'Garden plots', where: 'safehouse', costs: [6, 10, 16], crew: [1, 2, 3],
    tiers: ['None', 'Kitchen beds', 'Expanded rows', 'Irrigated plots'],
    food: [0, 1, 2, 3],
    desc: ['No garden', '8 beds behind the house · +1 Food each dawn', '20 beds · +2 Food each dawn',
      '30 beds and a water trough · +3 Food each dawn · reserves the silo slot'],
  },
  bench: {
    name: 'Reloading bench', where: 'home', costs: [6, 10, 16], crew: [1, 1, 2], workshop: [0, 1, 2],   // Workshop level needed
    tiers: ['None', 'Hand press', 'Progressive press', 'Powder room'],
    yield: [0, 1, 1, 1.25],
    desc: ['No ammo crafting', 'Pistol/SMG rounds and shotgun shells', '+ rifle rounds', '+ marksman / sniper rounds · every batch +25 %'],
  },
};
export const YARD_IDS = Object.keys(YARD);
export const MAX_TIER = 3;

export const OUTPOST_UTILITY = {
  name: 'Outpost utility', costs: [6, 10, 16], crew: [1, 2, 3],
  tiers: ['Bare shed', 'Rain barrels & stove', 'Workbench', 'Generator & radio mast'],
  food: [0, 1, 1, 1],          // extra Food each dawn, on top of the claim's +1
  materials: [0, 0, 0, 1],     // Materials each dawn
  safe: [0, 0, 0, 15],         // extra safe-zone radius (m)
  bench: [0, 0, 2, 2],         // reloading-bench tier this outpost offers
  desc: ['Shelter only', '+1 Food each dawn', '+1 Food · a workbench: craft ammo here (tier-2 recipes)',
    '+1 Food, +1 Materials each dawn · safe zone +15 m · workbench'],
};

/** the next-tier check. ctx: { materials, crew, workshop, atSafehouse, atBase } */
export function yardCheck(id, tiers, ctx) {
  const Y = YARD[id]; if (!Y) return { ok: false, why: 'Unknown upgrade' };
  const t = tiers[id] ?? 0;
  if (t >= MAX_TIER) return { ok: false, why: 'Fully upgraded', maxed: true };
  const cost = Y.costs[t];
  if (Y.needs && (tiers[Y.needs] ?? 0) < t + 1) return { ok: false, why: `Needs a tier-${t + 1} ${YARD[Y.needs].name.toLowerCase()} first`, cost };
  if (Y.workshop && (ctx.workshop ?? 0) < Y.workshop[t]) return { ok: false, why: `Needs Workshop level ${Y.workshop[t]}`, cost };
  if ((ctx.crew ?? 0) < Y.crew[t]) return { ok: false, why: `Needs ${Y.crew[t]} survivors at home (you have ${ctx.crew ?? 0})`, cost };
  if (Y.where === 'safehouse' && !ctx.atSafehouse) return { ok: false, why: 'Build it at the Highway 12 safehouse', cost };
  if (Y.where === 'home' && !ctx.atBase) return { ok: false, why: 'Only at home', cost };
  if ((ctx.materials ?? 0) < cost) return { ok: false, why: `Needs ${cost} Materials`, cost };
  return { ok: true, cost };
}

/** the outpost utility next-tier check. ctx: { materials, crew, claimed, hostiles } */
export function utilityCheck(tier, ctx) {
  const U = OUTPOST_UTILITY;
  if (!ctx.claimed) return { ok: false, why: 'Claim it first' };
  if (tier >= MAX_TIER) return { ok: false, why: 'Fully upgraded', maxed: true };
  const cost = U.costs[tier];
  if ((ctx.hostiles ?? 0) > 0) return { ok: false, why: 'Zombies nearby', cost };
  if ((ctx.crew ?? 0) < U.crew[tier]) return { ok: false, why: `Needs ${U.crew[tier]} survivors at home (you have ${ctx.crew ?? 0})`, cost };
  if ((ctx.materials ?? 0) < cost) return { ok: false, why: `Needs ${cost} Materials`, cost };
  return { ok: true, cost };
}

/** Food from the garden at tier t with `crew` people – under-staffed plots give half (rounded down). */
export function plotFood(t, crew) {
  const f = YARD.plots.food[t] ?? 0; if (!f) return 0;
  return crew >= YARD.plots.crew[t - 1] ? f : Math.floor(f / 2);
}

export class YardUpgrades {
  constructor() { this.tiers = Object.fromEntries(YARD_IDS.map((id) => [id, 0])); this.made = {}; }
  tier(id) { return this.tiers[id] ?? 0; }
  check(id, ctx) { return yardCheck(id, this.tiers, ctx); }
  /** pays through `pay(cost)` (the caller takes the Materials) and raises the tier */
  upgrade(id, ctx, pay) {
    const c = this.check(id, ctx); if (!c.ok) return c;
    pay?.(c.cost); this.tiers[id]++;
    return { ok: true, tier: this.tiers[id], cost: c.cost };
  }
  /** ammo batches crafted, per recipe (stats only) */
  logCraft(id) { this.made[id] = (this.made[id] ?? 0) + 1; }
  /** delta: only non-zero tiers / counters; undefined when nothing has been built (older saves look the same) */
  serialize() {
    const t = Object.fromEntries(Object.entries(this.tiers).filter(([, v]) => v > 0));
    const m = Object.fromEntries(Object.entries(this.made).filter(([, v]) => v > 0));
    if (!Object.keys(t).length && !Object.keys(m).length) return undefined;
    return { v: 1, ...(Object.keys(t).length ? { t } : {}), ...(Object.keys(m).length ? { m } : {}) };
  }
  restore(d) {
    for (const id of YARD_IDS) this.tiers[id] = 0;
    this.made = {};
    if (!d || typeof d !== 'object') return;
    for (const [id, v] of Object.entries(d.t ?? {})) if (id in this.tiers) this.tiers[id] = Math.max(0, Math.min(MAX_TIER, Math.floor(Number(v) || 0)));
    if (this.tiers.gate > this.tiers.walls) this.tiers.gate = this.tiers.walls;   // a hand-edited / partial save stays consistent
    for (const [id, v] of Object.entries(d.m ?? {})) { const n = Math.floor(Number(v) || 0); if (n > 0) this.made[id] = n; }
  }
}
