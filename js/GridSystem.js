// GridSystem.js – v2.5b: the county power grid, from Dead Harvest (staging/dead-harvest/power-grid.js → js/PowerGrid.js,
// byte-identical; this file is the Dead Roads adapter).
//
//   The county grid starts DOWN. The County Substation in the Industrial & Rail Yard brings it back – the Dead Harvest
//   plant restart list, mapped onto Dead Roads models:
//     portable_generator.glb   start the backup diesel           (1 Fuel)       step 'gen'
//     fuse_box.glb             replace the blown line fuses      (2 Materials)  step 'b0'
//     knife_switch.glb         close the isolator – with the other two done it ENERGISES the grid       step 'b1'
//   The energising wave runs out from the substation at 55 m/s (Dead Harvest). The very first energising trips every
//   building's main breaker – in Dead Roads that is the knife switch in its basement (UtilitySystem): throw it again.
//   A building is POWERED when its knife switch is closed and either its own generator runs (as before) or the grid
//   reaches it and its fuse box is intact. Live breakers trip at random now and then (Dead Harvest BRK rules, slowed for
//   the county), and every 15–25 minutes of grid time a SURGE runs down the line: the radio warns 30 s before, the
//   grid drops, some fuse boxes blow (replace them at the box, 1 Material) and the substation has to be restarted.
//
//   Radio: RadioSystem.gridHook – while the grid is down the next transmission can be the line crew giving the
//   substation's location (it then shows on the map / compass as ⚡); surges are announced on the radio too.
//   Save: delta-only (SaveSystem `grid`) – nothing is written until something has changed from a fresh county.
//
//   v2.5e Step 3 – visuals: every PowerGrid event this adapter handles is re-broadcast to subscribers (on('grid', fn) →
//   { type, id?, …, view }), plus 'surge-warn' (30 s before a surge) and 'restored' (after a load). view() is the one
//   read-only snapshot GridVisuals renders from (mains on / wave / energised / seconds to the surge while warned, and
//   per building live / blown / fed / generator). The Route 9 utility poles (r9-<i>) hang on the same feeder: a surge
//   blows them (one 'pole-blown' each) and the next energising heals them. They are kept HERE, not as PowerGrid poles,
//   so the feeder length – and with it the energising time, the surge clock and every existing grid rule – is unchanged.
//   js/PowerGrid.js itself is untouched (parity).
import * as THREE from 'three';
import { createGrid } from './PowerGrid.js';
import { signMaterialsZ } from './TownSigns.js';
import { route9PoleSpots } from './CityLayout.js';
import { WORLD } from './HeroSites.js';        // v2.7: the Random world plan (null in Classic)
import { SEED, rngFor } from './WorldSeed.js';

export const SUBSTATION = { x: 62, z: -266, ry: 0, name: 'County Substation', where: 'in the Industrial & Rail Yard' };   // a free 12 × 8 m pad in the yard (checked against roads, rail, containers, crates, the Freight Warehouse)
// v2.7: in a Random world the Riverside Power Station is the main station – its black-start yard (diesel, line fuses,
// isolator) stands in the gap between the city and the plant's gate, so "restore main power" has the same target in every
// seed, and every distance along the feeder is measured from there.
if (WORLD) {
  const st = WORLD.station, d = { E: [1, 0], W: [-1, 0], N: [0, 1], S: [0, -1] }[st.side];
  Object.assign(SUBSTATION, { x: Math.round(st.gate[0] - d[0] * 11 - d[1] * 16), z: Math.round(st.gate[1] - d[1] * 11 + d[0] * 16), ry: 0,
    name: 'Riverside Power Station', where: `at the ${WORLD.name} power plant` });
}
const ROUTE = 1.25;           // feeder length ≈ straight-line distance × 1.25 (lines follow the roads)
const SURGE = { min: 900, max: 1500, warn: 30 };
const STEPS = { gen: 'backup diesel', b0: 'line fuses', b1: 'isolator' };

export class GridSystem {
  /** @param {object} o { scene, loader, controller, game, hud, audio, utility, radio, heightAt, addColliders(obj, tag) } */
  constructor(o) {
    Object.assign(this, o);
    this.grid = createGrid({ rules: { plantSteps: ['gen', 'b0', 'b1'], surgeFuseChance: 0.6, brk: { minLive: 300, rollEvery: 60, chance: 0.12 } }, random: WORLD ? rngFor(SEED, 'breakers') : undefined });   // v2.7: seeded breaker trips in a Random world
    this.surgeT = null;            // seconds of energised grid until the next surge (null while down)
    this.heard = false;            // the line crew has told you where the substation is
    this.props = {}; this.root = null; this.lamp = null;
    this._known = new Set();
    this.events = new EventTarget();   // v2.5e
    // v2.5e: the Route 9 poles on the county feeder (distance along the line ≈ straight line × ROUTE)
    this.r9 = route9PoleSpots().map((P) => ({ id: `r9-${P.i}`, x: P.x, z: P.z, d: Math.hypot(P.x - SUBSTATION.x, P.z - SUBSTATION.z) * ROUTE, dead: false }));
    if (WORLD) for (const P of WORLD.poles) this.r9.push({ id: P.id, x: P.x, z: P.z, d: P.d, dead: false });   // v2.7: the new city's poles, real distance along the line
    this.insideOf = null;          // v2.7: (building id) → is the player inside it? (main.js) – a trip there plays the breaker cue
  }

  // ------------------------------------------------------------------------------------------------ v2.5e: subscriptions
  /** subscribe: fn({ type, ...event, view }) for every grid event ('energised', 'shutdown', 'live', 'dark', 'trip',
   *  'fuses-blown', 'fuses-replaced', 'pole-blown', 'pole-healed', 'surge', 'surge-warn', 'restored'). Returns an unsubscribe. */
  on(fn) { const h = (e) => fn(e.detail); this.events.addEventListener('grid', h); return () => this.events.removeEventListener('grid', h); }
  #broadcast(e) { this.events.dispatchEvent(new CustomEvent('grid', { detail: { ...e, view: this.view() } })); }
  /** the read-only state the visuals render from */
  view() {
    const G = this.grid;
    return {
      on: G.on, wave: G.wave, len2: G.len2, energised: G.energised, route: ROUTE, source: { x: SUBSTATION.x, z: SUBSTATION.z },
      warnIn: G.on && this.surgeT != null && this.surgeT <= SURGE.warn ? Math.max(0, this.surgeT) : null,
      building: (id) => { const b = G.building(id); return b ? { live: b.live, blown: b.blown, fed: G.feeds(id), gen: b.gen.on, brk: b.brk } : null; },
      poles: () => this.r9.map((p) => ({ id: p.id, d: p.d, dead: p.dead, live: G.on && !p.dead && (G.energised || G.wave >= p.d) })),
    };
  }

  async build() {
    const S = SUBSTATION, y = this.heightAt(S.x, S.z), g = new THREE.Group(); g.name = 'CountySubstation'; g.position.set(S.x, y, S.z); g.rotation.y = S.ry;
    const steel = new THREE.MeshStandardMaterial({ color: 0x5d6166, roughness: 0.55, metalness: 0.6 }), conc = new THREE.MeshStandardMaterial({ color: 0x8a8780, roughness: 0.95 });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(12, 0.15, 8), conc); pad.position.y = 0.075; pad.receiveShadow = true; pad.name = 'SubstationPad_NoCol'; g.add(pad);
    // the transformer the restart feeds (a plain steel tank on the pad, solid)
    const tank = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 1.6), steel); tank.position.set(3.2, 1.25, -2); tank.castShadow = true; g.add(tank);
    for (const dx of [-0.7, 0, 0.7]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.7, 8), new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.5 })); b.position.set(3.2 + dx, 2.7, -2); b.name = 'Bushing_NoCol'; g.add(b); }
    // two steel posts carry the fuse box and the isolator at working height
    const post = (x, z) => { const p = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.12), steel); p.position.set(x, 0.95, z); p.name = 'Post_NoCol'; g.add(p); const plate = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.9, 0.05), steel); plate.position.set(x, 1.35, z + 0.08); plate.name = 'Plate_NoCol'; g.add(plate); };
    post(-1.2, 1.4); post(1.2, 1.4);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.85, 0.06), signMaterialsZ({ top: 'COUNTY GRID', name: 'Substation 7', sub: 'Danger · high voltage', bg: 0x23384f, fg: 0xf2f4f8 }));
    sign.position.set(-4, 1.9, 3.7); sign.name = 'SubstationSign_NoCol'; g.add(sign);
    for (const dx of [-0.9, 0.9]) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.5, 0.08), steel); sp.position.set(-4 + dx, 0.75, 3.7); sp.name = 'Post_NoCol'; g.add(sp); }
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0x701810 });
    this.lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), this.lampMat); this.lamp.position.set(0, 1.95, 1.5); this.lamp.name = 'GridLamp_NoCol'; g.add(this.lamp);
    this.scene.add(g); g.updateMatrixWorld(true); this.root = g;
    const place = async (name, x, yy, z, ry) => {
      try { const { scene } = await this.loader.load(`./models/${name}.glb`); scene.position.set(x, yy, z); scene.rotation.y = ry; scene.traverse((q) => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } }); g.add(scene); return scene; }
      catch (e) { console.warn(`GridSystem: ${name}.glb missing`, e); const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.4), steel); m.position.set(x, yy + 0.25, z); g.add(m); return m; }
    };
    this.props.gen = await place('portable_generator', -3.6, 0.15, 0.6, Math.PI / 2);
    this.props.b0 = await place('fuse_box', -1.2, 0.92, 1.62, 0);
    this.props.b1 = await place('knife_switch', 1.2, 1.25, 1.66, 0);
    g.updateMatrixWorld(true);
    // solid: the tank, the generator and the two posts (one tagged group, so it can never leak into another system)
    const cols = new THREE.Group(); cols.name = 'SubstationColliders';
    for (const [w, h, d, x, yy, z] of [[2.5, 2.4, 1.7, 3.2, 0, -2], [0.9, 0.75, 0.75, -3.6, 0.15, 0.6], [0.4, 1.9, 0.4, -1.2, 0, 1.45], [0.4, 1.9, 0.4, 1.2, 0, 1.45], [2.2, 2.4, 0.3, -4, 0, 3.7]]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial()); c.visible = false; c.position.set(x, yy + h / 2, z); cols.add(c);
    }
    g.add(cols); g.updateMatrixWorld(true); this.addColliders?.(cols, 'substation');
    // the three restart steps are UtilitySystem items with their own prompt (one target picker for every E prop)
    for (const step of ['gen', 'b0', 'b1']) this.utility?.register('substation', `substation:${step}`, this.props[step], 'custom', { custom: this.#step(step) });
    this.utility && (this.utility.grid = this);
    this.#syncLamp();
    return this;
  }

  // ------------------------------------------------------------------------------------------------ queries (UtilitySystem)
  feeds(id) { return this.grid.feeds(id); }
  blown(id) { return !!this.grid.building(id)?.blown; }
  replaceFuses(id) { return this.grid.replaceFuses(id).length > 0; }
  get down() { return !this.grid.on; }

  // ------------------------------------------------------------------------------------------------ substation steps
  #step(step) {
    const G = this.grid, game = this.game, hud = this.hud;
    const say = () => {
      const q = G.plant, done = !!q[step];
      if (G.on) return [`${STEPS[step][0].toUpperCase()}${STEPS[step].slice(1)} — grid ${G.energised ? 'ON' : 'energising…'}`, G.energised ? 'The county grid is live' : 'Power is running down the lines'];
      if (step === 'gen') return done ? ['Backup diesel — running', 'Restart list: ' + this.#left()] : ['<kbd>E</kbd> — start the backup diesel', `1 Fuel (you have ${game.resources.fuel ?? 0})`];
      if (step === 'b0') return done ? ['Line fuses — replaced', 'Restart list: ' + this.#left()] : ['<kbd>E</kbd> — replace the blown line fuses', `2 Materials (you have ${game.resources.materials ?? 0})`];
      return G.plantLeft().filter((s) => s !== 'b1').length ? ['Isolator — locked out', 'Still need: ' + this.#left('b1')] : ['<kbd>E</kbd> — close the isolator and ENERGISE the county grid', 'Every building\u2019s main breaker will trip on the first start'];
    };
    const act = () => {
      if (G.on) return;
      const q = G.plant;
      if (step === 'gen' && !q.gen) { if ((game.resources.fuel ?? 0) < 1) { hud.toast('No Fuel for the backup diesel'); return; } game.addResource('fuel', -1); G.plantHit('gen'); this.audio?.engineStart?.(); hud.toast('The backup diesel catches and settles into a rattle'); }
      else if (step === 'b0' && !q.b0) { if ((game.resources.materials ?? 0) < 2) { hud.toast('You need 2 Materials for the line fuses'); return; } game.addResource('materials', -2); G.plantHit('b0'); this.audio?.clang?.(); hud.toast('Fresh fuses in the line panel'); }
      else if (step === 'b1') {
        const left = G.plantLeft().filter((s) => s !== 'b1');
        if (left.length) { hud.toast(`The isolator is locked out — still need the ${left.map((s) => STEPS[s]).join(' and ')}`); return; }
        G.plantHit('b1'); this.audio?.clang?.(); this.#sync(); this.#emit(G.setGrid(true));
      } else return;
      this.#syncLamp(); this.onChange?.();
    };
    return { say, act, dy: step === 'gen' ? 0.4 : 0.05 };
  }
  #left(skip = '') { const l = this.grid.plantLeft().filter((s) => s !== skip); return l.length ? l.map((s) => STEPS[s]).join(', ') : 'ready'; }

  // ------------------------------------------------------------------------------------------------ frame
  update(dt, { paused = false } = {}) {
    if (paused) return;
    const G = this.grid;
    this.#sync();
    this.#emit(G.tick(dt));
    // surges while the grid is up
    if (G.on && G.energised) {
      this.surgeT ??= SURGE.min + Math.random() * (SURGE.max - SURGE.min);
      this.surgeT -= dt;
      if (this.surgeT <= SURGE.warn && !this._warned) { this._warned = true; this.#broadcast({ type: 'surge-warn', in: this.surgeT }); this.radio?.broadcast?.('Radio · line crew', '“…the whole county line is singing. Something big is coming down it — get clear of anything with a switch on it.”', 7); }
      if (this.surgeT <= 0) this.#surge();
    }
    this.#syncLamp();
  }

  /** buildings join the feeder as their basements stream in; the knife switch IS the main breaker, the basement
   *  generator the building's own set (UtilitySystem stays the one source of truth for both) */
  #sync() {
    const G = this.grid, U = this.utility;
    if (U) for (const it of U.items.values()) {
      if (it.use !== 'switch' || this._known.has(it.id) || !it.obj.parent) continue;
      const p = it.obj.getWorldPosition(new THREE.Vector3());
      G.addBuilding(it.id, { D: WORLD ? WORLD.feedD(p.x, p.z) : Math.hypot(p.x - SUBSTATION.x, p.z - SUBSTATION.z) * ROUTE });   // v2.7: along the generated line
      this._known.add(it.id); this._pos ??= {}; this._pos[it.id] = p;   // v2.9.7: these were stuck inside the comment above – the nearby “breaker tripped” toast never fired
    }
    for (const b of G.buildings()) { const s = U?.st(b.id); if (!s) continue; if (b.brk !== !!s.sw) G.setBreaker(b.id, !!s.sw); G.setGen(b.id, !!s.gen); }
  }

  #surge() {
    const G = this.grid;
    this.#emit(G.surge());
    G.plantReset(); this.surgeT = null; this._warned = false; this.heard = false;
    this.radio?.broadcast?.('Radio · line crew', `“Surge! The substation's tripped out — backup diesel's dead and the line fuses blew. Someone has to restart it at the ${SUBSTATION.name}.”`, 8);
    this.heard = true;
    this.onChange?.();
  }

  #emit(events) {
    const U = this.utility, me = this.controller?.position;
    for (const e of events) {
      if (e.type === 'trip' && e.id) { const s0 = U?.st(e.id); if (s0) s0.sw = false; }   // (state first, so subscribers see it)
      this.#broadcast(e);   // v2.5e: GridVisuals and anything else listening
      if (e.type === 'surge') for (const p of this.r9) if (!p.dead) { p.dead = true; this.#broadcast({ type: 'pole-blown', id: p.id }); }
      if (e.type === 'energised') for (const p of this.r9) if (p.dead) { p.dead = false; this.#broadcast({ type: 'pole-healed', id: p.id }); }
      const s = e.id ? U?.st(e.id) : null, near = e.id && me && this._pos?.[e.id] ? Math.hypot(me.x - this._pos[e.id].x, me.z - this._pos[e.id].z) < 60 : false;
      if (e.type === 'trip') {
        if (s) s.sw = false;
        if (e.why === 'random' && this.insideOf?.(e.id)) { this.audio?.breakerTrip?.(); this.hud.toast('\u26A1 The lights die around you — the main breaker TRIPPED'); }   // v2.7: you are inside
        else if (e.why === 'random' && near) this.hud.toast('\u26A1 The main breaker TRIPPED — throw the knife switch again');
      } else if (e.type === 'trip-warn' && near) this.hud.toast('The lights stutter…');
      else if (e.type === 'energised') {
        this.hud.toast(e.first ? '\u26A1 Grid energised — the start-up surge tripped every main breaker. Throw each building\u2019s knife switch to take power.' : '\u26A1 Grid energised — power is running down the lines', 7);
        this.radio?.broadcast?.('Radio · line crew', '“…we\u2019ve got voltage on the county line. If you can hear this — somebody restarted the substation.”', 6);
      } else if (e.type === 'surge') this.hud.toast('\u26A1 POWER SURGE — the county grid is down', 5);
      if (['trip', 'fuses-blown', 'fuses-replaced'].includes(e.type)) this.onChange?.();
    }
  }

  #syncLamp() {
    if (!this.lampMat) return;
    const G = this.grid, on = G.on && G.energised, t = performance.now() / 1000;
    this.lampMat.color.setHex(on ? 0x35ff6a : G.on ? (Math.sin(t * 8) > 0 ? 0xffc020 : 0x3a2a08) : (Math.sin(t * 4) > 0 ? 0xff3020 : 0x701810));
  }

  // ------------------------------------------------------------------------------------------------ radio / map
  /** RadioSystem: should the next transmission be the line crew? (grid down and you have not been told where) */
  wantsCall() { return !this.grid.on && !this.heard; }
  call(radio) {
    this.heard = true;
    radio.broadcast('Radio · line crew', `“This is county line crew, anyone on this channel. The grid is down. The ${SUBSTATION.name} ${SUBSTATION.where} can black-start it: backup diesel, line fuses, then the isolator. We can't get there. Can you?”`, 9);
    this.onChange?.();
  }
  markers() { return !this.grid.on && this.heard ? [{ x: SUBSTATION.x, z: SUBSTATION.z, kind: 'grid', label: 'Substation' }] : []; }

  cull(px, pz, view) { if (this.root) { const v = Math.hypot(px - SUBSTATION.x, pz - SUBSTATION.z) <= view + 30; if (this.root.visible !== v) this.root.visible = v; } }

  // ------------------------------------------------------------------------------------------------ save (delta-only)
  serialize() {
    const d = {}, g = this.grid.snapshot();
    if (g) d.g = g;
    if (this.heard) d.h = 1;
    if (this.surgeT != null) d.s = Math.round(this.surgeT);
    return Object.keys(d).length ? d : undefined;
  }
  restore(d) {
    if (!d || typeof d !== 'object') return;
    this.grid.restore(d.g ?? null);
    this.heard = !!d.h; this.surgeT = Number.isFinite(d.s) ? d.s : null; this._warned = false;
    this.#syncLamp();
    this.#broadcast({ type: 'restored' });   // v2.5e
  }
}
