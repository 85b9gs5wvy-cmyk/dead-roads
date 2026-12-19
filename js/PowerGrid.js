// power-grid.js – the Dead Harvest power grid as a pure state machine (no three.js, no DOM, no globals).
// Extracted from Dead Harvest v0.26.0 (Index.HTML.txt):
//   POWER {on, wave, len, len2} + pwTick ........ l.54612, l.55256–55262   wave travels the feeder at 55 m/s
//   building live rule ........................... l.55263   live = (grid on && breaker closed && wave ≥ D) || (own generator on && breaker closed)
//   setGrid(on) .................................. l.55570   the FIRST energising trips every main breaker
//   random breaker trips (BRK) ................... l.55554–55568   after 120 s live, every 30 s a 20 % roll → 2.5 s flicker → TRIP
//   story surge (fuses pop pole by pole, grid off)  l.57633 FXN.surge, l.57609 blowPole, healPole
//   black-start generator (Fort Harvest) ......... l.55408, l.55427   3.2 s crank, then online; stop = off
//   plant restart checklist (PLANT_QUEST) ........ l.58256–58272   card → door; gen, b0, b1, b2 → plantReady
//
// Dead Roads runs this file as js/PowerGrid.js (byte-for-byte copy – staging/dead-harvest/test checks they match).
// Everything a game needs to react to comes back as an EVENT list from each call, so the host decides how to show it
// (toasts, radio, lights). Saves are delta-only: snapshot() writes nothing that equals the fresh state, null if pristine.

export const GRID_RULES = {
  speed: 55,                        // m/s the energising wave runs down the feeder
  tail: 20,                         // the wave runs this far past len2 before it stops counting
  pad: 500,                         // len2 fallback padding when it cannot be computed (DH v0.23.7 NaN guard)
  brk: { on: true, minLive: 120, rollEvery: 30, chance: 0.2, warn: 2.5 },
  crank: 3.2,                       // s for a generator to come online
  flicker: 0.9,                     // s of flicker when a building goes live
  plantSteps: ['gen', 'b0', 'b1', 'b2'],   // DH: backup diesel, turbine-hall breaker, switchyard isolator, cooling valve
  surgeFuseChance: 0,               // DH blows POLE fuses only; a host may also blow building fuse boxes (0…1)
  tripAllOnFirstStart: true,        // DH setGrid: the first energising trips every main breaker
};

/** pure plant restart rules (DH PLANT_QUEST, generalised over `steps`) */
export function plantBlank(steps = GRID_RULES.plantSteps) { const q = { card: false, door: false }; for (const s of steps) q[s] = false; return q; }
export function plantReady(q, steps = GRID_RULES.plantSteps) { return !!q && steps.every((s) => !!q[s]); }
export function plantLeft(q, steps = GRID_RULES.plantSteps) { return steps.filter((s) => !q?.[s]); }
export function plantReduce(q, ev, steps = GRID_RULES.plantSteps) {
  const s = Object.assign(plantBlank(steps), q || {});
  if (ev === 'card') { if (s.card) return { q: s, ok: false, why: 'held' }; s.card = true; return { q: s, ok: true, why: 'card' }; }
  if (ev === 'door') { if (s.door) return { q: s, ok: false, why: 'open' }; if (!s.card) return { q: s, ok: false, why: 'nokey' }; s.door = true; return { q: s, ok: true, why: 'door' }; }
  if (steps.includes(ev)) { if (s[ev]) return { q: s, ok: false, why: 'done' }; s[ev] = true; return { q: s, ok: true, why: ev }; }
  if (ev === 'death') return { q: s, ok: true, why: 'kept' };
  return { q: s, ok: false, why: 'unknown' };
}

/**
 * @param {object} [o]
 * @param {object} [o.rules]   overrides for GRID_RULES (merged one level deep for `brk`)
 * @param {() => number} [o.random]  RNG (Math.random); pass a seeded one for tests
 * @param {(b) => string} [o.held]   returns a reason ('' = not held) that suspends random trips for a building
 *                                   (DH: story steps, grid still energising, player underground, the locked fort)
 */
export function createGrid(o = {}) {
  const R = { ...GRID_RULES, ...(o.rules ?? {}), brk: { ...GRID_RULES.brk, ...(o.rules?.brk ?? {}) } };
  const rnd = o.random ?? Math.random, held = o.held ?? (() => '');
  const G = { on: false, wave: 0, len: 0, len2: 0, did: false };
  const B = new Map();       // id → building
  const poles = [];          // { id, d, dead }
  let plant = plantBlank(R.plantSteps);
  const ev = (list, type, extra = {}) => { list.push({ type, ...extra }); return list; };
  const recalc = () => {
    let m = 0; for (const b of B.values()) if (Number.isFinite(b.D)) m = Math.max(m, b.D);
    for (const p of poles) if (Number.isFinite(p.d)) m = Math.max(m, p.d);
    G.len = m; G.len2 = m > 0 ? m + 10 : 0;
  };
  const feeds = (b) => G.on && !b.blown && G.wave >= b.D;

  const api = {
    rules: R,
    get on() { return G.on; }, get wave() { return G.wave; }, get len2() { return G.len2; }, get did() { return G.did; },
    get energised() { return G.on && G.wave >= G.len2; },
    /** register a building on the feeder; D = metres along the line from the source */
    addBuilding(id, { D, brk = true, gen = false } = {}) {
      const b = B.get(id) ?? { id, D: 0, brk, live: false, fl: 0, bkT: 0, bkR: R.brk.rollEvery, bkW: 0, blown: false, gen: { on: !!gen, start: 0 } };
      b.D = Number.isFinite(D) ? D : b.D; B.set(id, b); recalc(); return b;
    },
    removeBuilding(id) { B.delete(id); recalc(); },
    building(id) { return B.get(id) ?? null; },
    buildings() { return [...B.values()]; },
    addPole(id, d) { poles.push({ id, d, dead: false }); recalc(); },
    poles() { return poles.map((p) => ({ ...p, live: G.on && G.wave >= p.d && !p.dead })); },
    /** does the grid (not a generator) reach this building right now? */
    feeds(id) { const b = B.get(id); return !!b && feeds(b); },
    live(id) { return !!B.get(id)?.live; },

    /** DH setGrid: turning on restarts the wave; the very first energising trips every main breaker */
    setGrid(on) {
      const out = [];
      if (G.on === on) return out;
      G.on = on; G.wave = 0;
      const first = on && !G.did; if (on) G.did = true;
      if (on) for (const p of poles) if (p.dead) { p.dead = false; ev(out, 'pole-healed', { id: p.id }); }
      if (first && R.tripAllOnFirstStart) for (const b of B.values()) if (b.brk) { b.brk = false; ev(out, 'trip', { id: b.id, why: 'first-start' }); }
      return ev(out, on ? 'energised' : 'shutdown', { first });
    },
    /** close / open a building's main breaker (DH: F at the meter box) */
    setBreaker(id, closed) { const b = B.get(id); if (!b || b.brk === !!closed) return []; b.brk = !!closed; b.bkT = 0; b.bkR = R.brk.rollEvery; b.bkW = 0; return [{ type: closed ? 'closed' : 'opened', id }]; },
    flip(id) { const b = B.get(id); return b ? api.setBreaker(id, !b.brk) : []; },
    replaceFuses(id) { const b = B.get(id); if (!b || !b.blown) return []; b.blown = false; return [{ type: 'fuses-replaced', id }]; },
    /** generator on a building: start cranks for R.crank s, stop is immediate (DH Fort Harvest black-start set) */
    startGen(id) { const b = B.get(id); if (!b || b.gen.on || b.gen.start > 0) return []; b.gen.start = R.crank; return [{ type: 'gen-cranking', id }]; },
    stopGen(id) { const b = B.get(id); if (!b || (!b.gen.on && !(b.gen.start > 0))) return []; b.gen.on = false; b.gen.start = 0; return [{ type: 'gen-stopped', id }]; },
    setGen(id, on) { const b = B.get(id); if (!b) return; b.gen.on = !!on; b.gen.start = 0; },

    /** DH story surge: the poles blow one by one (order 1, 0, 2, 3 every 0.55 s – the host times the visuals), the grid
     *  goes down, and with surgeFuseChance > 0 building fuse boxes blow too */
    surge() {
      const out = [];
      for (const p of poles) if (!p.dead) { p.dead = true; ev(out, 'pole-blown', { id: p.id }); }
      if (R.surgeFuseChance > 0) for (const b of B.values()) if (!b.blown && rnd() < R.surgeFuseChance) { b.blown = true; ev(out, 'fuses-blown', { id: b.id }); }
      out.push(...api.setGrid(false));
      return ev(out, 'surge');
    },

    /** advance the wave, generator cranks, live states and random breaker trips */
    tick(dt) {
      const out = [];
      if (!(G.len2 > 0)) recalc();
      if (!Number.isFinite(G.wave)) G.wave = G.len2 + R.tail * 2;
      if (G.on && G.wave < G.len2 + R.tail) G.wave += dt * R.speed;
      for (const b of B.values()) {
        if (b.gen.start > 0) { b.gen.start -= dt; if (b.gen.start <= 0) { b.gen.start = 0; b.gen.on = true; ev(out, 'gen-online', { id: b.id, breaker: b.brk }); } }
        const want = (feeds(b) && b.brk) || (b.gen.on && b.brk);
        if (want && !b.live) { b.live = true; b.fl = R.flicker; ev(out, 'live', { id: b.id, by: feeds(b) ? 'grid' : 'generator' }); }
        else if (!want && b.live) { b.live = false; b.fl = 0; ev(out, 'dark', { id: b.id }); }
        b.fl = Math.max(0, b.fl - dt);
        // random trips – only on the grid feed (a generator-only building never trips: DH checks POWER.wave ≥ len2)
        if (!R.brk.on) continue;
        if (!(b.brk && b.live)) { b.bkT = 0; b.bkR = R.brk.rollEvery; b.bkW = 0; continue; }
        if (!G.on || !(G.wave >= G.len2) || held(b)) { if (b.bkW > 0) { b.bkW = 0; b.fl = 0; } continue; }
        if (b.bkW > 0) { b.bkW -= dt; if (b.bkW <= 0) { b.bkW = 0; b.brk = false; b.bkT = 0; b.bkR = R.brk.rollEvery; ev(out, 'trip', { id: b.id, why: 'random' }); } continue; }
        b.bkT += dt; if (b.bkT < R.brk.minLive) continue;
        b.bkR -= dt;
        if (b.bkR <= 0) { b.bkR = R.brk.rollEvery; if (rnd() < R.brk.chance) { b.bkW = R.brk.warn; b.fl = R.brk.warn; ev(out, 'trip-warn', { id: b.id }); } }
      }
      return out;
    },
    flickering(id) { const b = B.get(id); return !!b && b.fl > 0; },

    // ---- plant / substation restart checklist
    get plant() { return { ...plant }; },
    plantHit(step) { const r = plantReduce(plant, step, R.plantSteps); plant = r.q; return r; },
    plantReady() { return plantReady(plant, R.plantSteps); },
    plantLeft() { return plantLeft(plant, R.plantSteps); },
    plantReset() { plant = plantBlank(R.plantSteps); },

    /** delta-only save: null when nothing differs from a fresh grid */
    snapshot() {
      const d = {};
      if (G.on) d.on = 1;
      if (G.did) d.did = 1;
      if (G.on && G.wave < G.len2) d.wave = Math.round(G.wave);
      const b = {};
      for (const x of B.values()) {
        const e = {};
        if (!x.brk) e.brk = 0;
        if (x.blown) e.blown = 1;
        if (x.gen.on || x.gen.start > 0) e.gen = 1;
        if (Object.keys(e).length) b[x.id] = e;
      }
      if (Object.keys(b).length) d.b = b;
      const dead = poles.filter((p) => p.dead).map((p) => p.id); if (dead.length) d.poles = dead;
      const pq = Object.keys(plant).filter((k) => plant[k]); if (pq.length) d.plant = pq;
      return Object.keys(d).length ? d : null;
    },
    /** tolerant restore (unknown ids are kept and applied when that building registers later) */
    restore(d) {
      if (!d || typeof d !== 'object') return;
      G.on = !!d.on; G.did = !!d.did || G.on;
      recalc(); G.wave = G.on ? (Number.isFinite(d.wave) ? d.wave : G.len2 + R.tail) : 0;
      api._pending = d.b && typeof d.b === 'object' ? { ...d.b } : {};
      for (const b of B.values()) { b.brk = true; b.blown = false; b.gen.on = false; b.gen.start = 0; b.live = false; b.bkT = 0; b.bkR = R.brk.rollEvery; b.bkW = 0; api._applyPending(b); }
      for (const p of poles) p.dead = Array.isArray(d.poles) && d.poles.includes(p.id);
      plant = plantBlank(R.plantSteps); if (Array.isArray(d.plant)) for (const k of d.plant) if (k in plant) plant[k] = true;
    },
    _pending: {},
    _applyPending(b) {
      const e = api._pending[b.id]; if (!e) return;
      b.brk = e.brk === 0 ? false : true; b.blown = !!e.blown; b.gen.on = !!e.gen; b.gen.start = 0; b.live = false;
    },
  };
  // buildings registered after a restore pick up their saved state
  const add0 = api.addBuilding;
  api.addBuilding = (id, opts) => { const fresh = !B.has(id), b = add0(id, opts); if (fresh) api._applyPending(b); return b; };
  return api;
}
