// HerdSystem.js – v3.0.1 (Phase C2, part 2): big zombie herds that wander across the map.
// A herd is mostly data: a centre that walks slowly from one far point to the next. Its members only exist as real
// zombies (a hidden ZombieManager pool, deployed / retired) while you are within HERD.near of it, so a phone pays for
// a herd only when it is in front of you. Killed members stay dead – a herd you thin out stays thin.
// Spotted herds go on the map (where you last saw them, with their heading) until the trail goes cold.
import * as THREE from 'three';

export const HERD = {
  count: { ultra: 1, low: 2, high: 2 },     // herds in the world by quality
  size: { ultra: 8, low: 12, high: 16 },    // members each
  speed: 0.7,                               // m/s the centre walks – v3.0.8b: was 0.45 (members march with it, see ZombieManager.march)
  lead: 3,                                  // members aim this far ahead of their place, so the crowd visibly walks
  hunt: 150,                                // a called herd keeps re-aiming at you for this long (s)
  spread: 11,                               // members deploy within this radius of the centre
  near: 130, far: 190,                      // materialise within 130 m, dissolve beyond 190 m
  spot: { day: 95, night: 50 },             // you notice a herd this close
  cold: 2 * 60 * 10,                        // a sighting stays on the map ~20 real minutes (2 in-game hours at default speed)
  homeR: 90,                                // a herd never picks a destination this close to your home
  hop: [350, 900],                          // each leg is this long
};

/** a destination for a herd: a leg of `hop` metres inside the bounds, never on top of home (rand: () => [0, 1)) */
export function nextLeg(from, bounds, home, rand = Math.random) {
  for (let i = 0; i < 40; i++) {
    const a = rand() * Math.PI * 2, d = HERD.hop[0] + rand() * (HERD.hop[1] - HERD.hop[0]);
    const x = from.x + Math.cos(a) * d, z = from.z + Math.sin(a) * d;
    if (x < bounds.x0 || x > bounds.x1 || z < bounds.z0 || z > bounds.z1) continue;
    if (home && Math.hypot(x - home.x, z - home.z) < HERD.homeR) continue;
    return { x, z };
  }
  return { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 };
}

/** move a herd centre toward its goal for dt seconds; returns true on arrival */
export function stepHerd(h, dt) {
  const dx = h.goal.x - h.x, dz = h.goal.z - h.z, d = Math.hypot(dx, dz), s = HERD.speed * dt;
  if (d <= s) { h.x = h.goal.x; h.z = h.goal.z; return true; }
  h.x += dx / d * s; h.z += dz / d * s; h.dir = Math.atan2(dx, dz); return false;
}

export class HerdSystem {
  /** @param {object} o { zombies, controller, heightAt, bounds, home: () => {x,z}, night: () => 0..1, tier: 'ultra'|'low'|'high', snap?, onSpotted?, rand? } */
  constructor(o) {
    Object.assign(this, o);
    this.rand ??= Math.random;
    this.herds = [];
    this.clock = 0;
  }

  /** make the herds and their (hidden) zombie pool */
  async build(seedPoints = []) {
    const n = HERD.count[this.tier] ?? 2, size = HERD.size[this.tier] ?? 12;
    for (let i = 0; i < n; i++) {
      const p = seedPoints[i] ?? nextLeg({ x: (this.bounds.x0 + this.bounds.x1) / 2, z: (this.bounds.z0 + this.bounds.z1) / 2 }, this.bounds, this.home?.(), this.rand);
      const h = { id: i, x: p.x, z: p.z, dir: 0, alive: size, size, members: [], live: false, seen: null };
      h.goal = nextLeg(h, this.bounds, this.home?.(), this.rand);
      this.herds.push(h);
    }
    const pool = await this.zombies.addPool(n * size, []);
    this.herds.forEach((h, i) => { h.pool = pool.slice(i * size, (i + 1) * size); for (const z of h.pool) z.herd = h.id; });
    return this;
  }

  update(dt, player) {
    if (!this.herds.length || !player) return;
    this.clock += dt;
    const night = this.night?.() ?? 0, spotR = THREE.MathUtils.lerp(HERD.spot.day, HERD.spot.night, night);
    for (const h of this.herds) {
      if (h.alive <= 0) continue;
      if (h.huntT > 0) { h.huntT -= dt; h.goal = { x: player.x, z: player.z }; }   // v3.0.8b: a called herd follows you for a while
      if (stepHerd(h, dt) && !(h.huntT > 0)) h.goal = nextLeg(h, this.bounds, this.home?.(), this.rand);
      const d = Math.hypot(player.x - h.x, player.z - h.z);
      if (!h.live && d < HERD.near) this.#materialise(h);
      else if (h.live && d > HERD.far) this.#dissolve(h);
      if (h.live) this.#steer(h);
      if (d < spotR) { const first = !h.seen; h.seen = { x: h.x, z: h.z, dir: h.dir, t: this.clock, n: h.alive }; if (first) this.onSpotted?.(h); }
    }
  }

  #materialise(h) {
    h.live = true; h.members = [];
    for (let i = 0; i < h.alive && i < h.pool.length; i++) {
      const z = h.pool[i], a = this.rand() * Math.PI * 2, r = Math.sqrt(this.rand()) * HERD.spread;
      const p = new THREE.Vector3(h.x + Math.cos(a) * r, 0, h.z + Math.sin(a) * r); p.y = this.heightAt?.(p.x, p.z) ?? 0;
      this.zombies.deploy(z, p, p);                 // in place…
      z.herdOff = { x: p.x - h.x, z: p.z - h.z };
      this.zombies.march?.(z, p.x, p.z, true);       // …v3.0.8b: and walking with the herd at once (no deploy rush, no scatter)
      h.members.push(z);
    }
  }

  #dissolve(h) {
    h.live = false;
    let alive = 0;
    for (const z of h.members) { this.zombies.march?.(z, null); if (z.state !== 'Dead') { alive++; this.zombies.retire(z); } }
    h.alive = alive;   // killed members stay dead
    h.members = [];
  }

  /** members follow the centre: their wander home rides along with it (each keeps its own place in the crowd) */
  #steer(h) {
    let alive = 0;
    for (const z of h.members) {
      if (z.state === 'Dead') continue;
      alive++;
      z.home.x = h.x + z.herdOff.x; z.home.z = h.z + z.herdOff.z;
      const lx = Math.sin(h.dir) * HERD.lead, lz = Math.cos(h.dir) * HERD.lead;   // v3.0.8b: march to my place, a step ahead
      if (this.zombies.march) this.zombies.march(z, z.home.x + lx, z.home.z + lz);
    }
    h.alive = alive;
  }

  /** for the map: herds you have seen, where you last saw them (fades when the trail goes cold) */
  markers() {
    const out = [];
    for (const h of this.herds) {
      if (!h.seen || h.alive <= 0) continue;
      const age = this.clock - h.seen.t; if (age > HERD.cold) continue;
      const fresh = age < 5;
      out.push({ x: fresh ? h.x : h.seen.x, z: fresh ? h.z : h.seen.z, dir: fresh ? h.dir : h.seen.dir, n: h.alive, fresh, age });
    }
    return out;
  }

  /** debug / cheat: the nearest herd jumps to 150 m from you, heading your way */
  callNear(player) {
    const h = this.herds.find((q) => q.alive > 0); if (!h || !player) return null;
    if (h.live) this.#dissolve(h);
    const a = this.rand() * Math.PI * 2; h.x = player.x + Math.cos(a) * 110; h.z = player.z + Math.sin(a) * 110; h.goal = { x: player.x, z: player.z };   // v3.0.8b: 110 m (inside HERD.near: it appears at once and you see it come)
    h.dir = Math.atan2(player.x - h.x, player.z - h.z); h.huntT = HERD.hunt;
    return h;
  }
}
