// TripCosts.js – v3.0.5 (Phase C4): every trip out costs something, and you can see and feel it.
//
//   Vehicles  – a damaged engine steams (under 50 %) then smokes black (under 25 %), pulls to one side and has to be
//               cranked before it catches; a nearly empty tank (under 8 %) coughs and cuts out under throttle.
//   Weapons   – every shot wears the gun a little (by class). Under 60 % condition it can jam: the shot doesn't go and
//               R clears it (instead of reloading). The Workshop cleans every gun a bit each dawn (more with a better
//               Workshop). Condition is saved per gun, delta-only (only guns under 100 %).
//   Locks     – some premium / armoury crates are padlocked: hold E to pry them with the crowbar first (loud).
//   Fatigue   – the survivor's existing fatigue (0–60) now also shakes your aim and slows reloads past 30, and blinks
//               the screen past 45.
// Pure helpers only – the systems call them (VehicleSystem, WeaponSystem, ScavengeSystem, main.js).

export const WEAR = {   // condition lost per shot (out of 100)
  pistol: 0.1, shotgun: 0.3, smg: 0.06, rifle: 0.08, lmg: 0.05, minigun: 0.015, marksman: 0.22, sniper: 0.28, default: 0.1,
};
export const JAM = { below: 60, base: 0.004, extra: 0.05 };   // per-shot jam chance under `below`: base + extra × how far under

export function wearPerShot(cls) { return WEAR[cls] ?? WEAR.default; }

/** chance (0..1) that one trigger pull jams at this condition */
export function jamChance(cond, cls = 'default') {
  if (cond >= JAM.below) return 0;
  const k = cls === 'minigun' ? 0.4 : 1;
  return k * (JAM.base + JAM.extra * (JAM.below - Math.max(0, cond)) / JAM.below);
}

/** dawn cleaning: condition points restored to every gun (Workshop level 0..3) */
export function dawnClean(workshop = 0) { return 8 + 10 * Math.max(0, workshop | 0); }

/** short word for the HUD */
export function condWord(c) { return c >= 80 ? 'Good' : c >= 60 ? 'Worn' : c >= 30 ? 'Poor' : 'Failing'; }

// ---- vehicles -------------------------------------------------------------------------------------------------------

/** 0 none · 1 white steam · 2 black smoke */
export function smokeLevel(health) { return health <= 0 ? 2 : health < 25 ? 2 : health < 50 ? 1 : 0; }

/** steering bias (radians of extra steer) a beaten-up car pulls with */
export function steerPull(health) { return health >= 50 ? 0 : 0.05 * (50 - Math.max(0, health)) / 50; }

/** seconds of cranking before a damaged engine catches (0 = starts at once) */
export function crankTime(health, r = Math.random()) {
  if (health >= 25 || health <= 0) return 0;
  return r < 0.35 + 0.5 * (25 - health) / 25 ? 0.9 + 1.6 * r : 0;
}

/** an almost-empty tank coughs under throttle: returns the seconds to cut the engine for (0 = no cough now) */
export function sputter(fuel, r = Math.random()) {
  if (fuel >= 8 || fuel <= 0) return 0;
  return r < 0.25 + 0.5 * (8 - fuel) / 8 ? 0.25 + 0.3 * r : 0;
}

// ---- locks ----------------------------------------------------------------------------------------------------------

export const LOCK = { pry: 2.4, noise: 14 };

/** is this crate padlocked? deterministic by its spot, so it doesn't change on reload. Only premium / armoury crates. */
export function lockedCrate(x, z, { premium = false, bias = null } = {}) {
  if (!premium && bias !== 'armory') return false;
  let h = (Math.round(x * 10) * 73856093) ^ (Math.round(z * 10) * 19349663);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); h ^= h >>> 15;
  return ((h >>> 0) % 100) < (bias === 'armory' ? 60 : 40);
}

// ---- fatigue --------------------------------------------------------------------------------------------------------

/** what a tired survivor feels: { sway, reload, blink } – sway / reload are multipliers, blink 0..1 */
export function fatigueFx(f = 0) {
  const t = Math.max(0, Math.min(60, f));
  return { sway: t <= 30 ? 1 : 1 + 1.2 * (t - 30) / 30, reload: t <= 30 ? 1 : 1 + 0.3 * (t - 30) / 30, blink: t <= 45 ? 0 : (t - 45) / 15 };
}
