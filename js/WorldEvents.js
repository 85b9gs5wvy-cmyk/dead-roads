// WorldEvents.js – v2.6 (Step 6): dynamic world events. Four kinds, one at a time, cooldown-gated:
//   • ambush  – a roadblock across a road ahead of you (street_barricade.glb ×2), Ash Reaver raiders (survivor.glb rig,
//               the Step 5 shooters) waiting beside it. Clear them and strip the roadblock.
//   • flare   – a red signal flare climbs over a spot off the road: a stranded traveller with walkers closing in.
//               Get there and clear them before the flare dies for supplies (and the traveller's thanks).
//   • horde   – a migrating horde: 8–10 walkers walking a straight line across the county that passes near you. Get out
//               of its way, or thin it. It never walks through a base (the path is checked against SafeZones).
//   • drop    – a radio supply drop: a crate under a smoke flare off the road. Walkers hear it land.
//
// Rules (pure, tested in step6test):
//   – never while a siege is warning / running, nor for 90 s after one; never while a revenge party (FactionSystem) is out;
//   – a global gap of 4–7 min between events (the first after 4 min of play) plus a cooldown per kind (8–12 min);
//   – every site keeps ≥ 60 m (SAFE.wave + 20) from every claimable base and outside every claimed outpost's zone, and
//     out of buildings; a horde's whole path keeps ≥ 50 m from every base;
//   – a siege starting mid-event ends the event quietly (its zombies go back to the reserve).
// Bodies are reused: one hidden 10-walker reserve (ZombieManager.addPool) for flares, hordes and drops, and the
// ambushers' rigs are retired and re-deployed next time – memory and draw calls stay flat. No PointLights: the flares are
// additive sprites (one shared material). Save key `we`: only the cooldowns ({ v, g, cd, n }), omitted before the first.
import * as THREE from 'three';
import * as CITY from './CityLayout.js';
import { SAFE, pushOut } from './SafeZones.js';
import { offRoads } from './Environment.js';

export const EV_KINDS = ['ambush', 'flare', 'horde', 'drop', 'stranger'];   // v3.0.6: + a stranger by the road
export const EV = {
  ambush: { cd: 600, w: 1.0, time: 300, label: 'Roadblock', glyph: '✖', col: '#e0452f' },
  flare: { cd: 540, w: 1.0, time: 300, label: 'Flare', glyph: '✹', col: '#ff6a3a' },
  horde: { cd: 720, w: 0.8, night: 1.8, time: 240, label: 'Horde', glyph: 'H', col: '#d2442f' },
  drop: { cd: 480, w: 1.1, time: 360, label: 'Supply drop', glyph: '▣', col: '#7fd1ff' },
  stranger: { cd: 660, w: 0.9, time: 300, label: 'Stranger', glyph: '?', col: '#e8d28a' },
};
/** v3.0.6: what a stranger asks for (one of these), what they give back, and how often it's a trap */
export const STRANGER = {
  asks: [{ food: 2 }, { meds: 1 }, { fuel: 1 }, { ammo: 8 }, { food: 1, meds: 1 }],
  bait: 0.25, trapAt: 11, walkAway: 30, join: 0.5,
  hello: ['“Hey — hey! Don\'t shoot. I\'m not one of them.”', '“Easy. I\'m alone. I just need a little help.”', '“Thank God, a real person. Been walking two days.”', '“Please. I\'m not armed. Hear me out.”'],
  thanks: ['“You didn\'t have to do that. Here — take this, I can\'t carry it all.”', '“I won\'t forget this. Take these.”', '“Bless you. This is all I\'ve got worth anything.”'],
  sorry: ['“Yeah. Can\'t blame you. Good luck out there.”', '“Figures. Nobody shares any more.”', '“Okay. Okay. I\'ll find another way.”'],
  trap: ['“Sorry, friend. Nothing personal.”', '“Now, boys!”', '“Should\'ve kept driving.”'],
};
export const strangerAsk = (rng = Math.random) => STRANGER.asks[(rng() * STRANGER.asks.length) | 0];
export const askText = (a) => Object.entries(a).map(([k, n]) => `${n} ${k[0].toUpperCase()}${k.slice(1)}`).join(' + ');
export const canGive = (a, res) => Object.entries(a).every(([k, n]) => (res[k] ?? 0) >= n);
export const WE_RT = { first: 240, gap: [240, 420], afterSiege: 90, baseClear: SAFE.wave + 20, hordeClear: 50, near: [120, 220] };
export const REWARD = { ambush: { ammo: 15, materials: 4, fuel: 2 }, flare: { meds: 2, food: 3 }, drop: { ammo: 20, meds: 2, materials: 6, fuel: 2 }, stranger: { ammo: 10, materials: 5 } };

// ------------------------------------------------------------------ pure scheduling
export function weBlank() { return { gap: WE_RT.first, cd: Object.fromEntries(EV_KINDS.map((k) => [k, 0])), active: null, n: 0, siegeEndT: -1e9 }; }
export function weTick(S, dt) { S.gap = Math.max(0, S.gap - dt); for (const k of EV_KINDS) S.cd[k] = Math.max(0, (S.cd[k] ?? 0) - dt); }
/** why an event may not start now (null = it may). ctx: { t, siege, dead, revenge } */
export function weBlocked(S, ctx) {
  if (ctx.dead) return 'dead';
  if (S.active) return 'busy';
  if (ctx.siege && ctx.siege !== 'idle') return 'siege';
  if (ctx.t - S.siegeEndT < WE_RT.afterSiege) return 'siege';
  if (ctx.revenge) return 'revenge';
  if (S.gap > 0) return 'gap';
  return null;
}
/** roulette over the kinds whose cooldown is over (hordes are likelier at night) */
export function wePick(S, { night = 0 } = {}, rng = Math.random) {
  const w = EV_KINDS.filter((k) => S.cd[k] <= 0).map((k) => [k, EV[k].w * (k === 'horde' ? 1 + (EV.horde.night - 1) * night : 1)]);
  if (!w.length) return null;
  let s = 0; for (const [, x] of w) s += x; let r = rng() * s;
  for (const [k, x] of w) { r -= x; if (r <= 0) return k; }
  return w[w.length - 1][0];
}
export function weStarted(S, kind, rng = Math.random) { S.cd[kind] = EV[kind].cd; S.n++; S.gap = Infinity; }
export function weEnded(S, rng = Math.random) { S.active = null; S.gap = WE_RT.gap[0] + rng() * (WE_RT.gap[1] - WE_RT.gap[0]); }
/** a site is allowed: away from bases (and claimed outposts' zones) and not inside a building */
export function weSiteOk(x, z, { bases = [], zones = [], clear = WE_RT.baseClear } = {}) {
  if (bases.some((b) => Math.hypot(b.x - x, b.z - z) < clear)) return false;
  if (zones.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 10)) return false;
  if (CITY.insideBuilding?.(x, z, 2)) return false;
  return true;
}
/** a horde path keeps clear of every base along its whole length */
export function wePathOk(a, b, { bases = [], zones = [], clear = WE_RT.hordeClear } = {}) {
  for (let i = 0; i <= 20; i++) { const t = i / 20, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t; if (bases.some((q) => Math.hypot(q.x - x, q.z - z) < clear) || zones.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 10)) return false; }
  return true;
}
/** find a site for `kind` around player p (heading = bearing, rad). Returns { x, z, yaw?, path? } | null */
export function weSite(kind, p, heading, env, rng = Math.random) {
  const [r0, r1] = WE_RT.near;
  if (kind === 'ambush' || kind === 'stranger') {   // a road point ahead of you, 110–220 m away (v3.0.6: a stranger stands on its shoulder)
    const cands = [];
    for (const r of CITY.ROADS) {
      const S = r.samples; if (!S) continue;
      for (let i = 0; i < S.length - 1; i += 2) {
        const [x, z] = S[i], d = Math.hypot(x - p.x, z - p.z); if (d < 110 || d > 220) continue;
        const ahead = Math.sin(heading) * (x - p.x) - Math.cos(heading) * (z - p.z);   // bearing → forward (sin h, −cos h)
        if (ahead < d * 0.3) continue;
        if (!weSiteOk(x, z, env)) continue;
        const [x2, z2] = S[i + 1], yaw = Math.atan2(-(z2 - z), x2 - x);
        if (kind === 'stranger') { const side = rng() < 0.5 ? -1 : 1, sx = x + Math.sin(yaw) * 7 * side, sz = z + Math.cos(yaw) * 7 * side; if (weSiteOk(sx, sz, env)) cands.push({ x: sx, z: sz, yaw, road: r.name ?? 'the road' }); continue; }
        cands.push({ x, z, yaw, road: r.name ?? 'the road' });
      }
    }
    return cands.length ? cands[(rng() * cands.length) | 0] : null;
  }
  if (kind === 'horde') {    // a line ~300 m long whose closest approach passes 30–60 m from you, across your path
    for (let k = 0; k < 24; k++) {
      const a = rng() * Math.PI * 2, off = 30 + rng() * 30, c = { x: p.x + Math.sin(a) * off, z: p.z - Math.cos(a) * off };
      const dx = Math.cos(a), dz = Math.sin(a), A = { x: c.x - dx * 150, z: c.z - dz * 150 }, B = { x: c.x + dx * 150, z: c.z + dz * 150 };
      if (!weSiteOk(A.x, A.z, env) || !weSiteOk(B.x, B.z, env) || !wePathOk(A, B, env)) continue;
      return { x: A.x, z: A.z, path: [A, B] };
    }
    return null;
  }
  for (let k = 0; k < 30; k++) {   // flare / drop: off the road, 120–220 m away
    const a = rng() * Math.PI * 2, r = r0 + rng() * (r1 - r0), x = p.x + Math.sin(a) * r, z = p.z - Math.cos(a) * r;
    if (!offRoads(x, z, 3) || !weSiteOk(x, z, env)) continue;
    return { x, z };
  }
  return null;
}
export const weSave = (S) => S.n ? { v: 1, g: Math.round(Number.isFinite(S.gap) ? S.gap : WE_RT.gap[0]), cd: Object.fromEntries(EV_KINDS.filter((k) => S.cd[k] > 0).map((k) => [k, Math.round(S.cd[k])])), n: S.n } : undefined;
export function weLoad(d) {
  const S = weBlank(); if (!d || typeof d !== 'object') return S;
  if (Number.isFinite(d.g)) S.gap = Math.max(0, Math.min(WE_RT.gap[1], d.g));
  for (const k of EV_KINDS) if (Number.isFinite(d.cd?.[k])) S.cd[k] = Math.max(0, Math.min(EV[k].cd, d.cd[k]));
  S.n = Number.isFinite(d.n) ? d.n : 0;
  return S;
}

// ------------------------------------------------------------------ runtime
/** o: { scene, loader, zombies, siege, factions, radio, hud, map, controller, camera, heightAt, game, bases, dayNight, audio, rng } */
export class WorldEvents extends EventTarget {
  constructor(o) {
    super(); Object.assign(this, o);
    this.rng ??= Math.random; this.S = weBlank(); this.t = 0; this._acc = 0; this._siegePrev = 'idle';
    this.pool = null; this.raiders = []; this._ePrev = false; this.cleanup = [];
  }
  get active() { return this.S.active; }
  #env() { return { bases: this.bases ?? [], zones: (this.zombies.safeZones ?? []).filter((z) => z.r > 0) }; }
  #heading() { const c = this.camera; if (c?.getWorldDirection) { const d = c.getWorldDirection(new THREE.Vector3()); return Math.atan2(d.x, -d.z); } return -(this.controller.yaw ?? 0); }

  update(dt, { paused = false } = {}) {
    if (paused) return;
    this.t += dt; weTick(this.S, dt);
    const sg = this.siege?.state ?? 'idle';
    if (sg === 'idle' && this._siegePrev !== 'idle') this.S.siegeEndT = this.t;
    if (sg !== 'idle' && this.S.active) this.#end(false, 'siege');   // a siege takes over: the event ends quietly
    this._siegePrev = sg;
    this.#prompt();
    this._acc += dt; if (this._acc < 1) return; this._acc = 0;
    if (this.cleanup.length) { const p = this.controller.position; this.cleanup = this.cleanup.filter(({ z, t }) => { if (z.state !== 'Dead') return false; if (this.t - t > 45 && Math.hypot(p.x - z.pos.x, p.z - z.pos.z) > 30) { this.zombies.retire(z); return false; } return true; }); }
    if (this.S.active) { this.#run(this.S.active); return; }
    const why = weBlocked(this.S, { t: this.t, siege: sg, dead: this.game.dead, revenge: !!this.factions?.revenge?.length });
    if (why) return;
    const kind = wePick(this.S, { night: this.dayNight?.night ?? 0 }, this.rng); if (!kind) return;
    this.start(kind);
  }

  /** start an event now (also the cheat / tests). Returns the event or null when no site fits. */
  async start(kind) {
    if (this.S.active || !EV[kind]) return null;
    const p = this.controller.position, site = weSite(kind, p, this.#heading(), this.#env(), this.rng);
    if (!site) { this.S.cd[kind] = 60; return null; }   // nowhere sensible right now: try another kind a little later
    const e = { kind, x: site.x, z: site.z, yaw: site.yaw ?? 0, path: site.path ?? null, road: site.road, t: EV[kind].time, phase: 'on', zs: [], props: [], seen: false };
    this.S.active = e; weStarted(this.S, kind, this.rng);
    try {
      if (kind === 'ambush') await this.#ambush(e);
      else if (kind === 'flare') await this.#flare(e);
      else if (kind === 'horde') await this.#horde(e);
      else if (kind === 'stranger') await this.#stranger(e);
      else await this.#drop(e);
    } catch (err) { console.warn('world event', kind, err); this.#end(false, 'error'); return null; }
    this.dispatchEvent(new CustomEvent('changed'));
    return e;
  }

  async #reserve() { this.pool ??= await this.zombies.addPool(10, Array(10).fill('walker')); return this.pool.filter((z) => z.state === 'Dead' || !z.root.visible); }
  #at(x, z) { const v = new THREE.Vector3(x, 0, z); v.y = this.heightAt(x, z); return v; }
  async #prop(e, url, x, z, ry, tag) {
    try {
      const m = (await this.loader.load(url)).scene; m.position.copy(this.#at(x, z)); m.rotation.y = ry; this.scene.add(m); e.props.push(m);
      if (tag) { m.updateMatrixWorld(true); this.controller.addColliders?.(m, tag); e.tags = [...(e.tags ?? []), tag]; }
      return m;
    } catch { return null; }
  }
  #flareSprite(e, x, z, col) {
    this._flareMat ??= (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
      if (g) { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,240,1)'); r.addColorStop(0.3, 'rgba(255,140,80,.9)'); r.addColorStop(1, 'rgba(255,60,30,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
      return new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    })();
    const s = new THREE.Sprite(this._flareMat); s.name = 'EventFlare_NoCol'; s.scale.set(7, 7, 1); s.position.copy(this.#at(x, z)); s.position.y += 60; s.raycast = () => {};
    if (col) s.material = this._flareMat;   // one shared material (the tint comes from the texture)
    this.scene.add(s); e.flare = s; e.props.push(s);
  }

  // ---- the four events
  async #ambush(e) {
    const s = Math.sin(e.yaw), c = Math.cos(e.yaw);   // road direction (nose) = (cos yaw, −sin yaw); across = (sin yaw, cos yaw)
    for (const k of [-2.2, 2.2]) await this.#prop(e, './models/street_barricade.glb', e.x + s * k, e.z + c * k, -e.yaw + Math.PI / 2, `we:ambush`);
    const n = 3 + ((this.rng() * 2) | 0);   // Ash Reavers – they man roadblocks whatever they think of you
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1, along = (i - n / 2) * 4, off = 12 + this.rng() * 6;
      const P = this.#at(e.x + c * along + s * side * off, e.z - s * along + c * side * off);
      let z = this.raiders.find((q) => q.pooled && !q.root.visible && q.type === 'raider_reav');
      if (z) this.zombies.deploy(z, P, P); else { z = await this.zombies.addSpecial('raider_reav', P); this.raiders.push(z); }
      z.gun = ['sar', 'smg', 'pump', 'ak'][i % 4]; z.calm = false; z.fxCamp = null;
      z.weEvent = e; e.zs.push(z);
    }
    this.radio?.broadcast?.('Police scanner', `“…reports of a roadblock on ${e.road}. Armed. Avoid if you can.”`, 7);
  }
  async #flare(e) {
    this.#flareSprite(e, e.x, e.z, '#ff6a3a');
    const free = await this.#reserve(), n = Math.min(free.length, 4 + ((this.rng() * 3) | 0));
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + this.rng(), r = 6 + this.rng() * 5, P = this.#at(e.x + Math.sin(a) * r, e.z + Math.cos(a) * r); this.zombies.deploy(free[i], P, this.#at(e.x, e.z)); free[i].weEvent = e; e.zs.push(free[i]); }
    this.radio?.broadcast?.('Radio · open channel', '“…if anyone can see the flare — we’re pinned down, please, they’re all around us…”', 8);
    this.#mark(e);
  }
  async #horde(e) {
    const [A, B] = e.path, free = await this.#reserve(), n = Math.min(free.length, 8 + ((this.rng() * 3) | 0));
    const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz) || 1, px = -dz / L, pz = dx / L;
    for (let i = 0; i < n; i++) {
      const lat = (i - n / 2) * 1.6, back = (i % 3) * 2.5;
      const P = this.#at(A.x + px * lat - (dx / L) * back, A.z + pz * lat - (dz / L) * back);
      this.zombies.deploy(free[i], P, this.#at(B.x + px * lat, B.z + pz * lat));
      this.zombies.sendTo(free[i], this.#at(B.x + px * lat, B.z + pz * lat), false);   // walk, don't rush
      free[i].weEvent = e; e.zs.push(free[i]);
    }
    this.radio?.broadcast?.('Survivor radio', `“Big group of them on the move — ${n} at least, heading across the county. Get off the road.”`, 7);
  }
  async #drop(e) {
    e.crate = await this.#prop(e, './models/supply_crate.glb', e.x, e.z, this.rng() * 6.28, null);
    this.#flareSprite(e, e.x, e.z, '#7fd1ff'); if (e.flare) e.flare.position.y = this.heightAt(e.x, e.z) + 6;
    this.radio?.broadcast?.('Radio · relief channel', '“…supply drop away. Anyone in reach, it’s yours. Be quick, it’ll draw them.”', 7);
    this.#mark(e);
  }
  /** v3.0.6: one person standing on the road's shoulder, waving you over. They ask for something; give it and they
   *  pay you back (and may ask to come with you); walk away and they move on. One in four is bait for Ash Reavers
   *  hiding off the road, who come out when you get close. */
  async #stranger(e) {
    const P = this.#at(e.x, e.z);
    let z = this.raiders.find((q) => q.pooled && !q.root.visible && q.type === 'raider_trade');
    if (z) this.zombies.deploy(z, P, P); else { z = await this.zombies.addSpecial('raider_trade', P); this.raiders.push(z); }
    z.gun = null; z.calm = true; z.fxCamp = null; z.stranger = true; z.weEvent = e; e.zs.push(z); e.man = z;
    this.zombies.march?.(z, P.x, P.z, true);   // v3.0.8b: stand on the spot and wait for you (no wandering off, no deploy rush)
    e.bait = this.rng() < STRANGER.bait; e.ask = strangerAsk(this.rng); e.talked = false;
  }
  #trap(e) {
    if (e.sprung) return; e.sprung = true; e.trap = true;
    const m = e.man; if (m) { m.calm = false; m.gun = 'smg'; m.stranger = false; this.zombies.march?.(m, null); }
    this.hud.subtitle('Stranger', STRANGER.trap[(this.rng() * STRANGER.trap.length) | 0], 4); this.hud.toast('It\'s a trap!', true);
    const p = this.controller.position, n = 3, s = Math.sin(e.yaw), c = Math.cos(e.yaw);
    (async () => {
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1, along = (i - 1) * 9, off = 16 + this.rng() * 5;
        const Q = this.#at(e.x + c * along + s * side * off, e.z - s * along + c * side * off);
        let r = this.raiders.find((q) => q.pooled && !q.root.visible && q.type === 'raider_reav');
        if (r) this.zombies.deploy(r, Q, this.#at(p.x, p.z)); else { r = await this.zombies.addSpecial('raider_reav', Q); this.raiders.push(r); }
        if (this.S.active !== e) { this.zombies.retire(r); continue; }
        r.gun = ['sar', 'pump', 'smg'][i % 3]; r.calm = false; r.fxCamp = null; r.weEvent = e; e.zs.push(r);
        this.zombies.sendTo?.(r, this.#at(p.x, p.z), true);
      }
    })();
  }
  #mark(e) { if (this.map && !this.map.waypoint) { this.map.setWaypoint?.({ x: e.x, z: e.z }, { silent: true }); this.hud.toast(`${EV[e.kind].label} marked on your map (M)`); } }

  #run(e) {
    e.t -= 1;
    const p = this.controller.position, d = Math.hypot(p.x - e.x, p.z - e.z);
    const alive = e.zs.filter((z) => z.state !== 'Dead' && z.root.visible);
    if (e.flare) e.flare.position.y = Math.max(this.heightAt(e.x, e.z) + 4, e.flare.position.y - (e.kind === 'flare' ? 0.15 : 0));
    if (e.kind === 'ambush') {
      if (!e.seen && d < 120) { e.seen = true; this.hud.toast('Roadblock ahead — they are waiting for you', true); this.#mark(e); }
      if (e.seen && !alive.length) return this.#reward(e, 'You strip the roadblock');
      if (e.t <= 0 && d > 150) return this.#end(false, 'timeout');
    } else if (e.kind === 'flare') {
      if (!alive.length && d < 40) { this.#reward(e, 'The traveller shares what they carried'); this.onRescue?.('flare'); return; }   // v2.9.1 (B2): …and may ask to join (main.js: the recruit card)
      if (e.t <= 0) { this.hud.toast('The flare burns out.'); return this.#end(false, 'timeout'); }
    } else if (e.kind === 'horde') {
      const B = e.path[1];
      for (const z of alive) if (Math.hypot(z.pos.x - B.x, z.pos.z - B.z) < 15) this.zombies.retire(z);   // arrived: it walks on, out of the county
      alive.splice(0, alive.length, ...alive.filter((z) => z.root.visible));
      if (!alive.length || (e.t <= 0 && Math.min(...alive.map((z) => Math.hypot(z.pos.x - p.x, z.pos.z - p.z))) > 80)) return this.#end(true, 'passed');
      const c = alive.reduce((a, z) => ({ x: a.x + z.pos.x / alive.length, z: a.z + z.pos.z / alive.length }), { x: 0, z: 0 }); e.x = c.x; e.z = c.z;
    } else if (e.kind === 'stranger') {
      const m = e.man;
      if (!e.seen && d < 110) { e.seen = true; this.hud.toast('Someone is standing by the road ahead, waving', false); }
      if (m && m.state !== 'Dead' && !e.sprung && m.hp < m.cfg.health) {   // shot at: they fight back (and it's no longer a talk)
        m.calm = false; m.gun = 'pump'; m.stranger = false; e.sprung = true; this.zombies.march?.(m, null); this.hud.subtitle('Stranger', '“You son of a—!”', 3);
      }
      if (m && m.state !== 'Dead' && !e.sprung) {   // face you while you're close
        if (d < 30) m.yaw = Math.atan2(p.x - m.pos.x, p.z - m.pos.z);
        if (e.bait && d < STRANGER.trapAt) this.#trap(e);
      }
      if (!m || m.state === 'Dead') {
        if (!e.trap) { this.hud.toast('The stranger is dead.'); this.onStrangerKilled?.(!!e.bait); return this.#end(false, 'killed'); }
        const left = e.zs.filter((z) => z.state !== 'Dead' && z.root.visible);
        if (!left.length) return this.#reward({ kind: 'ambush' }, 'You turn the tables');
      }
      if (e.sprung && e.t <= 0 && d > 150) return this.#end(false, 'timeout');
      if (!e.sprung && e.talked && d > STRANGER.walkAway) { this.hud.subtitle('Stranger', STRANGER.sorry[(this.rng() * STRANGER.sorry.length) | 0], 4); return this.#end(false, 'refused'); }
      if (!e.sprung && e.t <= 0 && d > 60) return this.#end(false, 'timeout');
    } else if (e.kind === 'drop') {
      if (!e.woke && d < 70) {   // the landing was loud: walkers come to it
        e.woke = true; this.#reserve().then((free) => { if (this.S.active !== e) return; for (let i = 0; i < Math.min(3, free.length); i++) { const a = this.rng() * 6.28, P = this.#at(e.x + Math.sin(a) * 34, e.z + Math.cos(a) * 34); this.zombies.deploy(free[i], P, this.#at(e.x, e.z)); free[i].weEvent = e; e.zs.push(free[i]); } });
      }
      if (e.t <= 0) { this.hud.toast('The supply drop has been picked clean by someone else.'); return this.#end(false, 'timeout'); }
    }
  }
  #reward(e, line) {
    const R = REWARD[e.kind] ?? {};
    for (const [k, n] of Object.entries(R)) this.game.addResource(k, n);
    this.hud.toast(`${line}: ${Object.entries(R).map(([k, n]) => `+${n} ${k[0].toUpperCase()}${k.slice(1)}`).join(' · ')}`);
    this.#end(true, 'done');
  }
  #prompt() {
    const e = this.S.active, k = this.controller.keys?.has('KeyE'), pressed = k && !this._ePrev; this._ePrev = k;
    if (e?.kind === 'stranger' && e.man && e.man.state !== 'Dead' && !e.sprung) return this.#talk(e, pressed);
    if (!e || e.kind !== 'drop' || !e.crate || e.looted) { if (this._said) { this.hud.prompt(null); this._said = false; } return; }
    const p = this.controller.position, c = e.crate.position;
    if (Math.hypot(p.x - c.x, p.z - c.z) > 2.4 || (this.hud.promptKind && !this._said)) { if (this._said) { this.hud.prompt(null); this._said = false; } return; }
    this.hud.prompt('<kbd>E</kbd> — open the supply drop', Object.entries(REWARD.drop).map(([q, n]) => `+${n} ${q}`).join(' · '), 'interact'); this._said = true;
    if (pressed) { e.looted = true; this.hud.prompt(null); this._said = false; this.#reward(e, 'Supply drop'); }
  }
  /** v3.0.6: the conversation – E to talk, then E to hand over what they ask (walk away to refuse) */
  #talk(e, pressed) {
    const p = this.controller.position, m = e.man.pos, d = Math.hypot(p.x - m.x, p.z - m.z);
    // v3.0.8b: right beside them and facing them, the talk wins over any other prompt (a car, a crate, a door) – it used
    // to give way to whatever else was showing, so the prompt often never appeared
    const h = this.#heading(), facing = d < 0.3 || ((m.x - p.x) * Math.sin(h) - (m.z - p.z) * Math.cos(h)) / d > 0.45;
    const mine = d <= 3.6 && (facing || d < 2.4);   // right beside them counts whichever way you face
    if (!mine || (this.hud.promptKind && !this._said && !(facing && d < 3))) { if (this._said) { this.hud.prompt(null); this._said = false; } return; }
    const ask = askText(e.ask), ok = canGive(e.ask, this.game.resources ?? this.game.res ?? {});
    if (!e.talked) {
      this.hud.prompt('<kbd>E</kbd> — talk to the stranger', 'They look tired and hungry', 'interact'); this._said = true;
      if (pressed) { e.talked = true; this.hud.subtitle('Stranger', `${STRANGER.hello[(this.rng() * STRANGER.hello.length) | 0]} “Could you spare ${ask}?”`, 6); }
      return;
    }
    this.hud.prompt(ok ? `<kbd>E</kbd> — give ${ask}` : `You don't have ${ask}`, ok ? 'Or walk away to refuse' : 'Walk away', ok ? 'interact' : undefined); this._said = true;
    if (pressed && ok) {
      for (const [q, n] of Object.entries(e.ask)) this.game.addResource(q, -n);
      this.hud.prompt(null); this._said = false;
      this.hud.subtitle('Stranger', STRANGER.thanks[(this.rng() * STRANGER.thanks.length) | 0], 5);
      const join = this.rng() < STRANGER.join;
      this.#reward(e, 'The stranger pays you back');
      if (join) this.onRescue?.('stranger');
      this.onHelped?.();
    }
  }
  #end(ok, why) {
    const e = this.S.active; if (!e) return;
    for (const z of e.zs) {   // every body goes back to its reserve (reused next time) – corpses once you have walked away
      z.weEvent = null;
      if (z.state === 'Dead' && z.root.visible && why === 'done') this.cleanup.push({ z, t: this.t }); else this.zombies.retire(z);
    }
    for (const m of e.props) { this.scene.remove(m); }
    for (const t of e.tags ?? []) this.controller.removeColliders?.(t);
    if (this.map?.waypoint && Math.hypot(this.map.waypoint.x - e.x, this.map.waypoint.z - e.z) < 8) this.map.setWaypoint?.(null, { silent: true });
    weEnded(this.S, this.rng); this.S.last = { kind: e.kind, ok, why };
    this.dispatchEvent(new CustomEvent('changed'));
  }
  /** RadioSystem.mapMarkers → compass + map */
  markers() {
    const e = this.S.active; if (!e || ((e.kind === 'ambush' || e.kind === 'stranger') && !e.seen)) return [];
    return [{ x: e.x, z: e.z, kind: 'event', col: EV[e.kind].col, glyph: EV[e.kind].glyph, label: EV[e.kind].label, prio: 2 }];
  }
  serialize() { return weSave(this.S); }
  restore(d) { const S = weLoad(d); S.siegeEndT = this.S.siegeEndT; this.S = S; }
}
