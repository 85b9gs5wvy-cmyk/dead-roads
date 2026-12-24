// ZombieSense.js – v3.0.0 (Phase C2, part 1): the pure rules behind how zombies hear, search, feed and drift.
// ZombieManager uses these; nothing here touches the scene, so the numbers can be tuned and tested on their own.
import * as THREE from 'three';

export const SENSE = {
  wallMuffle: 1.6,     // a sound behind walls / closed doors carries as if 1.6× further away
  nightHear: 0.3,      // full night: zombies hear 30 % further
  searchPts: 2,        // after reaching a noise, they check this many spots round it…
  searchR: 5.5,        // …within this many metres…
  searchLook: [2, 3.5], // …looking about this long (s) at each
};
export const FEED = {
  range: 14,           // an idle zombie notices a body within 14 m…
  chance: 0.35,        // …and on 35 % of its idle checks (every ~6 s) goes to feed
  checkEvery: 6,
  time: [20, 45],      // seconds spent feeding
  maxAt: 3,            // at most three at one body
  sight: 0.5, fovCos: 0.55, close: 0.6,   // while feeding: half the sight range, a narrow view, ears on the meal
  footsteps: 0.5,      // footsteps reach a feeding zombie at half the usual range
  life: 600,           // a fresh body (a dead survivor / raider) draws them for 10 minutes
};
export const DRIFT = {
  cell: 60,            // zombies whose spawn shares a 60 m cell drift the same way – loose packs
  epoch: 75,           // their heading changes every 75 s
  step: 1.5,           // their home moves this far each time one picks a new wander point
  leash: 50,           // and never more than 50 m from where it spawned
};

/** effective distance a zombie "hears" a sound from: walls muffle it, night sharpens hearing */
export function hearDistance(d, { muffled = false, night = 0, feeding = false, footsteps = false } = {}) {
  let k = muffled ? SENSE.wallMuffle : 1;
  k /= 1 + SENSE.nightHear * THREE.MathUtils.clamp(night, 0, 1);
  if (feeding && footsteps) k /= FEED.footsteps;
  return d * k;
}

/** small deterministic hash → [0, 1) */
function hash(a, b, c) { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

/** the heading (radians) every zombie spawned in this cell drifts toward during this epoch */
export function driftHeading(sx, sz, t) {
  return hash(Math.floor(sx / DRIFT.cell), Math.floor(sz / DRIFT.cell), Math.floor(t / DRIFT.epoch)) * Math.PI * 2;
}

/** next home for a drifting zombie: one step along its cell's heading, held on a leash round its spawn */
export function driftHome(home, spawn, t) {
  const a = driftHeading(spawn.x, spawn.z, t);
  let x = home.x + Math.cos(a) * DRIFT.step, z = home.z + Math.sin(a) * DRIFT.step;
  const dx = x - spawn.x, dz = z - spawn.z, d = Math.hypot(dx, dz);
  if (d > DRIFT.leash) { x = spawn.x + dx / d * DRIFT.leash; z = spawn.z + dz / d * DRIFT.leash; }
  return { x, z };
}

/** spots to check round a noise, spread so a group fans out (rand: () => [0, 1)) */
export function searchSpots(c, rand = Math.random, n = SENSE.searchPts, r = SENSE.searchR) {
  const out = [], a0 = rand() * Math.PI * 2;
  for (let i = 0; i < n; i++) { const a = a0 + (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.8, rr = r * (0.5 + rand() * 0.5); out.push({ x: c.x + Math.cos(a) * rr, y: c.y ?? 0, z: c.z + Math.sin(a) * rr }); }
  return out;
}

/** the nearest body an idle zombie could feed on (spots: [{ x, z, until?, n? }]) – or null */
export function feedSpotFor(pos, spots, now = 0) {
  let best = null, bd = FEED.range;
  for (const s of spots) {
    if (s.until !== undefined && s.until < now) continue;
    if ((s.n ?? 0) >= FEED.maxAt) continue;
    const d = Math.hypot(s.x - pos.x, s.z - pos.z); if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// Kneeling-and-feeding pose (one knee down, hunched, hands to the ground, head working), authored like the sleeper's
// slump as a runtime AnimationClip on the shared rig. Euler XYZ, degrees; two keys of a slow tearing motion.
const KNEEL_A = {
  Hips: [10, 0, 0], Spine: [32, 0, 0], Chest: [24, 0, 0], Neck: [18, 0, 0], Head: [28, 0, 0], Jaw: [18, 0, 0],
  UpperArm_L: [-62, 0, 14], Forearm_L: [-38, 0, 0], Hand_L: [20, 0, 0],
  UpperArm_R: [-56, 0, -14], Forearm_R: [-46, 0, 0], Hand_R: [20, 0, 0],
  Thigh_L: [-86, 0, 6], Shin_L: [84, 0, 0], Foot_L: [4, 0, 0],
  Thigh_R: [6, 0, -4], Shin_R: [96, 0, 0], Foot_R: [-30, 0, 0],
};
const KNEEL_B = { ...KNEEL_A, Chest: [30, 4, 0], Neck: [24, 0, 0], Head: [38, -8, 0], Jaw: [30, 0, 0], UpperArm_R: [-48, 0, -18], Forearm_R: [-62, 0, 0] };
export function makeFeedClip() {
  const tracks = [], e = new THREE.Euler(), D = Math.PI / 180;
  for (const j of Object.keys(KNEEL_A)) {
    const q = (p) => new THREE.Quaternion().setFromEuler(e.set(p[0] * D, p[1] * D, p[2] * D, 'XYZ')).toArray();
    tracks.push(new THREE.QuaternionKeyframeTrack(`${j}.quaternion`, [0, 1.1, 2.2], [...q(KNEEL_A[j]), ...q(KNEEL_B[j]), ...q(KNEEL_A[j])]));
  }
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', [0, 2.2], [0, 0.56, 0.04, 0, 0.56, 0.04]));
  return new THREE.AnimationClip('Feed', 2.2, tracks);
}

// ---------------------------------------------------------------------------------------------- v3.0.2 C2 part 3
/** the bloater's death: a cloud that hurts whoever stands in it (the player; zombies don't mind) */
export const BURST = { r: 3.6, time: 7, dps: 7, noise: 28 };
/** a hit hard enough to put a zombie on the ground (not a boss, not armour): 2–3 s down, then it gets up */
export const KNOCK = { frac: 0.45, kinds: ['buckshot', 'heavy', 'vehicle', 'melee'], time: [2.0, 3.0] };
/** knocked down? – a single hit of at least `frac` of its full health, of a heavy kind, that didn't kill it */
export function knocksDown(amount, maxHp, kind, cfg = {}) {
  if (cfg.boss || cfg.human || cfg.armor || cfg.crawl) return false;
  return KNOCK.kinds.includes(kind) && amount >= KNOCK.frac * maxHp;
}
/** is p inside a burst cloud c (c: { x, y, z, r, t })? */
export const inCloud = (c, p) => Math.hypot(p.x - c.x, p.z - c.z) < c.r * Math.min(1, 0.5 + c.age / 1.2) && Math.abs((p.y ?? c.y) - c.y) < 3;

// Prone crawling pose (face down, legs trailing, head up, arms pulling in turn) and a lying-down pose for knockdowns,
// authored like the feed clip. Euler XYZ, degrees.
const CRAWL_A = {
  Hips: [80, 0, 0], Spine: [-8, 0, 0], Chest: [-10, 0, 0], Neck: [-34, 0, 0], Head: [-30, 0, 0], Jaw: [16, 0, 0],
  UpperArm_L: [-150, 0, 18], Forearm_L: [-20, 0, 0], Hand_L: [10, 0, 0],
  UpperArm_R: [-95, 0, -24], Forearm_R: [-60, 0, 0], Hand_R: [10, 0, 0],
  Thigh_L: [-10, 0, 8], Shin_L: [20, 0, 0], Foot_L: [30, 0, 0],
  Thigh_R: [-4, 0, -10], Shin_R: [36, 0, 0], Foot_R: [30, 0, 0],
};
const CRAWL_B = { ...CRAWL_A, UpperArm_L: [-95, 0, 24], Forearm_L: [-60, 0, 0], UpperArm_R: [-150, 0, -18], Forearm_R: [-20, 0, 0], Thigh_L: [-4, 0, 10], Shin_L: [36, 0, 0], Thigh_R: [-10, 0, -8], Shin_R: [20, 0, 0], Head: [-26, 6, 0] };
const DOWN = {
  Hips: [-84, 0, 6], Spine: [6, 0, 0], Chest: [4, 0, 0], Neck: [10, 0, 0], Head: [12, 20, 0],
  UpperArm_L: [-20, 0, 50], Forearm_L: [-30, 0, 0], UpperArm_R: [-30, 0, -60], Forearm_R: [-20, 0, 0],
  Thigh_L: [-10, 0, 12], Shin_L: [24, 0, 0], Thigh_R: [-30, 0, -6], Shin_R: [50, 0, 0],
};
function poseClip(name, len, keys, hipsY) {
  const tracks = [], e = new THREE.Euler(), D = Math.PI / 180, joints = Object.keys(keys[0]);
  const q = (p) => new THREE.Quaternion().setFromEuler(e.set(p[0] * D, p[1] * D, p[2] * D, 'XYZ')).toArray();
  const times = keys.map((_, i) => (i / (keys.length - 1)) * len);
  for (const j of joints) tracks.push(new THREE.QuaternionKeyframeTrack(`${j}.quaternion`, times, keys.flatMap((k) => q(k[j] ?? keys[0][j]))));
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', [0, len], [0, hipsY, 0, 0, hipsY, 0]));
  return new THREE.AnimationClip(name, len, tracks);
}
export const makeCrawlClip = () => poseClip('Crawl', 1.6, [CRAWL_A, CRAWL_B, CRAWL_A], 0.26);
export const makeDownClip = () => poseClip('Down', 2, [DOWN, { ...DOWN, Chest: [8, 0, 0], Head: [16, 26, 0] }, DOWN], 0.18);
