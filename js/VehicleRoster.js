// VehicleRoster.js – v2.6 (Step 6): more of the cars you already have, parked out in the county.
//   No new models: every entry is one of the existing drivable rigs (the five stylized cars, the pickup, the police
//   cruiser). Six are simply there; four are earned (a side job, two faction friendships, contract tier 3).
//
//   Spots were found by a sweep (step6test re-checks them): on the shoulder 4–12 m off the asphalt, nose along the road,
//   < 0.7 m of slope under the 5 × 2.4 m footprint, out of buildings / landmarks / hero plots / fields / woods, ≥ SAFE.wave
//   (40 m) from every claimable base, ≥ 25 m from Plague Hearts, ≥ 12 m from side-quest spots, ≥ 8 m from the cars
//   placed before v2.6, and outside the faction camps (the two camp rewards park just outside their gate).
//
//   RosterSystem (runtime) spawns a car only once you are within 300 m of where it stands (phones never pay for cars on
//   the far side of the county) and lets an untouched one go again past 600 m. Save key `vr` – compact, delta-only:
//     { v: 1, u: [unlocked ids], c: { id: [x, z, yaw, fuel, health, entered 0|1] } }   (only cars that changed)

export const ROSTER = [
  { id: 'r_gas12',   kind: 'sedan1',    x: -30.4, z: -1011.4, yaw: 1.531,  where: 'the Highway 12 gas station' },
  { id: 'r_pine',    kind: 'car2',      x: 8.2,   z: 759.1,   yaw: -1.571, where: 'Pine Creek, by the highway' },
  { id: 'r_gas40',   kind: 'microbus4', x: 1194.6, z: 279.3,  yaw: 0.106,  where: 'the Highway 40 gas station' },
  { id: 'r_freight', kind: 'pickup',    x: 104.4, z: -302.1,  yaw: -0.007, where: 'the Freight Warehouse road' },
  { id: 'r_miller',  kind: 'jeep2',     x: -802,  z: -190,    yaw: 2.922,  where: 'Miller Farm' },
  { id: 'r_hollow',  kind: 'sedan1',    x: 717.9, z: 425.2,   yaw: -1.385, where: 'Hollow Creek Farm' },
  // earned
  { id: 'r_gas9',    kind: 'sportcar2', x: 46.3,  z: 1326.9,  yaw: -1.524, where: 'the Highway 9 gas station',
    unlock: { type: 'sq', id: 'thompson' }, msg: 'Inside the Anchor’s locker: a set of sports-car keys and a note — “Highway 9 gas. She’s fast. Look after her.”' },
  { id: 'r_iron',    kind: 'microbus4', x: 320,   z: 520,     yaw: -1.43,  where: 'outside the Ironroad caravan stop',
    unlock: { type: 'fx', f: 'trade', rep: 25 }, msg: 'The Ironroad Traders have left you a microbus outside their caravan stop. Friends drive.' },
  { id: 'r_green',   kind: 'jeep2',     x: -349.2, z: 16.8,   yaw: 1.321,  where: 'outside the Greenline checkpoint',
    unlock: { type: 'fx', f: 'ward', rep: 25 }, msg: 'The Greenline Wardens signed a patrol jeep over to you. It is parked outside the checkpoint.' },
  { id: 'r_sutter',  kind: 'cruiser',   x: 310.3, z: 1406.3,  yaw: -0.141, where: 'Sutter Farm',
    unlock: { type: 'tier', tier: 3 }, msg: 'A sheriff’s deputy radios in: “Your contracts kept us alive. There’s a spare cruiser at Sutter Farm — it’s yours.”' },
];
export const ROSTER_RT = { spawn: 300, release: 600 };

/** is this entry available? ctx: { sq(id) → quest state, rep(f), hostile(f), tier } */
export function rosterUnlocked(e, ctx = {}) {
  const u = e.unlock; if (!u) return true;
  if (u.type === 'sq') return ctx.sq?.(u.id) === 'complete';
  if (u.type === 'fx') return (ctx.rep?.(u.f) ?? -100) >= u.rep && !ctx.hostile?.(u.f);
  if (u.type === 'tier') return (ctx.tier ?? 1) >= u.tier;
  return false;
}

const R = (n, k = 10) => Math.round(n * k) / k;
/** compact save; undefined while nothing differs from a new game */
export function rosterSave(unlocked, state) {
  const c = {};
  for (const [id, s] of Object.entries(state ?? {})) if (s && (s.entered || s.moved || s.fuel !== s.fuel0 || s.health !== s.health0 || s.trunk?.length)) c[id] = [R(s.x), R(s.z), R(s.yaw, 1000), Math.round(s.fuel), Math.round(s.health), s.entered ? 1 : 0, cloneTrunk(s.trunk)];   // v2.6.2.1: [6] = trunk
  const u = [...(unlocked ?? [])].filter((id) => ROSTER.some((e) => e.id === id && e.unlock));
  if (!u.length && !Object.keys(c).length) return undefined;
  return { v: 1, u, c };
}
/** v2.6.2.1: rucksacks are plain JSON - copy them so a released / re-spawned car never shares (or loses) its trunk */
const cloneTrunk = (t) => Array.isArray(t) ? t.filter((r) => r && typeof r === 'object').map((r) => JSON.parse(JSON.stringify(r))) : [];
/** tolerant load: unknown ids, bad numbers, older saves (undefined) → defaults */
export function rosterLoad(d) {
  const out = { unlocked: new Set(), cars: {} };
  if (!d || typeof d !== 'object') return out;
  for (const id of Array.isArray(d.u) ? d.u : []) if (ROSTER.some((e) => e.id === id && e.unlock)) out.unlocked.add(id);
  for (const [id, a] of Object.entries(d.c ?? {})) {
    if (!ROSTER.some((e) => e.id === id) || !Array.isArray(a) || a.length < 5 || !a.slice(0, 5).every(Number.isFinite)) continue;
    out.cars[id] = { x: a[0], z: a[1], yaw: a[2], fuel: Math.max(0, Math.min(100, a[3])), health: Math.max(0, Math.min(100, a[4])), entered: !!a[5], trunk: cloneTrunk(a[6]) };
  }
  return out;
}

/**
 * Runtime. o: { make(kind, name) → Promise<VehicleSystem>, fleet: VehicleFleet, addCull(v), dropCull(v), controller, hud,
 *              radio, map, sq(id), rep(f), hostile(f), tier() }
 */
export class RosterSystem extends EventTarget {
  constructor(o) {
    super(); Object.assign(this, o);
    this.unlocked = new Set(); this.state = {}; this.live = new Map(); this.busy = new Set(); this._t = 0; this.saved = null;
  }
  #entry(id) { return ROSTER.find((e) => e.id === id); }
  ctx() { return { sq: this.sq, rep: this.rep, hostile: this.hostile, tier: this.tier?.() ?? 1 }; }
  available(e) { return !e.unlock || this.unlocked.has(e.id); }

  async #spawn(e) {
    if (this.live.has(e.id) || this.busy.has(e.id)) return null;
    this.busy.add(e.id);
    try {
      const v = await this.make(e.kind, null); if (!v) return null;
      const s = this.state[e.id] ??= { x: e.x, z: e.z, yaw: e.yaw, fuel: 30 + (e.id.length * 7) % 45, health: 70 + (e.id.length * 11) % 30, entered: false };
      s.fuel0 ??= s.fuel; s.health0 ??= s.health;
      v.rosterId = e.id; v.touch = this.touch; v.fuel = s.fuel; v.health = s.health;
      if (s.trunk?.length) v.trunk = cloneTrunk(s.trunk).slice(0, v.cfg.trunkSize);   // v2.6.2.1: put the trunk back
      v.placeAt(s.x, s.z, s.yaw);
      if (Math.hypot(this.controller.position.x - s.x, this.controller.position.z - s.z) < 2.6) v.placePlayerBeside?.();   // saved while driving it
      v.addEventListener('enter', () => { s.entered = true; this.dispatchEvent(new CustomEvent('changed')); });
      this.fleet.add(v); this.addCull?.(v); this.live.set(e.id, v);
      return v;
    } catch (err) { console.warn('roster spawn', e.id, err); return null; }
    finally { this.busy.delete(e.id); }
  }
  #release(id) {
    const v = this.live.get(id); if (!v || v.driving) return;
    this.#sync(id, v); this.dropCull?.(v); this.fleet.remove(v); this.live.delete(id);
  }
  #sync(id, v) {
    const s = this.state[id]; if (!s) return;
    if (Math.hypot(v.pos.x - s.x, v.pos.z - s.z) > 0.5) s.moved = true;
    s.x = v.pos.x; s.z = v.pos.z; s.yaw = v.yaw; s.fuel = v.fuel; s.health = v.health;
    s.trunk = cloneTrunk(v.trunk);   // v2.6.2.1: keep the trunk when the car is released / saved
  }

  update(dt) {
    this._t -= dt; if (this._t > 0) return; this._t = 1;
    const ctx = this.ctx(), p = this.controller.position;
    for (const e of ROSTER) {
      if (e.unlock && !this.unlocked.has(e.id) && rosterUnlocked(e, ctx)) {
        this.unlocked.add(e.id);
        if (this.radio?.broadcast) this.radio.broadcast('Radio', e.msg, 8); else this.hud?.toast?.(e.msg);
        this.hud?.toast?.(`New vehicle: ${e.where}`);
        if (this.map && !this.map.waypoint) this.map.setWaypoint?.({ x: e.x, z: e.z }, { silent: true });
        this.dispatchEvent(new CustomEvent('changed'));
      }
      if (!this.available(e)) continue;
      const s = this.state[e.id], at = s ?? e, d = Math.hypot(p.x - at.x, p.z - at.z), v = this.live.get(e.id);
      if (v) { this.#sync(e.id, v); if (!v.driving && !s?.entered && Math.hypot(p.x - v.pos.x, p.z - v.pos.z) > ROSTER_RT.release) this.#release(e.id); }
      else if (d < ROSTER_RT.spawn) this.#spawn(e);
    }
  }
  /** markers for the map: available cars not yet spawned (live ones are drawn with the fleet) */
  markers() { return ROSTER.filter((e) => this.available(e) && !this.live.has(e.id)).map((e) => { const s = this.state[e.id] ?? e; return { x: s.x, z: s.z, kind: e.kind, id: e.id }; }); }
  serialize() { for (const [id, v] of this.live) this.#sync(id, v); return rosterSave(this.unlocked, this.state); }
  restore(d) {
    const L = rosterLoad(d); this.unlocked = L.unlocked;
    for (const [id, c] of Object.entries(L.cars)) this.state[id] = { ...c, fuel0: -1, health0: -1 };
    this.saved = d ?? null;
  }
}
