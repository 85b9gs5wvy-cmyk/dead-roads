// Arsenal.js – v2.1: the 29-weapon arsenal (models/*.glb from dead-roads-weapons-glb.zip). Pure data + helpers; the
// firing, viewmodels and reloads live in WeaponSystem (slot 'arm'). Every model has its barrel along −Z (checked per
// file: the thin end of each model) with the muzzle at (0, muzzleY, minZ); viewmodels are placed from their bounding box.
//
// Ammo is grouped: everything draws from the one Ammo stockpile, at a per-class cost per round –
//   handgun / SMG / rifle / LMG / minigun 1 · marksman & sniper 2 · shotgun shells 3 (the same as the pump shotgun).
// Rarity decides what crates hand out: common (handguns, SMGs) → rare (snipers, LMGs) → legendary (the minigun).

const C = {   // per-class defaults
  handgun: { auto: false, cd: 0.16, dmg: 45, head: 150, mag: 12, reload: 1.3, hip: 0.03, ads: 0.004, kick: 0.05, noise: 65, cost: 1, range: 90, rarity: 1, pellets: 1, fov: 20 },
  magnum:  { auto: false, cd: 0.38, dmg: 85, head: 230, mag: 6, reload: 1.9, hip: 0.035, ads: 0.004, kick: 0.11, noise: 82, cost: 1, range: 100, rarity: 2, pellets: 1, fov: 20 },
  smg:     { auto: true, cd: 0.075, dmg: 26, head: 80, mag: 30, reload: 1.7, hip: 0.045, ads: 0.014, kick: 0.022, noise: 70, cost: 1, range: 70, rarity: 1, pellets: 1, fov: 20 },
  rifle:   { auto: true, cd: 0.1, dmg: 40, head: 140, mag: 30, reload: 2.1, hip: 0.04, ads: 0.006, kick: 0.03, noise: 86, cost: 1, range: 140, rarity: 2, pellets: 1, fov: 26 },
  marksman:{ auto: false, cd: 0.3, dmg: 78, head: 230, mag: 8, reload: 2.2, hip: 0.045, ads: 0.002, kick: 0.07, noise: 88, cost: 2, range: 180, rarity: 2, pellets: 1, fov: 34 },
  lmg:     { auto: true, cd: 0.085, dmg: 38, head: 120, mag: 100, reload: 3.6, hip: 0.055, ads: 0.02, kick: 0.028, noise: 95, cost: 1, range: 130, rarity: 3, pellets: 1, fov: 22 },
  shotgun: { auto: false, cd: 0.6, dmg: 24, head: 70, mag: 8, reload: 0.5, hip: 0.085, ads: 0.055, kick: 0.11, noise: 85, cost: 3, range: 36, rarity: 2, pellets: 9, fov: 18, shellByShell: true },
  sniper:  { auto: false, cd: 1.25, dmg: 220, head: 600, mag: 5, reload: 2.8, hip: 0.09, ads: 0.0008, kick: 0.16, noise: 110, cost: 2, range: 260, rarity: 3, pellets: 1, fov: 48, pierce: 3 },
  minigun: { auto: true, cd: 0.035, dmg: 22, head: 60, mag: 200, reload: 4.5, hip: 0.06, ads: 0.04, kick: 0.012, noise: 100, cost: 1, range: 90, rarity: 4, pellets: 1, fov: 10, spinUp: 0.55 },
};
// id, name, class, muzzleY (measured), overrides
const LIST = [
  ['glock17_pistol', 'Glock 17', 'handgun', 0.038, { mag: 17 }],
  ['m1911_pistol', 'M1911', 'handgun', 0.051, { mag: 7, dmg: 55, head: 170, cd: 0.2 }],
  ['luger_p08', 'Luger P08', 'handgun', 0.054, { mag: 8 }],
  ['usp45_silenced', 'USP .45 (suppressed)', 'handgun', 0.046, { mag: 12, dmg: 52, head: 165, noise: 16, suppressed: true }],
  ['deagle_pistol', 'Desert Eagle', 'magnum', 0.048, { mag: 7 }],
  ['revolver', '.357 Revolver', 'magnum', 0.041, { mag: 6, reload: 2.4 }],
  ['mp5k_smg', 'MP5K', 'smg', 0.064, { cd: 0.067 }],
  ['p90_smg', 'P90', 'smg', 0.0, { mag: 50, cd: 0.067, dmg: 24 }],
  ['uzi_smg', 'Uzi', 'smg', 0.05, { mag: 32, cd: 0.06, hip: 0.055 }],
  ['kriss_vector', 'KRISS Vector', 'smg', 0.062, { cd: 0.05, mag: 25, kick: 0.016 }],
  ['ppsh_smg', 'PPSh-41', 'smg', 0.073, { mag: 71, cd: 0.065, reload: 2.6 }],
  ['sten_smg', 'Sten', 'smg', 0.061, { mag: 32, cd: 0.11, dmg: 28 }],
  ['spas12_shotgun', 'SPAS-12', 'shotgun', 0.038, { mag: 8 }],
  ['aa12_shotgun', 'AA-12', 'shotgun', 0.014, { auto: true, cd: 0.2, mag: 20, pellets: 8, reload: 2.6, shellByShell: false, rarity: 3 }],
  ['sawed_off_shotgun', 'Sawed-off', 'shotgun', 0.046, { mag: 2, cd: 0.22, pellets: 12, hip: 0.13, ads: 0.1, reload: 1.6, shellByShell: false, rarity: 1 }],
  ['ak47_rifle', 'AK-47', 'rifle', 0.071, { dmg: 44, head: 150, kick: 0.036 }],
  ['m16a4_rifle', 'M16A4', 'rifle', 0.046, { cd: 0.085, dmg: 38 }],
  ['scar_h', 'SCAR-H', 'rifle', 0.03, { mag: 20, cd: 0.11, dmg: 50, head: 170, kick: 0.038 }],
  ['g36_rifle', 'G36', 'rifle', 0.055, { cd: 0.09 }],
  ['famas_rifle', 'FAMAS', 'rifle', 0.034, { mag: 25, cd: 0.065, dmg: 36 }],
  ['fn2000_rifle', 'F2000', 'rifle', 0.024, { cd: 0.07, dmg: 37 }],
  ['xm8_rifle', 'XM8', 'rifle', 0.023, { cd: 0.08 }],
  ['m1_garand', 'M1 Garand', 'marksman', 0.054, { mag: 8 }],
  ['vss_sniper', 'VSS Vintorez (suppressed)', 'marksman', 0.013, { mag: 10, cd: 0.2, dmg: 70, head: 210, noise: 20, suppressed: true, rarity: 3 }],
  ['m249_lmg', 'M249', 'lmg', 0.034, {}],
  ['m60_lmg', 'M60', 'lmg', 0.008, { cd: 0.1, dmg: 44, head: 135 }],
  ['l115_awp', 'L115 AWM', 'sniper', 0.004, {}],
  ['barrett_m82', 'Barrett M82', 'sniper', 0.045, { auto: false, cd: 0.55, mag: 10, dmg: 260, head: 700, noise: 125, kick: 0.22, rarity: 4 }],
  ['minigun', 'Minigun', 'minigun', 0.068, {}],
];

export const ARSENAL = Object.fromEntries(LIST.map(([id, name, cls, muzzleY, o]) => [id, { id, name, cls, muzzleY, model: `./models/${id}.glb`, ...C[cls], ...o }]));
export const ARSENAL_IDS = LIST.map((l) => l[0]);
/** v2.5c: Ammo drawn per round, by class – AmmoCrafting.js derives every recipe's Ammo yield from this (one source of truth) */
export const CLASS_COST = Object.freeze(Object.fromEntries(Object.entries(C).map(([k, v]) => [k, v.cost])));
export const CLASS_LABEL = { handgun: 'Handgun', magnum: 'Magnum', smg: 'SMG', rifle: 'Rifle', marksman: 'Marksman', lmg: 'LMG', shotgun: 'Shotgun', sniper: 'Sniper', minigun: 'Heavy' };

/** a random weapon for a crate (not already owned); boost > 0 shifts the odds toward rare guns. null when nothing rolls. */
export function rollArsenal(owned, { chance = 0.3, boost = 0, rnd = Math.random, allow = null } = {}) {
  if (rnd() > chance) return null;
  const pool = ARSENAL_IDS.filter((id) => !owned.has(id) && (!allow || allow.has(id)));   // v2.4: `allow` = guns of the unlocked tiers
  if (!pool.length) return null;
  const w = pool.map((id) => { const r = ARSENAL[id].rarity; return Math.pow(0.42 + 0.18 * boost, r - 1); });
  let t = rnd() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { t -= w[i]; if (t <= 0) return ARSENAL[pool[i]]; }
  return ARSENAL[pool[pool.length - 1]];
}
